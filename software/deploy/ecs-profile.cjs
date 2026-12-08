const fs = require('node:fs')
const path = require('node:path')

function stageEcsMiniProgram(destination, source = path.resolve(__dirname, '../miniprogram')) {
  const privateFiles = new Set(['fide.project.config.json', 'project.private.config.json'])
  fs.cpSync(source, destination, {
    recursive: true,
    filter: file => !path.basename(file).startsWith('.') && !privateFiles.has(path.basename(file))
  })
  const config = {
    ...require(path.join(source, 'utils/finclip-config.js')),
    localServiceOrigin: 'https://47.95.255.102/finclip-api',
    gatewayOrigin: ''
  }
  fs.writeFileSync(path.join(destination, 'utils/finclip-config.js'),
    'module.exports = ' + JSON.stringify(config, null, 2) + '\n')
}

module.exports = { stageEcsMiniProgram }
