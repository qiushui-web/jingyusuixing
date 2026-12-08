const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const [, , baselineArg, outputArg] = process.argv
if (!baselineArg) throw new Error('Usage: node tests/compare-baseline.cjs <original miniprogram directory> [output JSON]')

const baseline = path.resolve(baselineArg)
const finclip = path.resolve(__dirname, '../miniprogram')
const read = (root, file) => fs.readFileSync(path.join(root, file))
const json = (root, file) => JSON.parse(read(root, file))
const routes = config => [
  ...config.pages,
  ...(config.subpackages || config.subPackages || []).flatMap(pkg => pkg.pages.map(page => pkg.root + '/' + page))
]
const originalConfig = json(baseline, 'app.json')
const finclipConfig = json(finclip, 'app.json')
assert.deepEqual(routes(finclipConfig), routes(originalConfig), 'Registered routes differ')
assert.deepEqual(finclipConfig.tabBar.list, originalConfig.tabBar.list, 'Tab bar entries differ')

function pageBindings(root, page) {
  const template = read(root, page + '.wxml').toString('utf8')
  const events = /\b(?:capture-)?(?:bind|catch):?(\w+)\s*=\s*["']([^"']+)["']/g
  return [...new Set([...template.matchAll(events)].map(([, event, handler]) => event + ':' + handler))].sort()
}

function fileChanges(directory) {
  const files = fs.readdirSync(path.join(baseline, directory), { withFileTypes: true, recursive: true })
    .filter(item => item.isFile())
    .map(item => path.relative(baseline, path.join(item.parentPath, item.name)).split(path.sep).join('/'))
    .sort()
  const differences = files.filter(file => !fs.existsSync(path.join(finclip, file)) || !read(baseline, file).equals(read(finclip, file)))
  return { files: files.length, differences }
}

const report = {
  kind: 'static-source-comparison',
  assets: fileChanges('assets'),
  components: fileChanges('components'),
  pages: routes(originalConfig).map(route => {
    const originalBindings = pageBindings(baseline, route)
    const finclipBindings = pageBindings(finclip, route)
    return {
      route,
      changed: ['js', 'json', 'wxml', 'wxss'].filter(ext => {
        const file = route + '.' + ext
        const original = fs.existsSync(path.join(baseline, file))
        const adapted = fs.existsSync(path.join(finclip, file))
        return original !== adapted || (original && !read(baseline, file).equals(read(finclip, file)))
      }),
      baselineBindings: originalBindings,
      removedBindings: originalBindings.filter(value => !finclipBindings.includes(value)),
      addedBindings: finclipBindings.filter(value => !originalBindings.includes(value))
    }
  })
}
assert.deepEqual(report.assets.differences, [], 'Original assets differ')
const result = JSON.stringify(report, null, 2) + '\n'
if (outputArg) fs.writeFileSync(outputArg, result)
else process.stdout.write(result)
