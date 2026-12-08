function createCloudRepository(db, scope) {
  const collectionName = 'research_notice_journals'
  return {
    async read() {
      const result = await db.collection(collectionName).where({ _id: scope }).limit(1).get()
      if (!result.data || !result.data.length) throw new Error('DATABASE_INIT_REQUIRED')
      const { _id, _openid, ...journal } = result.data[0]
      return journal
    },
    async transact(update) {
      if (typeof db.runTransaction !== 'function') throw new Error('TRANSACTION_UNAVAILABLE')
      return db.runTransaction(async (transaction) => {
        const document = transaction.collection(collectionName).doc(scope)
        const result = await document.get()
        if (!result.data) throw new Error('DATABASE_INIT_REQUIRED')
        const { _id, _openid, ...current } = result.data
        const { journal, response } = update(current)
        if (!response.replayed) await document.set({ data: journal })
        return response
      })
    }
  }
}
module.exports = { createCloudRepository }
