# TODO

> 纯勾选清单，详细背景、方案与验收标准见 [docs/tasks/](./tasks/)。

## 当前迭代（Task 01：核心修复、重构与工程化）

### 核心代码修复与重构（`src/utils/index.ts`）
- [x] `closeBundle(error)` 检测到构建错误或 `build.write === false` 时跳过打包
- [x] 打包失败时输出完整错误详情并重新抛出错误以中断构建
- [x] 将 `logger` 从模块级全局变量改为插件实例级变量，并提供 `console` 兜底
- [x] 导出 `ViteZipConfig` 类型，支持 `viteZip()` 无参调用且 `folderPath` / `outPath` 可选
- [x] 未传 `folderPath` / `outPath` 时优先读取 Vite `configResolved` 的 `root` 与 `build.outDir`
- [x] 返回值类型明确为 `Plugin`
- [x] 校验源目录存在且为目录；自动递归创建目标 zip 所在目录
- [x] 扫描时排除目标 zip 自身；当 `deleteFolder: true` 且目标 zip 位于源目录内时拦截报错防误删
- [x] 保留空子目录条目；使用 `lstat` 处理符号链接防止悬空或循环链接崩溃
- [x] 改用异步文件读取 + `generateNodeStream` 写入临时文件并原子重命名
- [x] 使用 `fs.promises.rm(..., { recursive: true, force: true })` 替代手写 `removeFolder`
- [x] 清理 `new Promise` 嵌套反模式、重复 `removeZip` 与冗余路径拼接，改用 `path.basename` 推导默认 `zipName`
- [x] 修复日志拼写错误（`zip floder` → `zip folder`）

### 构建、配置与文档
- [x] 清理 [plugin.config.ts](../plugin.config.ts) 的内置模块 external 规则（统一 `node:` 前缀与 `/^node:/`），关闭库构建 `minify` 以保留可读堆栈
- [x] 修正 [tsconfig.json](../tsconfig.json) 的 `include` 范围（对齐 `rootDir: "src/utils"`）
- [x] 移除 [package.json](../package.json) 中未使用的 `@rollup/plugin-node-resolve`，补充 `prepublishOnly` 脚本，并完善 `exports` 双格式类型导出（`index.d.ts` + `index.d.cts`）
- [x] 重新构建并更新 git 追踪的 `lib/` 产物（`index.mjs`、`index.cjs`、`index.d.ts`、`index.d.cts`）
- [x] 更新根目录 [README.md](../README.md)（修正 `Rquired` 拼写、必填项与默认值说明，同步中英文文档）
- [x] 更新 GitHub 仓库简介（`Gzip files at build time.` → `Zip files at build time.`）

### 测试与 CI
- [x] 补全单元测试（零配置、`enabled`、自定义 `zipName`、自动创建 `outPath`、`deleteFolder` 及自包含防护、空目录、符号链接、构建错误跳过、打包失败抛错、多实例 `logger` 隔离）
- [x] 增加真实 `vite.build()` 集成测试、ESM/CJS 与 Dev/Prod 双环境测试、低版本 Vite（2/3/4/5）兼容测试及多模式 TypeScript 类型产物检查
- [x] 新增 GitHub Actions CI（Ubuntu + Windows × Node 20/22 矩阵 + Vite 2/3/4/5 兼容校验）

---

## 暂缓 / 后续版本 TODO

### Minor 增强（v6.x 后续）
- [ ] 新增 `compressionLevel?: number` 配置项（`0`–`9`，默认 `9` 保持兼容，允许大项目调低级别提速）
- [ ] 新增 `filter?: (filePath: string, relativePath: string) => boolean` 配置项（排除 `.map`、`.DS_Store` 等文件）
- [ ] 将源文件修改时间（`mtime`）写入 ZIP 条目元数据
- [ ] 评估大目录场景下异步读取的并发上限控制（防止极端文件数下的内存/句柄抖动）

### Major 迭代（v7.0+，涉及破坏性变更）
- [ ] 收窄 `peerDependencies` 至 `vite >= 4.0.0` / `rollup >= 3.0.0`
- [ ] 将 `closeBundle` 升级为对象形式 `{ order: 'post', sequential: true, handler }`，解决与 `vite-plugin-compression` 等插件的并行竞态问题（Issue #6）
- [ ] 评估是否支持 Vite Environment API 多环境构建场景
