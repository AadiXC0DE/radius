const { execFileSync } = require('node:child_process')
const path = require('node:path')

// Run the real TypeScript contracts at build time. Neither the SDK nor an
// extra channel-list copy is added to the production renderer hot path.
function checkInternalPageChannels(appRoot) {
  execFileSync(process.execPath, [
    '--import', require.resolve('tsx'),
    path.join(appRoot, 'scripts/check-internal-page-channels.ts'),
  ], {
    cwd: appRoot,
    env: { ...process.env, TSX_TSCONFIG_PATH: path.join(appRoot, 'tsconfig.test.json') },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
}

module.exports = { checkInternalPageChannels }
