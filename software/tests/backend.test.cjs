const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { test } = require('node:test')

const admin = 'isolated-local-test-operator'
const backend = path.join(__dirname, '../backend/server.cjs')
const villageId = 'wuxi-lingshan-scenic-area'

async function openBackend(directory) {
  const child = spawn(process.execPath, [backend], {
    env: {
      ...process.env, FINCLIP_DATA_DIR: directory, FINCLIP_PORT: '0',
      FINCLIP_ADMIN_TOKEN: admin, SILICONFLOW_API_KEY: '', AMAP_WEB_SERVICE_KEY: '',
      NOTICE_RESEARCH_ENABLED: 'true'
    },
    stdio: ['ignore', 'pipe', 'ignore']
  })
  const port = await new Promise((resolve, reject) => {
    child.once('exit', code => reject(new Error('Server exited with ' + code)))
    child.stdout.on('data', chunk => {
      const match = /127\.0\.0\.1:(\d+)/.exec(chunk)
      if (match) resolve(Number(match[1]))
    })
  })
  async function post(endpoint, body, session = '', operator = '') {
    const response = await fetch('http://127.0.0.1:' + port + endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-jingyu-session': session, 'x-jingyu-admin': operator },
      body: JSON.stringify(body)
    })
    return { code: response.status, data: await response.json() }
  }
  async function get(endpoint, operator = '') {
    const response = await fetch('http://127.0.0.1:' + port + endpoint, {
      headers: { 'x-jingyu-admin': operator }
    })
    return { code: response.status, data: await response.json() }
  }
  return {
    post,
    get,
    call: (name, action, data, session, operator) => post('/functions/' + name, { ...data, action }, session, operator),
    async close() {
      if (child.exitCode !== null || child.signalCode !== null) return
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
  }
}

