const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { stageEcsMiniProgram } = require('./ecs-profile.cjs')

const source = path.resolve(__dirname, '..')
const downloadName = '景域随行-体验包.zip'
const publicDownloadName = 'experience.zip'
const documents = ['项目需求与执行指令.md', '评委运行说明.md', '兼容矩阵与验收记录.md', '逐页验收台账.md']
const excluded = new Set(['.git', '.local', 'node_modules', 'bin', 'obj', 'session-key',
  'service.env', 'fide.project.config.json', 'project.private.config.json'])

function copySource(from, to) {
  fs.cpSync(from, to, {
    recursive: true,
    filter: (file) => {
      const name = path.basename(file)
      return !excluded.has(name) && !name.startsWith('.env') && !fs.lstatSync(file).isSymbolicLink()
    }
  })
}

function zip(file, root, entries) {
  const python = process.platform === 'win32' ? 'python' : 'python3'
  execFileSync(python, [path.join(__dirname, 'zip-release.py'), file, root, ...entries], { stdio: 'inherit' })
}

function checksum(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

async function run() {
  const [output, buildInput, windowsInput, docsInput, apkInput, ...extra] = process.argv.slice(2)
  if (!output || extra.length) {
    throw new Error('Usage: node deploy/package-ecs.cjs <new output directory> [builder module or app.zip] [Windows publish directory] [competition documents directory] [Android APK]')
  }
  const destination = path.resolve(output)
  const fromSource = path.relative(source, destination)
  if (!fromSource || (!fromSource.startsWith('..' + path.sep) && fromSource !== '..' && !path.isAbsolute(fromSource))) {
    throw new Error('Choose an output directory outside the source project')
  }
  if (fs.existsSync(destination)) throw new Error('Choose a new output directory')
  const competitionDocs = docsInput ? path.resolve(docsInput) : ''
  const windowsHost = windowsInput ? path.resolve(windowsInput) : ''
  const androidApk = apkInput ? path.resolve(apkInput) : ''
  if (competitionDocs) {
    for (const file of documents) {
      if (!fs.existsSync(path.join(competitionDocs, file))) throw new Error('Missing competition document: ' + file)
    }
  }
  if (windowsHost && !fs.existsSync(path.join(windowsHost, 'JingyuWindowsHost.exe'))) {
    throw new Error('Missing JingyuWindowsHost.exe in the Windows publish directory')
  }
  if (androidApk && (!fs.existsSync(androidApk) || path.extname(androidApk).toLowerCase() !== '.apk')) {
    throw new Error('Android APK path must point to an existing .apk file')
  }

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-scenic-release-'))
  try {
    const publicRoot = path.join(staging, 'public')
    const miniProgram = path.join(staging, 'miniprogram')
    const sourcePackage = path.join(staging, '景域随行源码')
    const delivery = path.join(staging, 'delivery')
    fs.mkdirSync(publicRoot)
    fs.mkdirSync(delivery)
    fs.mkdirSync(sourcePackage)
    for (const entry of ['.gitignore', 'miniprogram', 'backend', 'deploy', 'hosts', 'tests']) {
      copySource(path.join(source, entry), path.join(sourcePackage, entry))
    }
    const releaseScripts = path.join(sourcePackage, 'deploy')
    stageEcsMiniProgram(miniProgram, path.join(sourcePackage, 'miniprogram'))
    fs.copyFileSync(path.join(releaseScripts, 'index.html'), path.join(publicRoot, 'index.html'))
    fs.copyFileSync(path.join(releaseScripts, 'android-download.html'), path.join(publicRoot, 'android-download.html'))
    if (androidApk) {
      fs.copyFileSync(androidApk, path.join(publicRoot, 'jingyu-scenic-android.apk'))
      fs.copyFileSync(androidApk, path.join(delivery, '景域随行-Android-演示版.apk'))
    }
    fs.copyFileSync(path.join(releaseScripts, 'STUDIO.md'), path.join(staging, 'README.md'))
    for (const file of competitionDocs ? documents : []) {
      fs.copyFileSync(path.join(competitionDocs, file), path.join(staging, file))
      fs.copyFileSync(path.join(staging, file), path.join(delivery, file))
    }
    zip(path.join(publicRoot, downloadName), staging, ['miniprogram', 'README.md', ...(competitionDocs ? documents : [])])
    fs.copyFileSync(path.join(publicRoot, downloadName), path.join(delivery, downloadName))
    fs.renameSync(path.join(publicRoot, downloadName), path.join(publicRoot, publicDownloadName))
    fs.copyFileSync(path.join(staging, 'README.md'), path.join(delivery, 'README.md'))

    fs.mkdirSync(path.join(staging, 'release'))
    fs.cpSync(miniProgram, path.join(staging, 'release/miniprogram'), { recursive: true })
    fs.cpSync(path.join(sourcePackage, 'backend'), path.join(staging, 'release/backend'), { recursive: true })
    execFileSync('tar', ['-czf', path.join(delivery, '景域随行-服务器部署包.tar.gz'), '-C', staging, 'release', 'public'], { stdio: 'inherit' })

    fs.copyFileSync(path.join(staging, 'README.md'), path.join(sourcePackage, 'README.md'))
    for (const file of competitionDocs ? documents : []) {
      fs.copyFileSync(path.join(staging, file), path.join(sourcePackage, file))
    }
    zip(path.join(delivery, '景域随行-源码包.zip'), staging, ['景域随行源码'])
    for (const [from, to] of [['deploy-ecs.sh', '景域随行-部署脚本.sh'], ['rollback-ecs.sh', '景域随行-回滚脚本.sh']]) {
      fs.copyFileSync(path.join(releaseScripts, from), path.join(delivery, to))
    }
    fs.copyFileSync(path.join(releaseScripts, 'deploy-android-download.sh'),
      path.join(delivery, '景域随行-Android下载发布脚本.sh'))

    if (buildInput) {
      const input = path.resolve(buildInput)
      let compiledApp = input
      if (!input.toLowerCase().endsWith('.zip')) {
        const buildOutput = path.join(staging, 'compiled')
        const { Project } = require(input)
        const project = new Project({ projectPath: miniProgram, output: buildOutput, type: 'miniprogram' })
        await project.build({})
        compiledApp = path.join(buildOutput, 'app.zip')
      } else {
        console.warn('Using an externally compiled app.zip. Verify it was built from the same sources before release.')
      }
      fs.copyFileSync(compiledApp, path.join(delivery, '景域随行-小程序编译包.zip'))
    }
    if (windowsHost) {
      const windowsStage = path.join(staging, 'windows')
      copySource(windowsHost, windowsStage)
      zip(path.join(delivery, '景域随行-Windows宿主包.zip'), windowsStage, fs.readdirSync(windowsStage))
    }

    const checksums = fs.readdirSync(delivery).sort().map(file => checksum(path.join(delivery, file)) + '  ' + file)
    fs.writeFileSync(path.join(delivery, 'SHA256SUMS.txt'), checksums.join('\n') + '\n')
    fs.mkdirSync(destination)
    for (const file of fs.readdirSync(delivery)) {
      fs.copyFileSync(path.join(delivery, file), path.join(destination, file), fs.constants.COPYFILE_EXCL)
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

run().catch((error) => { console.error(error.message); process.exitCode = 1 })
