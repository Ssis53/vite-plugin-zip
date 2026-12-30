# 项目文档总纲领（Docs）

本目录用于管理 `vite-plugin-zip-file` 的迭代文档，将**任务全流程记录**与**轻量待办勾选清单**分离，保证规划可追溯、执行可验收、待办清爽可读。

## 目录结构

```text
docs/
├── README.md                      # 本文件：文档总纲领、目录索引与协作规范
├── TODO.md                        # 纯 TODO 勾选清单（仅保留可勾选项，用于日常追踪）
└── tasks/                         # 具体任务文档（按任务编号归档）
    └── 01-core-optimization.md    # 任务 01：核心缺陷修复、重构与工程化完善
```

## 文档分工规范

1. **总纲领（[README.md](./README.md)）**
   - 维护本目录的组织结构、文档约定和任务索引表。
   - 新增或归档任务时，同步更新下方的「任务索引」状态。

2. **任务文档（`docs/tasks/*.md`）**
   - 每个中大型专项改造/功能迭代对应一份独立任务文档（`docs/tasks/<NN>-<slug>.md`），统一包含四个阶段：
     1. **研究阶段（Research）**：代码审计、历史 Issue/PR 调研、技术方案权衡与风险评估。
     2. **规划阶段（Plan）**：范围界定（做与不做）、关键决策、按文件拆解的改动计划与验收标准。
     3. **执行阶段（Execution）**：落地步骤、分支/提交记录与实际变更追踪。
     4. **测试与审查阶段（Test & Review）**：测试用例矩阵、跨平台/类型验证记录与 Code Review 检查项。
   - **小型 Bug 修复**：无需逐个新建独立任务文档，统一按时间倒序追加记录到 `docs/tasks/small-fixes.md`（首次使用时创建），并在 PR 描述中留痕根因与验证结果。

3. **待办清单（[TODO.md](./TODO.md)）**
   - 仅保留 Markdown 复选框列表（`- [ ]` / `- [x]`），不堆砌背景分析。
   - 按「当前迭代待办」与「后续版本 / 暂缓待办」分组，方便快速勾选与排期。

## 任务索引

| 编号 | 任务名称 | 文档 | 当前阶段 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| 01 | 核心缺陷修复、重构与工程化完善 | [01-core-optimization.md](./tasks/01-core-optimization.md) | 已合并发布 | 已完成（PR #11，v6.1.0） |

## 发版流程（GitHub Actions + npm Trusted Publishing）

1. 日常修复/功能默认先合入 `master`（不强制每次都升版本号，支持多个修复攒批统一发版）；若本次确定发版，从 `master` 切出发布分支（如 `release/vX.Y.Z`），更新根目录 [package.json](../package.json) 的 `version`（以及必要的文档变更），确保 `npm run typecheck`、`npm test`、`git diff --exit-code lib/` 和 `npm pack --dry-run` 全部通过。
2. 纯升版 PR（无代码/功能改动）提至 `master`，待 CI 全绿后 Squash Merge。
3. 基于 `master` 创建对应 Tag 的 GitHub Release（如 `vX.Y.Z`，须与 `package.json` 版本号严格一致）：
   ```bash
   gh release create vX.Y.Z --target master --title "vX.Y.Z" --generate-notes
   ```
   （若需人工把关后再上线，可加 `--draft` 先建草稿，在 GitHub 网页确认后点击 **Publish release**。）
4. Release 发布后将自动触发 [.github/workflows/release.yml](../.github/workflows/release.yml)，校验版本号、跑完构建与测试，并通过 npm Trusted Publishing（OIDC）自动发布到 npm（自动附带 provenance 溯源证明）。

## 常用约定

- `docs/` 与 `.agents/` 仅保存在代码仓库中，不会被打包发布到 npm（受 `package.json` 的 `files` 白名单控制）。
- 重要行为变更或破坏性变更需在对应任务文档的「规划阶段」明确决策依据，并同步更新仓库根目录的 [README.md](../README.md)。
