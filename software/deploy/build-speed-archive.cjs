const { execFileSync } = require('node:child_process')
const path = require('node:path')

const [output, ...extra] = process.argv.slice(2)
if (!output || extra.length) {
  throw new Error('Usage: node deploy/build-speed-archive.cjs <new output directory>')
}
execFileSync(process.execPath, [path.join(__dirname, 'package-ecs.cjs'), output], { stdio: 'inherit' })
