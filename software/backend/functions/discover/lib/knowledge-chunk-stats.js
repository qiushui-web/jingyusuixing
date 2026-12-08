function isMissingCollection(error) {
  const code = String(error && (error.errCode || error.code) || '')
  const message = String(error && (error.message || error.errMsg) || error || '')
  return code === '-502005' || code === 'DATABASE_COLLECTION_NOT_EXIST' ||
    /database collection not exist(?:s|ed)?\b|collection not exist(?:s|ed)?\b|table not exist(?:s|ed)?\b|resource not found/i.test(message)
}

async function getDocumentChunkStats(db, documents) {
  try {
    const stats = await Promise.all(documents.map(async (document) => {
      const result = await db.collection('knowledge_chunks').where({ documentId: document._id }).limit(200).get()
      const chunks = result.data || []
      return { documentId: document._id, chunkCount: chunks.length, indexedChunkCount: chunks.filter((chunk) => chunk.indexStatus === 'indexed').length }
    }))
    return { available: true, stats }
  } catch (error) {
    if (!isMissingCollection(error)) throw error
    return { available: false, stats: documents.map((document) => ({ documentId: document._id, chunkCount: 0, indexedChunkCount: 0 })) }
  }
}

module.exports = { getDocumentChunkStats, isMissingCollection }
