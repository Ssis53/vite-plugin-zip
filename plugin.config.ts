/*
 * @Author: xiangfu.wu
 * @Date: 2022-08-18 16:59:00
 * @Description: 🚀
 * @FilePath: /vite-plugin-zip-file/plugin.config.ts
 */

import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from './package.json' with { type: 'json' };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({
  publicDir: false,
  build: {
    minify: false,
    lib: {
      entry: path.resolve(__dirname, 'src/utils/index.ts'),
      name: 'index',
      fileName: (format) => (format === 'cjs' ? 'index.cjs' : 'index.mjs'),
      formats: ['cjs', 'es'],
    },
    rollupOptions: {
      // 忽略处理 Node 内置模块和 runtime 依赖
      external: [
        /^node:/,
        'crypto',
        'fs',
        'path',
        'stream',
        'url',
        ...Object.keys(pkg.dependencies),
      ],
    },
    outDir: './lib',
  },
});