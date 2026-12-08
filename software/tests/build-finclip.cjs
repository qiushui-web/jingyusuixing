const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { stageEcsMiniProgram } = require('../deploy/ecs-profile.cjs')

async function main() {
  const [compiler, output, profile, ...extra] = process.argv.slice(2)
  if (!compiler || !output || (profile && profile !== '--ecs') || extra.length) {
    throw new Error('Usage: node tests/build-finclip.cjs <FinClip builder module> <output directory> [--ecs]')
  }
  const source = path.resolve(__dirname, '../miniprogram')
  const target = path.resolve(output)
  if (target === source || target.startsWith(source + path.sep)) throw new Error('Choose an output outside the source directory')
  const { Project } = require(path.resolve(compiler))
  const stagingRoot = profile === '--ecs' ? fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-finclip-build-')) : null
  try {
    let projectPath = source
    if (stagingRoot) {
      projectPath = path.join(stagingRoot, 'miniprogram')
      stageEcsMiniProgram(projectPath)
    }
    const project = new Project({ projectPath, output: target, type: 'miniprogram' })
    await project.build({})
    if (!fs.existsSync(path.join(target, 'app.zip'))) throw new Error('Compiler did not package app.zip')
  } finally {
    if (stagingRoot) fs.rmSync(stagingRoot, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
