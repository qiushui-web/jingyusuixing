const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { test } = require('node:test')

const cases = require('./fixtures/rag-answer-cases.json').cases
const backend = path.join(__dirname, '../backend/server.cjs')
const villageId = 'wuxi-lingshan-scenic-area'

async function startIsolatedBackend(directory) {
  const child = spawn(process.execPath, [backend], {
    env: {
      ...process.env,
      FINCLIP_DATA_DIR: directory,
      FINCLIP_PORT: '0',
      FINCLIP_ADMIN_TOKEN: 'rag-evaluation-admin',
      FINCLIP_SEED_DEMO: 'false',
      SILICONFLOW_API_KEY: '',
      AMAP_WEB_SERVICE_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'ignore']
  })
  const port = await new Promise((resolve, reject) => {
    child.once('exit', code => reject(new Error('Evaluation backend exited with ' + code)))
    child.stdout.on('data', chunk => {
      const match = /127\.0\.0\.1:(\d+)/.exec(chunk)
      if (match) resolve(Number(match[1]))
    })
  })
  const sessionResponse = await fetch(`http://127.0.0.1:${port}/session`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
  })
  const { session } = await sessionResponse.json()
  return {
    async retrieve(query) {
      const response = await fetch(`http://127.0.0.1:${port}/functions/knowledge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-jingyu-session': session },
        body: JSON.stringify({ action: 'retrieve', query, villageId, topK: 5 })
      })
      assert.equal(response.status, 200, `检索接口失败：${query}`)
      return response.json()
    },
    async close() {
      if (child.exitCode !== null || child.signalCode !== null) return
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
  }
}

test('本地知识检索覆盖问答评测集中的逐题证据要求', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jingyu-rag-eval-'))
  const service = await startIsolatedBackend(directory)
  const results = []
  try {
    for (const item of cases) {
      const result = await service.retrieve(item.query)
      const evidence = result.items.find(chunk => chunk._id === item.evidenceId)
      const missingEvidence = item.requiredEvidence.filter(term => !String(evidence?.content || '').includes(term))
      results.push({
        id: item.id,
        group: item.group,
        evidenceRank: evidence ? result.items.indexOf(evidence) + 1 : 0,
        topResults: result.items.map(chunk => ({ id: chunk._id, title: chunk.title, heading: chunk.headingPath })),
        missingEvidence,
        retrievalMs: result.meta?.retrievalMs ?? null,
        queryRewriteStatus: result.meta?.queryRewriteStatus,
        rerankStatus: result.meta?.rerankStatus,
        answerFactsForManualReview: item.answerFacts,
        mustNotAssertForManualReview: item.mustNotAssert
      })
    }
  } finally {
    await service.close()
    await fs.rm(directory, { recursive: true, force: true })
  }

  const failed = results.filter(result => !result.evidenceRank || result.missingEvidence.length)
  const byGroup = Object.fromEntries([...new Set(cases.map(item => item.group))].map(group => [
    group,
    results.filter(result => result.group === group).filter(result => result.evidenceRank > 0 && !result.missingEvidence.length).length
      + '/' + cases.filter(item => item.group === group).length
  ]))
  const reciprocalRank = results.reduce((sum, result) => sum + (result.evidenceRank ? 1 / result.evidenceRank : 0), 0) / cases.length
  const retrievalTimes = results.map(result => result.retrievalMs).filter(Number.isFinite).sort((left, right) => left - right)
  const p95Index = Math.max(0, Math.ceil(retrievalTimes.length * 0.95) - 1)
  console.log(JSON.stringify({
    total: cases.length,
    evidencePass: cases.length - failed.length,
    evidencePassRate: Number(((cases.length - failed.length) / cases.length).toFixed(4)),
    recallAt1: Number((results.filter(result => result.evidenceRank === 1).length / cases.length).toFixed(4)),
    recallAt3: Number((results.filter(result => result.evidenceRank > 0 && result.evidenceRank <= 3).length / cases.length).toFixed(4)),
    reciprocalRank: Number(reciprocalRank.toFixed(4)),
    retrievalMs: {
      mean: Number((retrievalTimes.reduce((sum, value) => sum + value, 0) / retrievalTimes.length).toFixed(2)),
      p95: retrievalTimes[p95Index] ?? null
    },
    groups: byGroup,
    failures: failed.map(({ id, group, evidenceRank, topResults, missingEvidence }) => ({ id, group, evidenceRank, topResults, missingEvidence })),
    caseRanks: results.map(({ id, group, evidenceRank }) => ({ id, group, evidenceRank }))
  }, null, 2))
  assert.deepEqual(failed.map(result => result.id), [], '逐题证据命中或证据内容校验失败')
})
