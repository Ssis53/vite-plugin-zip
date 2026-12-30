# Task 01：核心缺陷修复、重构与工程化完善

- **关联仓库**：`Ssis53/vite-plugin-zip`（npm 包名 `vite-plugin-zip-file`，基线版本 `6.0.1` → 发布版本 `6.1.0`）
- **当前状态**：已合并（PR #11，发布 `v6.1.0`）
- **对应勾选清单**：[../TODO.md](../TODO.md)

---

## 一、研究阶段（Research）

### 1.1 现状盘点

- **运行环境与依赖**：`engines.node >= 20`，唯一运行时依赖 `jszip@3.10.1`，`peerDependencies` 声明 `vite >= 2.0.0`、`rollup >= 2.78.0`，`devDependencies` 使用 `vite ^8.3.0`、`typescript ^5.8.2`。
- **代码规模**：全部插件源码位于 `src/utils/index.ts`（150 行）；构建配置为 `plugin.config.ts` 与 `tsconfig.json`；构建产物 `lib/index.mjs`、`lib/index.cjs`、`lib/index.d.ts` 受 git 追踪。
- **测试与 CI**：目前仅有 `test/zip-path.test.mjs` 中的 2 个路径分隔符用例，无 GitHub Actions CI 工作流。

### 1.2 历史 Issue / PR 调研

| 编号 | 主题 | 调研结论与启示 |
| :--- | :--- | :--- |
| #4 | 希望零配置默认打包 `dist` 为 `dist.zip` | 存在明确的零配置诉求，但当前 TS 类型仍把 `folderPath`/`outPath` 设为必填且未对齐 Vite `build.outDir`。 |
| #5 | `ENOENT: scandir '.../dist'`（配置了子目录 `outPath`） | 错误信息不友好，且不存在的 `outPath` 未自动创建。 |
| #6 | 与 `vite-plugin-compression` 联用时 `.gz` 未被打入 zip | 两个插件同为 `enforce: 'post'` + `closeBundle`，Rollup 默认并行执行 `closeBundle`。需对象 hook `sequential: true` 根治，但受 Rollup 2 兼容限制。 |
| #8 | PR 提议新增 `internalDir` 选项（已关闭） | 已通过 `withoutMainFolder` 满足相同需求，无需新增重复语义配置。 |
| #9 | Windows 打包的 zip 在 macOS 解压路径错乱 | 已修复为固定 `/` 分隔符，但缺少 Windows CI 防回归。 |
| #10 | `lib/index.d.ts` 输出路径错误导致类型失效 | 已通过 `rootDir` 修复，但缺少测试校验类型产物路径，且 `tsconfig.json` 的 `include` 与 `rootDir` 仍存在隐性不匹配。 |

### 1.3 源码逐项审计发现的问题

1. **构建失败误打包（严重）**：`closeBundle()` 未接收 `error` 参数；Rollup/Vite 构建报错后仍会触发 `closeBundle(error)`，导致把旧产物打成 zip、甚至在 `deleteFolder: true` 时误删目录并输出成功日志。
2. **错误吞没与日志失真（严重）**：`catch` 块里使用 `JSON.stringify(error)`，对 `Error` 对象会输出 `{}`，真实原因丢失；且吞掉异常不抛出，导致 CI 构建在打包失败时仍以退出码 `0` 结束。
3. **全局状态污染（严重）**：顶层变量 `let logger = {} as Logger` 在多插件实例/多环境构建下互相覆盖；若未调用 `configResolved` 直接执行 `closeBundle`，会抛出 `TypeError`。
4. **输出路径与自包含误删风险（严重）**：
   - `outPath`（或 `zipName` 含子目录）不存在时，`writeFileSync` 直接报 `ENOENT`。
   - 当目标 zip 落在 `folderPath` 内部时，扫描阶段未排除目标文件；若同时开启 `deleteFolder: true`，刚生成的 zip 会被 `removeFolder(folderPath)` 一并删除。
5. **类型与默认值脱节（中等）**：
   - `ViteZipConfig` 未导出，调用方无法复用配置类型。
   - `viteZip(customConfig)` 不允许无参调用，且 `folderPath`、`outPath` 在类型层面必填，与默认值和 Issue #4 诉求冲突。
   - 默认值在模块加载时基于 `process.cwd()` 写死为 `/dist`，未读取 `configResolved` 中的 `config.root` 和 `config.build.outDir`。
