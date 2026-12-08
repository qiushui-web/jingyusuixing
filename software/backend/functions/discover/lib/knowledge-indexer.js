function createBatches(items, size = 20) {
  const batches = []
  for (let index = 0; index < items.length; index += size) batches.push(items.slice(index, index + size))
  return batches
}

async function mapWithConcurrency(items, worker, concurrency = 3) {
  const results = new Array(items.length)
  let cursor = 0
  async function run() {
    while (cursor < items.length) {
      const index = cursor++
      try { results[index] = { status: 'fulfilled', value: await worker(items[index], index) } }
      catch (error) { results[index] = { status: 'rejected', reason: error } }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, run))
  return results
}

module.exports = { createBatches, mapWithConcurrency }
