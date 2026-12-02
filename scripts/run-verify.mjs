// 用仓库内 esbuild 打包夜班引擎验收脚本并立即执行（不依赖全局 ts 运行器）。
import { build } from '/workspace/frontend/node_modules/esbuild/lib/main.js'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

await build({
  entryPoints: ['/workspace/scripts/verify-night-shift.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'warning',
  outfile: '/tmp/verify-night-shift.mjs',
  plugins: [
    {
      name: 'at-alias',
      setup(bundler) {
        bundler.onResolve({ filter: /^@\// }, (args) => ({
          path: path.resolve('/workspace/frontend/src', `${args.path.slice(2)}.ts`),
        }))
      },
    },
  ],
})

await import(pathToFileURL('/tmp/verify-night-shift.mjs').href)