6. **文件系统边界缺陷（中等）**：
   - 空子目录不会被写入 ZIP。
   - `fs.statSync` 遇到悬空符号链接会直接抛 `ENOENT`，遇到循环符号链接会栈溢出。
   - 手写递归 `removeFolder` 存在跟随目录符号链接误删目标内容的风险（Node 20+ 原生已有 `fs.promises.rm`）。
   - `readFileSync` + `generateAsync({ type: 'nodebuffer' })` + `writeFileSync` 全量同步占用内存且非原子写入，中断时会留下损坏的半截 zip。
7. **代码冗余与拼写（轻微）**：
   - `new Promise` 包裹 `async` / `.then().catch()` 反模式。
   - `removeZip` 在压缩前和写入前被重复调用两次，失败时还会提前破坏旧 zip。
   - `path.join(dirPath, pathSep, fileName)`、`folderPath.split(pathSep).pop()` 写法冗余。
   - 日志文案 `zip floder` 拼写错误；`README.md` 存在 `Rquired` 拼写错误以及必填/默认值自相矛盾；GitHub 仓库描述误写为 `Gzip files at build time.`。
8. **工程配置缺陷（轻微）**：
   - `package.json` 含未使用的 devDependency `@rollup/plugin-node-resolve`，缺少 `prepublishOnly` 钩子。
   - `tsconfig.json` 中 `rootDir: "src/utils"` 而 `include: ["src/**/*"]`，在 `src/` 下新增任意 `.ts` 文件都会导致 `tsc` 失败。
   - `plugin.config.ts` 未覆盖 `node:` 前缀 external，且库产物默认开启 `minify` 不利于报错堆栈排查。

### 1.4 技术权衡结论

- **写出端流式化，读入端避免无限制 `createReadStream`**：
  - 写出端采用 `zip.generateNodeStream()` 管道写入同目录临时文件，完成后 `fs.promises.rename` 原子替换目标 zip（失败则清理临时文件），可显著降低峰值内存并防止产生半截损坏文件。
  - 读入端不直接对所有文件批量传 `fs.createReadStream()` 给 JSZip，避免数千个小文件瞬间打开过多文件描述符触发 `EMFILE`；采用异步 `fs.promises.readFile` 读取，兼顾稳定性与非阻塞特性。
- **保留 `await import('jszip')` 懒加载**：在 `enabled: false`（如非生产构建）时完全不加载 `jszip`，保持零启动开销。
- **暂不改对象形式 `closeBundle`**：`closeBundle: { order: 'post', sequential: true, handler }` 要求 Rollup 3+（Vite 4+），会破坏当前 `peerDependencies` 对 Vite 2/3 的兼容声明，留待 v7.0 主版本统一升级。

---

## 二、规划阶段（Plan）

### 2.1 本次范围（In Scope / Out of Scope）

**本次纳入（In Scope）：**
- `src/utils/index.ts` 全部 P0 缺陷修复与异步流式写出重构。
- `plugin.config.ts`、`tsconfig.json`、`package.json` 清理与加固，重新生成 `lib/` 产物。
- 补齐单元测试、Vite 真实构建集成测试、CJS/ESM 与 `.d.ts` 验证测试。
- 新增 GitHub Actions CI（Ubuntu + Windows 矩阵）。
- 更新根目录 `README.md`（中英文）及后续同步 GitHub 仓库简介。

**本次暂缓（Out of Scope，已记入 [TODO.md](../TODO.md)）：**
- 新配置项：`compressionLevel`、`filter`、保留 `mtime`。
- 升级 `peerDependencies` 至 `vite >= 4` / `rollup >= 3` 及对象形式 `closeBundle`（`sequential: true`）。

### 2.2 已确认的关键决策

| 决策项 | 确认结论 |
| :--- | :--- |
| 打包失败时的行为 | 通过 `logger.error` 输出清晰错误详情后，**重新抛出错误中断构建**（让 CI 返回非 0 退出码）。 |
| Phase 2 新特性（`compressionLevel`、`filter` 等） | **暂缓**，记入 [TODO.md](../TODO.md) 后续版本待办。 |
| `closeBundle` 形式与 Vite 2/3 兼容 | **保持函数形式 `closeBundle`** 以兼容 `vite >= 2.0.0`；将 `sequential: true` 与升级 `peerDependencies` 记入 v7 TODO。 |
| `lib/` 构建产物管理策略 | **继续保留在 git 追踪中**，并增加 `prepublishOnly` 防呆脚本。 |

### 2.3 详细改动计划

