const crypto = require('node:crypto')

function pageId(document) {
  const identity = [document.villageId, document._id, document.version].join(':')
  return `wiki-${crypto.createHash('sha256').update(identity).digest('hex').slice(0, 32)}`
}

function buildWikiDraft(document, chunks, now = Date.now()) {
  if (!document || !document._id || !document.villageId) throw new Error('wiki_document_required')
  if (document.status !== 'published' || document.activeVersion !== true || document.verificationStatus !== 'approved') {
    throw new Error('wiki_source_not_published')
  }
  const sourceChunks = (Array.isArray(chunks) ? chunks : [])
    .filter((chunk) => chunk && chunk.documentId === document._id && chunk.active === true
      && chunk.indexStatus === 'indexed' && chunk.verificationStatus === 'approved')
    .sort((left, right) => Number(left.chunkIndex || 0) - Number(right.chunkIndex || 0))
  if (!sourceChunks.length || sourceChunks.length !== Number(document.chunkCount || 0)) throw new Error('wiki_evidence_incomplete')

  const sections = sourceChunks.map((chunk, index) => {
    const heading = String(chunk.headingPath || `資料片段 ${index + 1}`).trim()
    const summary = String(chunk.parentSummary || '').trim()
    const content = String(chunk.content || '').trim()
    const body = summary && summary !== content ? `${summary}\n\n${content}` : content
    const source = String(chunk.source || document.source || document.title || '景区资料')
    const location = [heading, Number(chunk.page) > 0 ? `第${Number(chunk.page)}页` : ''].filter(Boolean).join(' · ')
    const sourceUrl = String(chunk.sourceUrl || document.sourceUrl || '')
    return `## ${heading}\n\n${body}\n\n资料来源：${source}${location ? ` · ${location}` : ''}${sourceUrl ? ` · ${sourceUrl}` : ''}`
  })
  const evidence = sourceChunks.map((chunk) => ({
    chunkId: chunk._id,
    contentHash: String(chunk.contentHash || ''),
    headingPath: String(chunk.headingPath || ''),
    source: String(chunk.source || document.source || document.title || ''),
    sourceUrl: String(chunk.sourceUrl || document.sourceUrl || ''),
    page: Number(chunk.page || 0)
  }))
  return {
    _id: pageId(document),
    schemaVersion: 1,
    villageId: document.villageId,
    documentId: document._id,
    sourceVersion: String(document.version || ''),
    sourceContentHash: String(document.contentHash || ''),
    title: String(document.title || '景区知识专题'),
    status: 'draft',
    content: `# ${String(document.title || '景区知识专题')}\n\n${sections.join('\n\n')}`,
    evidence,
    generation: { method: 'reviewed-chunk-projection-v1', generatedAt: now },
    createdAt: now,
    updatedAt: now,
    reviewedAt: 0,
    reviewedBy: ''
  }
}

function wikiPageAccessible(page, document, now = Date.now()) {
  return Boolean(page && page.status === 'published' && document
    && document._id === page.documentId && document.villageId === page.villageId
    && document.version === page.sourceVersion
    && String(document.contentHash || '') === String(page.sourceContentHash || '')
    && document.status === 'published'
    && document.activeVersion === true && document.verificationStatus === 'approved'
    && (!Number(document.validFrom) || Number(document.validFrom) <= now)
    && (!Number(document.validUntil) || Number(document.validUntil) >= now))
}

module.exports = { buildWikiDraft, pageId, wikiPageAccessible }
