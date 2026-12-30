# vite-plugin-zip-file

![Vite compatibility](https://registry.vite.dev/api/badges?package=vite-plugin-zip-file&tool=vite)
[![MIT LICENSE](https://img.shields.io/badge/LICENSE-MIT-green)](./LICENSE)
![size](https://img.shields.io/bundlephobia/min/vite-plugin-zip-file)
[![downloads](https://img.shields.io/npm/dw/vite-plugin-zip-file)](https://www.npmjs.com/package/vite-plugin-zip-file)

Zip files at build time.

**Tips: Node.js 20+ is required.**

## Install

```bash
yarn add vite-plugin-zip-file --dev
```

or

```bash
npm install vite-plugin-zip-file --save-dev
```

or

```bash
pnpm add vite-plugin-zip-file -D
```

## Options

| Params | Types | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `folderPath` | `string` | `false` | Vite `build.outDir` (typically `dist`) | Path to the source folder to be zipped (resolved relative to Vite `root` if relative) |
| `outPath` | `string` | `false` | Vite `root` (typically project root) | Output directory for the generated zip file (created automatically if missing) |
| `zipName` | `string` | `false` | `<folderName>.zip` (e.g. `dist.zip`) | Output zip filename (can include a relative subdirectory) |
| `enabled` | `boolean` | `false` | `true` | Controls whether the plugin is enabled (commonly toggled by environment) |
| `deleteFolder` | `boolean` | `false` | `false` | Whether to delete the source folder after zipping succeeds |
| `withoutMainFolder` | `boolean` | `false` | `false` | Whether to omit the outermost source folder inside the zip archive |

> **Note:**
> - If `vite build` fails, zipping is automatically skipped and source files are kept untouched.
> - If zipping itself fails (e.g., missing source directory or invalid output path), an error is logged and rethrown to fail the build.
> - When `deleteFolder: true`, `outPath` / `zipName` cannot point inside `folderPath` to prevent accidentally deleting the generated archive.

<br />

## 选项

<table>
  <thead>
    <tr>
      <th>参数</th>
      <th>类型</th>
      <th width="75">必填</th>
      <th width="160">默认值</th>
      <th>说明</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><code>folderPath</code></td>
      <td><code>string</code></td>
      <td>否</td>
      <td>Vite <code>build.outDir</code>（默认 <code>dist</code>）</td>
      <td>需要被压缩的源文件夹（相对路径基于 Vite <code>root</code> 解析）</td>
    </tr>
    <tr>
      <td><code>outPath</code></td>
      <td><code>string</code></td>
      <td>否</td>
      <td>Vite <code>root</code>（默认项目根目录）</td>
      <td>压缩包输出目录（目录不存在时自动递归创建）</td>
    </tr>
    <tr>
      <td><code>zipName</code></td>
      <td><code>string</code></td>
      <td>否</td>
      <td><code>&lt;folderName&gt;.zip</code>（如 <code>dist.zip</code>）</td>
      <td>压缩包名称（可包含相对子目录）</td>
    </tr>
    <tr>
      <td><code>enabled</code></td>
      <td><code>boolean</code></td>
      <td>否</td>
      <td><code>true</code></td>
      <td>用于控制插件是否启用，通常用于根据环境判断是否压缩文件</td>
    </tr>
    <tr>
      <td><code>deleteFolder</code></td>
      <td><code>boolean</code></td>
      <td>否</td>
      <td><code>false</code></td>
      <td>压缩完成后是否删除源文件夹</td>
    </tr>
    <tr>
      <td><code>withoutMainFolder</code></td>
      <td><code>boolean</code></td>
      <td>否</td>
      <td><code>false</code></td>
      <td>压缩后的文件是否去掉最外层主文件夹</td>
    </tr>
  </tbody>
</table>

> **说明：**
> - 若 `vite build` 构建失败，插件会自动跳过打包且不会删除源目录。
> - 若压缩过程发生异常（例如源目录不存在），插件会输出完整错误信息并重新抛出异常以终止构建，避免 CI 误判成功。
> - 开启 `deleteFolder: true` 时，目标压缩包路径不能位于 `folderPath` 内部，以防误删刚生成的压缩包。

<br />

## Usage

### Zero-config / 零配置

Automatically zips Vite's `build.outDir` (default `dist`) into `<outDirName>.zip` under the project root:

```ts
import { defineConfig } from 'vite';
import { viteZip } from 'vite-plugin-zip-file';

export default defineConfig({
  plugins: [viteZip()],
});
```

### Custom options / 自定义配置

```ts
import { defineConfig } from 'vite';
import { viteZip, type ViteZipConfig } from 'vite-plugin-zip-file';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from 'node:process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const zipOptions: ViteZipConfig = {
  folderPath: path.resolve(__dirname, 'dist'),
  outPath: path.resolve(__dirname),
  zipName: 'dist.zip',
  enabled: env.NODE_ENV === 'production',
};

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [viteZip(zipOptions)],
});
```