#### 1. `src/utils/index.ts`
- **类型与签名**：
  - 导出 `export interface ViteZipConfig`，字段 `folderPath?: string`、`outPath?: string`、`zipName?: string`、`enabled?: boolean`、`deleteFolder?: boolean`、`withoutMainFolder?: boolean`。
  - 函数签名改为 `export const viteZip = (customConfig: ViteZipConfig = {}): Plugin`。
- **配置解析时机**：
  - 在插件实例闭包内保存 `logger`（默认兜底 `console`）与 `resolvedConfig`（`root`、`build.outDir`、`build.write`）。
  - 显式传入空字符串 `folderPath: ''` 或 `outPath: ''` 时直接抛出明确参数错误；未传入时在 `closeBundle` 运行阶段基于 `resolvedConfig`（或兜底 `process.cwd()`）动态解析默认路径：
    - 默认 `folderPath`：`path.resolve(root, outDir)`（兜底 `path.resolve(process.cwd(), 'dist')`）。
    - 默认 `outPath`：`path.resolve(root)`（兜底 `path.resolve(process.cwd())`）。
    - 若用户传入相对路径，统一基于 `root`（或 `process.cwd()`）进行 `path.resolve`。
    - 默认 `zipName`：`${path.basename(folderPath)}.zip`。
- **打包前校验与防护**：
  - `closeBundle(error?: Error)`：若 `error` 存在、或 `!enabled`、或 `write === false`，直接返回。
  - 校验 `folderPath` 存在且 `stat.isDirectory()` 为真，否则抛出清晰错误。
  - 计算 `zipFilePath = path.resolve(outPath, zipName)`，检查 `zipFilePath` 是否位于 `folderPath` 内：
    - 若开启 `deleteFolder: true` 且 `zipFilePath` 位于 `folderPath` 内部（或 `outPath === folderPath`），直接抛错阻止误删刚生成的 zip。
    - 遍历目录时始终跳过 `zipFilePath` 自身及本插件创建的临时文件。
- **遍历与写入实现**：
  - 遍历使用 `fs.promises.readdir` + `fs.promises.lstat`：
    - 忽略符号链接（或避免悬空/循环符号链接崩溃，记录 `logger.warn`）。
    - 目录递归处理；若为空目录，调用 `zip.folder(entryPrefix)` 保留空目录。
    - 文件使用 `fs.promises.readFile` 读入并写入 `zip.file(zipEntryPath, content)`，条目路径统一使用 `/` 分隔符。
  - 自动创建目标目录：`await fs.promises.mkdir(path.dirname(zipFilePath), { recursive: true })`。
  - 写出采用 `zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 9 } })` 经 `stream/promises` 的 `pipeline` 写入同目录临时文件，完成后 `fs.promises.rename` 覆盖 `zipFilePath`；失败时清理残留临时文件。
  - 写入成功后再执行 `deleteFolder`：`await fs.promises.rm(folderPath, { recursive: true, force: true })`。
- **日志与错误抛出**：
  - 修正拼写：`✨ [vite-plugin-zip-file] - zip folder successfully: ${zipName}` / `❌ [vite-plugin-zip-file] - zip folder failed.`。
  - 错误格式化辅助函数：优先输出 `error instanceof Error ? (error.stack ?? error.message) : String(error)`，打印日志后 `throw error`。

#### 2. `plugin.config.ts`、`tsconfig.json`、`package.json`
- `plugin.config.ts`：
  - 将内置模块 external 改为匹配 `/^node:/` 及常见内置模块名 + `Object.keys(pkg.dependencies)`。
  - 增加 `build.minify: false`，保持库产物可读、堆栈清晰。
- `tsconfig.json`：
  - 将 `"include": ["src/**/*"]` 修正为 `"include": ["src/utils/**/*"]`，消除与 `rootDir: "src/utils"` 的冲突隐患。
- `package.json`：
  - 移除未使用的 `@rollup/plugin-node-resolve`。
  - 新增 `"typecheck": "tsc --noEmit"`（或验证生成声明）与 `"prepublishOnly": "npm test"`。
- `vite.config.ts`：
  - 保持作为本地演示配置可用，简化 `enabled: env.NODE_ENV === 'production'`。

#### 3. 测试与 CI
- 保留并扩展 `test/` 目录：
  - `test/zip-path.test.mjs`：保留现有跨平台路径测试并补充空目录、符号链接测试。
  - 新增 `test/plugin.test.mjs`：覆盖核心行为、错误处理、自包含防护、多实例隔离、CJS/ESM 导入、类型声明文件检查以及真实 `vite.build()` 集成测试。