test('原业务调度、访客隔离、后台鉴权、文档流程及进程重启', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jingyu-finclip-test-'))
  let service = await openBackend(directory)
  try {
    const visitor = (await service.post('/session', {})).data.session
    const other = (await service.post('/session', {})).data.session
    assert.notEqual(visitor, other)
    assert.equal((await service.call('discover', 'adminProbe', {}, visitor)).data.isAdmin, false)
    assert.equal((await service.post('/admin/session', {}, visitor, 'invalid')).code, 403)
    assert.equal((await service.get('/metrics')).code, 403)
    const publicDashboard = await service.call('discover', 'adminDashboard', { periodDays: 7 }, visitor)
    assert.equal(publicDashboard.code, 200)
    assert.equal(publicDashboard.data.canManage, false)
    assert.equal((await service.post('/admin/session', {}, visitor, admin)).data.isAdmin, true)
    const metrics = await service.get('/metrics', admin)
    assert.equal(metrics.code, 200)
    assert.ok(metrics.data.metrics['http.POST./session.200'].samples >= 2)
    assert.equal((await service.call('discover', 'adminProbe', {}, visitor, admin)).data.isAdmin, true)
    assert.equal((await service.call('knowledge', 'adminGetConfig', {}, visitor)).code, 403)
    assert.equal((await service.call('sim-seed', 'status', {}, visitor)).code, 403)
    const seeded = await service.call('sim-seed', 'seed_all', {}, visitor, admin)
    assert.equal(seeded.data.success, true)
    assert.equal(seeded.data.written.users, 100)
    assert.ok(seeded.data.written.events > 1000)
    const dashboard = await service.call('discover', 'adminDashboard', { periodDays: 7 }, visitor, admin)
    assert.ok(dashboard.data.experienceSampleCount > 0)
    assert.ok(dashboard.data.serviceCount > 0)
    const catalog = await service.call('discover', 'list', { keyword: '[', villageId }, visitor)
    assert.equal(catalog.code, 200)
    assert.ok(!catalog.data.error)
    const input = { itemId: 'ls-007', placeName: '测试景点', rating: 4, content: '隔离测试评价', clientReviewId: 'stable-1' }
    const first = await service.call('discover', 'submitReview', input, visitor)
    const repeated = await service.call('discover', 'submitReview', input, visitor)
    assert.ok(first.data.success)
    assert.equal(repeated.data.reviewId, first.data.reviewId)
    const fromOther = await service.call('discover', 'submitReview', input, other)
    assert.notEqual(fromOther.data.reviewId, first.data.reviewId)
    const place = await service.call('discover', 'placeDetail', { itemId: 'ls-007' }, visitor)
    assert.equal(place.data.reviews.length, 2)
    const requestBooking = () => service.call('discover', 'createBookingDraft', {
      itemId: 'test-service', itemType: 'food', itemName: '验收服务'
    }, visitor)
    const [booking, parallelBooking] = await Promise.all([requestBooking(), requestBooking()])
    assert.ok(booking.data.success)
    assert.equal(parallelBooking.data.bookingId, booking.data.bookingId)
    assert.equal((await service.call('discover', 'listMyBookings', {}, other)).data.items.length, 0)
    const rejected = await service.call('discover', 'removeMyBooking', { bookingId: booking.data.bookingId }, other)
    assert.equal(rejected.data.ok, false)
    const ownBookings = await service.call('discover', 'listMyBookings', {}, visitor)
    assert.equal(ownBookings.data.items[0]._id, booking.data.bookingId)
    const removed = await service.call('discover', 'removeMyBooking', { bookingId: booking.data.bookingId }, visitor)
    assert.equal(removed.data.ok, true)
    const uploaded = await service.post('/files/upload', {
      base64: Buffer.from('# 本地验收资料\n灵山大佛通高 88 米。').toString('base64')
    }, visitor, admin)
    assert.equal(uploaded.code, 200)
    assert.ok(uploaded.data.fileID)
    assert.equal((await service.post('/files/download', { fileID: uploaded.data.fileID }, visitor)).code, 403)
    const registered = await service.call('knowledge', 'adminRegisterDocument', {
      title: '本地验收资料', fileType: 'md', fileID: uploaded.data.fileID, villageId
    }, visitor, admin)
    assert.ok(registered.data.success, JSON.stringify(registered.data))
    const work = { documentId: registered.data.documentId }
    assert.ok((await service.call('knowledge', 'adminStartIndex', work, visitor, admin)).data.success)
    let indexing
    for (let count = 0; count < 6; count++) {
      indexing = await service.call('knowledge', 'adminContinueJob', work, visitor, admin)
      if (indexing.data.status === 'indexed') break
    }
    assert.equal(indexing.data.status, 'indexed')
    assert.equal(indexing.data.reviewRequired, true)
    const beforeReview = await service.call('knowledge', 'retrieve', { query: '灵山大佛通高多少米', villageId }, visitor)
    assert.ok(beforeReview.data.items.every(item => item.documentId !== work.documentId))
    assert.equal((await service.call('knowledge', 'adminReviewDocument', { ...work, decision: 'approved' }, visitor)).code, 403)
    assert.equal((await service.call('knowledge', 'adminReviewDocument', { ...work, decision: 'approved' }, visitor, admin)).data.status, 'published')
    const wikiListAdmin = await service.call('knowledge', 'listWikiPages', { villageId }, visitor, admin)
    assert.equal(wikiListAdmin.data.pages.length, 1)
    assert.equal(wikiListAdmin.data.pages[0].status, 'draft')
    const wikiPageId = wikiListAdmin.data.pages[0]._id
    assert.equal((await service.call('knowledge', 'readWikiPage', { pageId: wikiPageId }, visitor)).data.error, 'WIKI_PAGE_UNAVAILABLE')
    assert.equal((await service.call('knowledge', 'adminReviewWikiPage', { pageId: wikiPageId, decision: 'approved' }, visitor)).code, 403)
    assert.equal((await service.call('knowledge', 'adminReviewWikiPage', { pageId: wikiPageId, decision: 'approved' }, visitor, admin)).data.status, 'published')
    const wikiPage = await service.call('knowledge', 'readWikiPage', { pageId: wikiPageId }, visitor)
    assert.equal(wikiPage.data.page.documentId, registered.data.documentId)
    assert.ok(wikiPage.data.page.evidence[0].chunkId)
    assert.match(wikiPage.data.page.content, /灵山大佛通高 88 米/)
    assert.ok(wikiPage.data.page.evidence[0].contentHash)
    const ontologySearch = await service.call('knowledge', 'retrieve', { query: '灵山大佛怎么走', villageId }, visitor)
    assert.ok(ontologySearch.data.meta.ontologyEntityIds.includes('wuxi-lingshan-scenic-area:spot:ls-007'))
    const retrieval = await service.call('knowledge', 'retrieve', { query: '灵山大佛通高多少米', villageId }, visitor)
    const shortRoute = await service.call('knowledge', 'retrieve', { query: '带老人只剩两小时怎么走', villageId, topK: 1 }, visitor)
    assert.equal(shortRoute.data.items[0].title, '两小时长辈轻松路线')
    assert.equal(shortRoute.data.items.length, 1)
    const longerResults = await service.call('knowledge', 'retrieve', { query: '带老人只剩两小时怎么走', villageId, topK: 3 }, visitor)
    assert.equal(longerResults.data.items.length, 3)
    for (const [name, action] of [['knowledge', 'listDocuments'], ['discover', 'listKnowledgeDocuments']]) {
      const listed = await service.call(name, action, { villageId }, visitor)
      assert.ok(listed.data.documents.some(document => document.title === '两小时长辈轻松路线'))
      assert.ok(listed.data.documents.every(document => !document._id.startsWith('sim-kdoc-')))
    }
    assert.ok((retrieval.data.chunks || []).some(item => item.title === '本地验收资料'))
    const notice = await service.call('notices', 'publicSnapshot', { scenicAreaId: villageId }, visitor)
    assert.ok(notice.data.success, JSON.stringify(notice.data))
    const approvedContent = {
      requestId: 'notice-1', expectedRevision: 0, scenicAreaId: villageId,
      input: {
        sourceId: 'acceptance-test', sourceTitle: '本地验收公告', evidenceText: '灵山大佛暂停开放。',
        evidenceRefs: ['acceptance-test:text:0-8'], entityId: 'ls-007',
        predicate: 'availability', value: 'closed',
        validFrom: new Date(Date.now() - 3600000).toISOString(),
        validTo: new Date(Date.now() + 3600000).toISOString(),
        visibility: 'public'
      }
    }
    assert.equal((await service.call('notices', 'ingest', approvedContent, visitor)).code, 403)
    const ingested = await service.call('notices', 'ingest', approvedContent, visitor, admin)
    assert.ok(ingested.data.success, JSON.stringify(ingested.data))
    const approved = await service.call('notices', 'review', {
      requestId: 'notice-2', expectedRevision: ingested.data.revision, scenicAreaId: villageId,
      factId: ingested.data.result.factId, decision: 'approved'
    }, visitor, admin)
    assert.ok(approved.data.success, JSON.stringify(approved.data))
    const published = await service.call('notices', 'publicSnapshot', { scenicAreaId: villageId, entityIds: ['ls-007'] }, visitor)
    assert.equal(published.data.evidence[0].sourceTitle, '本地验收公告')
    const revoked = await service.call('notices', 'revoke', {
      requestId: 'notice-3', expectedRevision: approved.data.revision, scenicAreaId: villageId,
      factId: ingested.data.result.factId
    }, visitor, admin)
    assert.ok(revoked.data.success)
    const afterRevoke = await service.call('notices', 'publicSnapshot', { scenicAreaId: villageId, entityIds: ['ls-007'] }, visitor)
    assert.equal(afterRevoke.data.evidence.length, 0)
    const model = await service.call('proxy', 'chat', { payload: { message: '灵山大佛多高' } }, visitor)
    assert.equal(model.data.no_api_key, true)
    await service.close()
    service = await openBackend(directory)
    const retained = await service.call('discover', 'placeDetail', { itemId: 'ls-007' }, visitor)
    assert.ok(retained.data.reviews.some(item => item._id === first.data.reviewId))
    const simulated = await service.call('sim-seed', 'status', {}, visitor, admin)
    assert.equal(simulated.data.counts.users, 100)
  } finally {
    await service.close()
    await fs.rm(directory, { recursive: true, force: true })
  }
})
