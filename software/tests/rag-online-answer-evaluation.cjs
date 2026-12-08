const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')

const cases = require('./fixtures/rag-answer-cases.json').cases
const backend = path.join(__dirname, '../backend/server.cjs')
const villageId = 'wuxi-lingshan-scenic-area'
const outputFile = path.join(__dirname, `../evidence/rag-online-answer-evaluation-${Date.now()}.json`)

async function startBackend(directory) {
  const child = spawn(process.execPath, [backend], {
    env: {
      ...process.env,
      FINCLIP_DATA_DIR: directory,
      FINCLIP_PORT: '0',
      FINCLIP_ADMIN_TOKEN: 'rag-online-evaluation-admin',
      FINCLIP_SEED_DEMO: 'false',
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
  const baseUrl = `http://127.0.0.1:${port}`
  const sessionResponse = await fetch(`${baseUrl}/session`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
  })
  const { session } = await sessionResponse.json()
  const healthResponse = await fetch(`${baseUrl}/functions/proxy`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-jingyu-session': session },
    body: JSON.stringify({ action: 'health' })
  })
  const health = await healthResponse.json()
  if (!health.data?.chatConfigured) {
    child.kill()
    throw new Error('The project provider is not configured in this process')
  }
  return {
    async chat(message) {
      const response = await fetch(`${baseUrl}/functions/proxy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-jingyu-session': session },
        body: JSON.stringify({
          action: 'chat',
          payload: { message, context: { villageId, villageName: '无锡灵山胜境' } }
        })
      })
      const data = await response.json()
      if (response.status !== 200) throw new Error(`Chat returned HTTP ${response.status}`)
      return data
    },
    async close() {
      if (child.exitCode !== null || child.signalCode !== null) return
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
  }
}

async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jingyu-rag-online-eval-'))
  const service = await startBackend(directory)
  const startedAt = new Date().toISOString()
  const results = []
  try {
    for (const [index, item] of cases.entries()) {
      process.stdout.write(`Online answer ${index + 1}/${cases.length}: ${item.id}\n`)
      try {
        const response = await service.chat(item.query)
        results.push({
          id: item.id,
          group: item.group,
          query: item.query,
          reply: response.reply || '',
          fallback: Boolean(response.fallback),
          verifierStatus: response.verifierStatus || 'not-reported',
          timing: response.timing || null,
          sources: (response.sources || []).map(source => ({
            chunkId: source.chunkId || '',
            title: source.title || '',
            section: source.section || '',
            excerpt: source.excerpt || ''
          })),
          expectedEvidenceId: item.evidenceId,
          answerFacts: item.answerFacts,
          mustNotAssert: item.mustNotAssert,
          replyContainsExpectedEvidenceId: (response.sources || []).some(source => source.chunkId === item.evidenceId)
        })
      } catch (error) {
        results.push({ id: item.id, group: item.group, query: item.query, error: String(error.message || error) })
      }
    }
  } finally {
    await service.close()
    await fs.rm(directory, { recursive: true, force: true })
  }

  const summary = {
    evaluatedAt: startedAt,
    mode: 'local-isolated-backend-real-proxy-chat-online-provider',
    caseCount: cases.length,
    completed: results.filter(result => result.reply).length,
    errors: results.filter(result => result.error).length,
    fallbacks: results.filter(result => result.fallback).length,
    verifierSupported: results.filter(result => result.verifierStatus === 'supported').length,
    verifierRevised: results.filter(result => result.verifierStatus === 'revised').length,
    verifierUnavailable: results.filter(result => !['supported', 'revised'].includes(result.verifierStatus) && result.reply).length,
    expectedEvidenceInGeneratedSources: results.filter(result => result.replyContainsExpectedEvidenceId).length,
    results
  }
  await fs.writeFile(outputFile, JSON.stringify(summary, null, 2) + '\n', 'utf8')
  process.stdout.write(JSON.stringify({
    outputFile,
    caseCount: summary.caseCount,
    completed: summary.completed,
    errors: summary.errors,
    fallbacks: summary.fallbacks,
    verifierSupported: summary.verifierSupported,
    verifierRevised: summary.verifierRevised,
    verifierUnavailable: summary.verifierUnavailable,
    expectedEvidenceInGeneratedSources: summary.expectedEvidenceInGeneratedSources,
    cases: results.map(({ id, reply, verifierStatus, fallback, error, sources, timing }) => ({
      id, reply, verifierStatus, fallback, error,
      sourceTitles: sources?.map(source => source.title),
      timing
    }))
  }, null, 2) + '\n')
}

main().catch(error => {
  process.stderr.write(String(error.message || error) + '\n')
  process.exitCode = 1
})