- 新增 `.github/workflows/ci.yml`：
  - 触发条件：`push`（`master`）与 `pull_request`。
  - 矩阵：`ubuntu-latest`、`windows-latest` × Node `20`、`22`。
  - 步骤：安装依赖 → `npm test`（含 `build-plugin` 与 `node --test`）→ 检查 `npm pack --dry-run`。

#### 4. 文档更新
- 更新根目录 `README.md`：
  - 修正 `Rquired` → `Required`。
  - 将 `folderPath`、`outPath` 必填列改为 `false` / `否`，默认值准确说明为 Vite `build.outDir`（默认 `dist`）与项目根目录 `root`（默认当前工作目录），`zipName` 默认值说明为 `<folderName>.zip`（如 `dist.zip`）。
  - 补充零配置用法示例（`viteZip()`）及错误处理行为说明。
- （可选，征得同意后）通过 `gh repo edit` 将 GitHub 仓库 description 从 `Gzip files at build time.` 更新为 `Zip files at build time.`。

### 2.4 验收标准

1. `npm run build-plugin` 顺利产出 `lib/index.mjs`、`lib/index.cjs`、`lib/index.d.ts`，且 `lib/index.d.ts` 正确导出 `ViteZipConfig` 与 `viteZip`。
2. `npm test` 全部通过（涵盖单元、集成、CJS/ESM、类型声明校验），无未捕获异常或残留临时文件。
3. `npm pack --dry-run` 仅包含 `lib/*`、`LICENSE`、`package.json`、`README.md`，不包含 `docs/` 或 `test/`。
4. 在 `closeBundle(new Error('build failed'))` 场景下不生成 zip、不删除源目录；在打包异常场景下能看到完整报错并使构建失败退出。

---

## 三、执行阶段（Execution）

- **执行分支**：`refactor/core-optimization`
- **基线提交**：`c85e4e0`（`6.0.1`）

| 步骤 | 内容 | 状态 | 备注 |
| :--- | :--- | :--- | :--- |
| 1 | 切出功能分支、安装依赖并验证基线测试 | 已完成 | 基线 `npm test` 2/2 通过 |
| 2 | 重构 `src/utils/index.ts` 核心逻辑与类型 | 已完成 | 导出 `ViteZipConfig`、零配置对齐、抛错中断、原子流式写出、防误删与符号链接保护 |
| 3 | 清理 `plugin.config.ts`、`tsconfig.json`、`package.json`、`vite.config.ts` 并重编 `lib/` | 已完成 | 额外在测试阶段发现并修复 `package.json` `exports` 缺少 CJS `.d.cts` 导致 `Node16` CJS 消费端报 `TS1479` 的缺陷 |
| 4 | 补全单元测试、双环境测试与低版本兼容测试 | 已完成 | 扩展 `test/zip-path.test.mjs`，新增 `test/plugin.test.mjs`、`test/environments.test.mjs`、`test/compat.test.mjs` 共 28 项测试 |
| 5 | 新增 `.github/workflows/ci.yml` | 已完成 | 覆盖 Ubuntu + Windows × Node 20/22 与 Vite 2/3/4/5 真实打包兼容任务 |
| 6 | 更新根目录 `README.md`、执行跨版本实测并同步 `docs/` | 已完成 | 真实验证 Vite 2/3/4/5/8 全通过，清理无用 `package-lock.json` |

---

## 四、测试与审查阶段（Test & Review）

### 4.1 测试环境信息

- **操作系统**：Linux (`Ubuntu 24.04`)
- **Node.js / npm**：`v22.23.5` / `12.2.2`
- **主仓构建环境**：`vite@8.4.6`（Rolldown）、`typescript@5.8.2`、`jszip@3.10.1`

### 4.2 自动化测试结果汇总（`npm test`）

- **总用例数**：28 项（4 个测试文件）
- **通过 / 失败 / 跳过**：**28 通过 / 0 失败 / 0 跳过**

