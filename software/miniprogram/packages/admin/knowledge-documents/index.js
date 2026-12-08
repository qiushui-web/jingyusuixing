const { cloud: weChatCloud } = require('../../../utils/finclip-platform')
const { protect } = require('../../../utils/admin-access')
const { defaultKnowledgeDocuments } = require('../../../utils/default-knowledge-documents')
const store = require('../../../utils/runtime-store')


const PIPELINE_STAGES = [
  { key: 'uploaded', label: '上传' },
  { key: 'parsing', label: '解析切片' },
  { key: 'enriching', label: '摘要整理' },
  { key: 'embedding', label: '向量索引' },
  { key: 'ready', label: '待核验' }
]

let indexLoopToken = 0

function callKnowledge(data) {
  if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') return Promise.reject(new Error('cloud_unavailable'))
  return weChatCloud.callFunction({ name: 'knowledge', data }).then((response) => (response && response.result) || {})
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function formatDate(timestamp) {
  const date = new Date(Number(timestamp || 0))
  if (Number.isNaN(date.getTime())) return '-'
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function normalizeCloudDocument(item) {
  const now = Date.now()
  const expired = Number(item.validUntil || 0) > 0 && Number(item.validUntil) < now
  const notStarted = Number(item.validFrom || 0) > now
  const verified = !item.verificationStatus || ['verified', 'published', 'approved', 'reviewed'].includes(item.verificationStatus)
  const indexed = ['indexed', 'published'].includes(item.status) && Boolean(item.activeVersion) && verified && !expired && !notStarted
  const progress = Math.max(0, Math.min(100, Number(item.pipelineProgress || 0)))
  const statusText = indexed
    ? '云端可检索'
    : item.status === 'processing'
      ? `${item.pipelineStage === 'verifying' ? '等待发布' : '处理中'} ${progress}%`
      : item.status === 'failed'
        ? '处理未完成'
        : '待建立索引'
  return {
    ...item,
    title: item.title || '未命名知识文档',
    category: '云端文档',
    summary: item.summary || '景区补充资料',
    source: item.source || '景区资料库',
    updatedAtText: formatDate(item.updatedAt || item.createdAt),
    visibilityText: item.visibility === 'admin' ? '仅管理员' : item.visibility === 'internal' ? '内部可见' : '游客公开',
    verificationText: expired ? '已过期' : notStarted ? '未生效' : verified ? '已核验' : '待核验',
    validUntilText: Number(item.validUntil || 0) > 0 ? formatDate(item.validUntil) : '长期有效',
    statusText: ({ rejected: '已退回', superseded: '历史版本' })[item.status] || (item.status === 'indexed' && !verified ? '待核验' : statusText),
    canReview: item.status === 'indexed' && item.verificationStatus === 'pending',
    searchable: indexed,
    canContinue: ['uploaded', 'processing'].includes(item.status),
    needsStart: !indexed && Number(item.chunkCount || 0) === 0,
    progress,
    builtin: false,
    content: item.content || '原文件保存在项目资料库中，完成索引后可供小景检索与引用。'
  }
}

function pipelineSteps(progress = 0, stage = '') {
  const normalized = Math.max(0, Math.min(100, Number(progress || 0)))
  const thresholds = [1, 10, 30, 55, 100]
  return PIPELINE_STAGES.map((item, index) => ({
    ...item,
    state: normalized >= thresholds[index] ? 'done' : (normalized >= (thresholds[index - 1] || 0) || stage === item.key ? 'active' : 'waiting')
  }))
}

function readableError(error, fallback = '操作未完成，请稍后重试') {
  const code = String(error && (error.code || error.error || error.message) || '')
  const labels = {
    ADMIN_REQUIRED: '当前账号没有管理员权限',
    MODEL_NOT_CONFIGURED: '智能检索暂未就绪，当前可使用关键词查询',
    DOCUMENT_EMPTY: '文档中没有可提取的文字',
    UNSUPPORTED_DOCUMENT_TYPE: '请选择 Markdown、TXT、PDF 或 DOCX 文件',
    cloud_unavailable: '资料服务暂时无法连接，请稍后重试'
  }
  return labels[code] || require('../../../utils/error-policy').userErrorMessage(error, fallback)
}

Page(protect({
  data: {
    loading: false,
    checkingAccess: true,
    isAdmin: false,
    accessText: '正在确认管理权限…',
    cloudStatus: '正在连接云端知识库…',
    keyword: '',
    documents: defaultKnowledgeDocuments,
    visibleDocuments: defaultKnowledgeDocuments,
    wikiPages: [],
    selectedWikiPage: null,
    hasWikiPage: false,
    selectedDocument: defaultKnowledgeDocuments[0],
    builtinCount: defaultKnowledgeDocuments.length,
    cloudCount: 0,
    readyCount: 0,
    processing: false,
    uploadProgress: 0,
    pipelineTitle: '',
    pipelineMessage: '',
    pipelineError: '',
    pipelineSteps: pipelineSteps(0),
    activeDocumentId: '',
    activeNeedsStart: false,
    qaRunning: false,
    qaLatest: null,
    qaHistory: []
  },

  onLoad(options = {}) {
    const requestedId = options.id ? decodeURIComponent(options.id) : ''
    if (requestedId) this.selectDocumentById(requestedId)
    const qaHistory = store.getQaEvaluationHistory()
    this.setData({ qaHistory, qaLatest: qaHistory[0] || null })
    this.loadPage()
  },

  onUnload() {
    indexLoopToken += 1
  },

  onPullDownRefresh() {
    this.loadPage().finally(() => wx.stopPullDownRefresh())
  },

  async loadPage() {
    await Promise.all([this.loadAdminAccess(), this.loadCloudDocuments()])
    await this.loadWikiPages()
  },

  async loadWikiPages() {
    try {
      const result = await callKnowledge({ action: 'listWikiPages', villageId: 'wuxi-lingshan-scenic-area' })
      if (result.error) throw result
      const wikiPages = result.pages || []
      const documentId = this.data.selectedDocument && this.data.selectedDocument._id
      const selectedPage = this.data.selectedWikiPage
      const selectedSummary = wikiPages.find((page) => page._id === selectedPage?._id && page.documentId === documentId)
      this.setData({
        wikiPages,
        selectedWikiPage: selectedSummary && selectedPage
          ? { ...selectedPage, status: selectedSummary.status }
          : null,
        hasWikiPage: wikiPages.some((page) => page.documentId === documentId)
      })
    } catch (_) {
      this.setData({ wikiPages: [], selectedWikiPage: null, hasWikiPage: false })
    }
  },

  async loadAdminAccess() {
    this.setData({ checkingAccess: true })
    try {
      const result = await callKnowledge({ action: 'adminGetConfig' })
      if (result.error) throw result
      this.setData({ checkingAccess: false, isAdmin: true, accessText: result.configured ? '管理员模式 · 智能检索已连接' : '管理员模式 · 智能检索待连接' })
    } catch (error) {
      const denied = String(error.code || error.error || '') === 'ADMIN_REQUIRED'
      this.setData({ checkingAccess: false, isAdmin: false, accessText: denied ? '只读模式' : '管理服务暂不可用' })
    }
  },

  async loadCloudDocuments() {
    if (this.data.loading) return
    this.setData({ loading: true })
    try {
      const result = await callKnowledge({ action: 'listKnowledgeDocuments', villageId: 'wuxi-lingshan-scenic-area' })
      if (result.error) throw result
      const cloudDocuments = (result.documents || []).map(normalizeCloudDocument)
      const documents = defaultKnowledgeDocuments.concat(cloudDocuments)
      const selectedId = this.data.selectedDocument && this.data.selectedDocument._id
      this.setData({
        documents,
        selectedDocument: documents.find((item) => item._id === selectedId) || documents[0],
        cloudCount: cloudDocuments.length,
        readyCount: cloudDocuments.filter((item) => item.searchable).length,
        cloudStatus: cloudDocuments.length ? `云端已同步 ${cloudDocuments.length} 份文档` : '云端暂无补充文档，当前使用内置资料'
      })
      this.applyFilter(this.data.keyword, documents)
    } catch (error) {
      this.setData({ documents: defaultKnowledgeDocuments, cloudCount: 0, readyCount: 0, cloudStatus: '云端暂不可用，内置资料仍可阅读' })
      this.applyFilter(this.data.keyword, defaultKnowledgeDocuments)
    } finally {
      this.setData({ loading: false })
    }
  },

  async reviewDocument(event) {
    const doc = this.data.selectedDocument
    if (!this.data.isAdmin || !doc || this.data.processing) return
    try {
      const result = await callKnowledge({ action: 'adminReviewDocument', documentId: doc._id, decision: event.currentTarget.dataset.decision })
      if (!result.success) throw result
      await Promise.all([this.loadCloudDocuments(), this.loadWikiPages()])
    } catch (error) { wx.showToast({ title: readableError(error), icon: 'none' }) }
  },

  async buildWikiDraft() {
    const document = this.data.selectedDocument
    if (!this.data.isAdmin || !document || !document.activeVersion) return
    try {
      const result = await callKnowledge({ action: 'adminBuildWikiDraft', documentId: document._id })
      if (result.error) throw result
      await this.loadWikiPages()
      wx.showToast({ title: '专题草稿已生成', icon: 'success' })
    } catch (error) { wx.showToast({ title: readableError(error, '专题草稿生成失败'), icon: 'none' }) }
  },

  async reviewWikiPage(event) {
    const page = this.data.selectedWikiPage
    if (!this.data.isAdmin || !page) return
    try {
      const result = await callKnowledge({ action: 'adminReviewWikiPage', pageId: page._id, decision: event.currentTarget.dataset.decision })
      if (result.error) throw result
      await this.loadWikiPages()
    } catch (error) { wx.showToast({ title: readableError(error, '专题审核未完成'), icon: 'none' }) }
  },

  async openWikiPage(event) {
    const pageId = event.currentTarget.dataset.id
    if (!pageId) return
    try {
      const result = await callKnowledge({ action: 'readWikiPage', pageId })
      if (result.error) throw result
      this.setData({ selectedWikiPage: result.page })
    } catch (error) { wx.showToast({ title: readableError(error, '专题暂时无法读取'), icon: 'none' }) }
  },

  closeWikiPage() {
    this.setData({ selectedWikiPage: null })
  },

  chooseKnowledgeFile(event) {
    this.setData({ replacementId: event.currentTarget.dataset.previous || '' })
    if (!this.data.isAdmin || this.data.processing) return
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['md', 'txt', 'pdf', 'docx'],
      success: (result) => {
        const file = result.tempFiles && result.tempFiles[0]
        if (file) this.uploadAndIndex(file)
      }
    })
  },

  async uploadAndIndex(file) {
    const replacementId = this.data.replacementId || ''
    this.setData({ replacementId: '' })
    const token = ++indexLoopToken
    const safeName = String(file.name || `knowledge-${Date.now()}.txt`).replace(/[^\w.\-\u4e00-\u9fa5]/g, '-')
    const extension = String(file.name || '').split('.').pop().toLowerCase()
    this.setPipeline({ title: file.name || safeName, message: '正在上传到项目资料库', progress: 2, stage: 'uploaded', processing: true, error: '' })
    try {
      const cloudPath = `knowledge/wuxi-lingshan-scenic-area/${Date.now()}-${safeName}`
      const uploaded = await weChatCloud.uploadFile({ cloudPath, filePath: file.path })
      this.setPipeline({ message: '文件已上传，正在登记版本', progress: 7, stage: 'uploaded' })
      const registered = await callKnowledge({
        action: 'adminRegisterDocument',
        title: file.name || safeName,
        fileID: uploaded.fileID,
        fileSize: Number(file.size || 0),
        fileType: extension,
        villageId: 'wuxi-lingshan-scenic-area',
        supersedesDocumentId: replacementId,
        version: `upload-${new Date().toISOString().slice(0, 10)}`
      })
      if (registered.error) throw registered
      this.setData({ activeDocumentId: registered.documentId, activeNeedsStart: true })
      await this.startAndContinueIndex(registered.documentId, token, true)
    } catch (error) {
      this.setPipeline({ processing: false, error: readableError(error, '文档上传或索引失败'), message: '可稍后继续处理' })
      wx.showToast({ title: readableError(error, '文档处理失败'), icon: 'none' })
    }
  },

  async startAndContinueIndex(documentId, token = ++indexLoopToken, shouldStart = false) {
    this.setData({ processing: true, activeDocumentId: documentId, pipelineError: '' })
    try {
      let result
      if (shouldStart) {
        this.setPipeline({ message: '正在解析文档并建立结构化切片', progress: 12, stage: 'parsing' })
        result = await callKnowledge({ action: 'adminStartIndex', documentId })
        if (result.error) throw result
        this.setData({ activeNeedsStart: false })
        this.setPipeline({ message: `已生成 ${result.totalChunks || 0} 个知识切片`, progress: 25, stage: 'enriching' })
      }
      for (let attempt = 0; attempt < 80 && token === indexLoopToken; attempt += 1) {
        result = await callKnowledge({ action: 'adminContinueJob', documentId })
        if (result.error) throw result
        const progress = Number(result.progress || 25)
        const stage = result.status === 'indexed' ? 'ready' : progress >= 70 ? 'embedding' : 'enriching'
        const message = result.status === 'indexed'
          ? '整理完成，核验后可发布'
          : `正在整理第 ${result.processedChunks || 0}/${result.totalChunks || 0} 个切片`
        this.setPipeline({ message, progress, stage })
        if (result.status === 'indexed') {
          this.setPipeline({ processing: false, progress: 100, stage: 'ready' })
          wx.showToast({ title: '知识文档已就绪', icon: 'success' })
          await this.loadCloudDocuments()
          return
        }
        await delay(80)
      }
      if (token === indexLoopToken) this.setPipeline({ processing: false, message: '本轮处理已暂停，可继续完成剩余切片' })
    } catch (error) {
      this.setPipeline({ processing: false, error: readableError(error, '索引处理失败'), message: '已保留当前进度，可继续处理' })
      throw error
    }
  },

  continueDocument(event) {
    if (!this.data.isAdmin || this.data.processing) return
    const documentId = event.currentTarget.dataset.id
    const title = event.currentTarget.dataset.title || '知识文档'
    const shouldStart = event.currentTarget.dataset.start === true || event.currentTarget.dataset.start === 'true'
    if (!documentId) return
    const token = ++indexLoopToken
    this.setPipeline({ title, message: '正在读取未完成的索引进度', progress: Number(event.currentTarget.dataset.progress || 25), stage: 'enriching', processing: true, error: '' })
    this.setData({ activeNeedsStart: shouldStart })
    this.startAndContinueIndex(documentId, token, shouldStart).catch((error) => wx.showToast({ title: readableError(error), icon: 'none' }))
  },

  retryActiveJob() {
    if (!this.data.activeDocumentId || this.data.processing) return
    const token = ++indexLoopToken
    this.startAndContinueIndex(this.data.activeDocumentId, token, this.data.activeNeedsStart).catch((error) => wx.showToast({ title: readableError(error), icon: 'none' }))
  },

  setPipeline({ title, message, progress, stage, processing, error } = {}) {
    const nextProgress = progress == null ? this.data.uploadProgress : progress
    const patch = { uploadProgress: nextProgress, pipelineSteps: pipelineSteps(nextProgress, stage) }
    if (title !== undefined) patch.pipelineTitle = title
    if (message !== undefined) patch.pipelineMessage = message
    if (processing !== undefined) patch.processing = processing
    if (error !== undefined) patch.pipelineError = error
    this.setData(patch)
  },

  onKeywordInput(event) {
    const keyword = String(event.detail.value || '').trim()
    this.setData({ keyword })
    this.applyFilter(keyword, this.data.documents)
  },

  clearKeyword() {
    this.setData({ keyword: '' })
    this.applyFilter('', this.data.documents)
  },

  applyFilter(keyword, documents) {
    const normalized = String(keyword || '').toLowerCase()
    const visibleDocuments = (documents || []).filter((item) => !normalized || [item.title, item.category, item.summary, item.content].join(' ').toLowerCase().includes(normalized))
    this.setData({ visibleDocuments })
  },

  selectDocument(event) {
    this.selectDocumentById(event.currentTarget.dataset.id)
  },

  async selectDocumentById(id) {
    const selectedDocument = (this.data.documents || defaultKnowledgeDocuments).find((item) => item._id === id)
    if (!selectedDocument) return
    this.setData({ selectedDocument })
    await this.loadWikiPages()
    if (selectedDocument.builtin) return
    try {
      const topic = await callKnowledge({ action: 'readTopic', documentId: id })
      if (this.data.selectedDocument._id !== id || !topic.sections) return
      const content = topic.sections.map(row => [row.heading, row.content].filter(Boolean).join('\n')).join('\n\n')
      this.setData({ 'selectedDocument.content': content, 'selectedDocument.previewLoaded': Boolean(content) })
    } catch (_) { wx.showToast({ title: '正文暂时无法读取', icon: 'none' }) }
  },

  async runQaEvaluation() {
    if (this.data.qaRunning) return
    this.setData({ qaRunning: true })
    const questions = [
      ['灵山大佛多高', /88\s*米/],
      ['梵宫里能看到哪些工艺', /木雕|琉璃|壁画/],
      ['九龙灌浴讲的是什么故事', /诞生|出生/]
    ]
    try {
      let passed = 0
      for (const [message, expected] of questions) {
        const response = await weChatCloud.callFunction({ name: 'proxy', data: { action: 'chat', payload: { message } } })
        const answer = response.result || {}
        if (answer.error || !answer.reply) throw new Error('问答服务暂不可用')
        if (expected.test(answer.reply)) passed += 1
      }
      const total = questions.length
      const record = store.addQaEvaluationRecord({ passed, total, failed: total - passed, accuracy: Math.round(100 * passed / total), mode: '在线景点问答' })
      this.setData({ qaLatest: record, qaHistory: store.getQaEvaluationHistory() })
    } catch (error) { wx.showToast({ title: '本次复测未完成', icon: 'none' }) }
    finally { this.setData({ qaRunning: false }) }
  }
}))