| 测试文件 | 覆盖范围 | 用例数 | 结果 |
| :--- | :--- | :---: | :---: |
| `test/zip-path.test.mjs` | 正斜杠路径（带/去主目录、空格、中文）、内容一致性、空子目录与空源目录保留、悬空/循环符号链接安全跳过 | 5 | PASS |
| `test/plugin.test.mjs` | 空字符串参数校验、零配置对齐 Vite `root`/`build.outDir`、相对路径解析、嵌套输出目录自动创建、`enabled: false`、`build.write: false`、`closeBundle(error)` 跳过、`deleteFolder` 及自包含/兄弟目录防护、异常日志与抛错中断、写失败清理临时文件、多实例 `logger` 隔离、`console` 兜底 | 15 | PASS |
| `test/environments.test.mjs` | **双模块环境**（ESM `lib/index.mjs` + CJS `lib/index.cjs` 及独立 `.cjs` 子进程）、**双 Vite 环境**（Dev Server 不激活 vs Production Build 正常打包）、Vite 构建失败抛错中断、**三模式 TypeScript 消费端类型检查**（`Bundler` / `Node16` ESM `.mts` / `Node16` CJS `.cts`） | 5 | PASS |
| `test/compat.test.mjs` | Vite 2+ / Rollup 2.78+ 钩子函数契约检查、极简旧版 `ResolvedConfig` 兼容、旧版显式配置向后兼容 | 3 | PASS |

### 4.3 真实低版本 Vite 跨引擎兼容性实测（基于 `npm pack` 真实产物）

使用 `npm pack` 打出真实发布包 `vite-plugin-zip-file-6.0.1.tgz`，在完全隔离的临时工程中分别安装以下 5 个大版本的 Vite（覆盖 Rollup 2 / 3 / 4 与 Rolldown 四代引擎），验证 **ESM 构建**、**CJS 构建**、**Dev Server 跳过**、**失败抛错终止** 与 **TypeScript `strict: true` 类型检查**：

| Vite 版本 | 实际打包引擎 | ESM 构建 + 零配置 | CJS 运行时构建 | Dev 不激活 / 失败抛错 | TypeScript 检查 | 结论 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `vite@2.9.18` | `rollup@2.77.3` | PASS | PASS | PASS | PASS | 通过 |
| `vite@3.2.11` | `rollup@2.80.0` | PASS | PASS | PASS | PASS | 通过 |
| `vite@4.5.14` | `rollup@3.30.0` | PASS | PASS | PASS | PASS | 通过 |
| `vite@5.4.21` | `rollup@4.71.1` | PASS | PASS | PASS | PASS | 通过 |
| `vite@8.4.6` | Rolldown（主仓） | PASS | PASS | PASS | PASS | 通过 |

### 4.4 产物与发布包检查

- `npm run typecheck`（`tsc --noEmit`）：通过（0 error）。
- `NODE_ENV=production npm run build`（本仓演示项目构建）：通过（0 warning，成功产出 `dist.zip`）。
- `npm pack --dry-run`：仅包含 **7 个文件**（总打包体积 `6.3 kB`，解压 `21.9 kB`）：
  - `LICENSE`、`README.md`、`package.json`、`lib/index.mjs`、`lib/index.cjs`、`lib/index.d.ts`、`lib/index.d.cts`
  - 已确认 `docs/`、`test/`、`.github/` 均未被打入发布包。

### 4.5 测试矩阵与 Code Review 检查清单

- [x] **路径兼容性**：默认带主目录 / `withoutMainFolder: true` / 含空格与中文路径，均使用 `/` 且无盘符或前导斜杠
- [x] **零配置与默认推导**：`viteZip()` 无参调用自动对齐 `config.root` 与自定义 `build.outDir`
- [x] **选项行为**：`enabled: false` 跳过；自定义 `zipName`（含子目录）；`outPath` 不存在自动创建；`deleteFolder: true` 删除源目录
- [x] **安全与边界防护**：目标 zip 位于 `folderPath` 内时不自包含；开启 `deleteFolder: true` 且目标 zip 在源目录内时抛错阻止误删；兄弟目录前缀不误判；空子目录保留；悬空/循环符号链接不崩溃
- [x] **错误处理**：`closeBundle(error)` 构建失败时跳过打包；源目录不存在时打印清晰日志并抛错中断；写入中途失败不残留临时文件
- [x] **多实例与并发**：同一配置挂载多个 `viteZip` 实例时 `logger` 与配置互不干扰
- [x] **双环境与低版本验证**：ESM / CJS 双模块环境、Dev / Prod 双 Vite 环境、Vite 2/3/4/5/8 真实跨版本构建与三模式 `tsc` 类型检查全通过
- [x] **Code Review**：向后兼容旧版配置；无新增运行时依赖且保持 `jszip` 懒加载；无 `any` 或吞错逻辑；文档与 `docs/TODO.md` 已同步更新
