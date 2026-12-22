# 目标

把上游 `upstream/dev` 的最新提交全量同步到本 fork 的 `tune/dev`，解决合并冲突时保留本 fork 的群发任务、多账号错峰、日志增强等自有能力；对两边都涉及的同类实现给出取舍：上游更完整或更新的修复采用上游，本 fork 独有能力保持不动。

# 背景与已确认事实

- 上游源：`upstream` = `https://github.com/Silentely/TG-SignPulse.git`，开发分支 `dev`，当前 HEAD `4e06df9d`。
- 本 fork：`origin` = `https://github.com/tunecc/TG-SignPulse.git`，目标分支 `tune/dev`，当前 HEAD `bb6ee5b7`。
- 上次同步（change `adopt-upstream-dev-improvements`，合并提交 `f97726df`）的共同祖先为 `f6119098`；本次合并基线与上次相同。
- 上游自基线新增 47 个非合并提交：`git diff --shortstat f6119098..upstream/dev` 为 306 个文件、+32631/-2730；本 fork 同期 13 个非合并提交。
- `git merge-tree --write-tree HEAD upstream/dev` 预检：13 个文件、23 个冲突块；另有 28 个双方都改的文件可自动合并。
- 上游没有本 fork 的群发任务、账号错峰、任务改名、自定义延迟单位、日志账号总览等实现（`git grep` 检索为空）；本 fork 也没有上游新增的 Passkey、JOIN_CHAT、单步调试、直输目标、多账号退群/屏蔽等能力。
- 上游在 `tg_signer/version.py` 把版本升到 2.11.0（提交 `7bb9d538`），其后还有 11 个未发布提交（Passkey、TOTP 加密、恢复码、安全响应头等）。

# 对比结论

## 本 fork 独有、上游没有（全部保留）

| 领域 | 本 fork 实现 | 上游现状 | 结论 |
| --- | --- | --- | --- |
| 群发任务 | 独立创建/编辑页、批次编辑、任务改名、克隆保留批次、转为群发、多账号 × 多目标 | 无 | 保留 |
| 多账号错峰 | `account_stagger` + 发送时间预估 | 无 | 保留 |
| 日志增强 | 账号执行总览、复制修复、失败原因修正 | 抽屉布局、底部操作、账号徽章（功能不同） | 双方合并 |
| 延迟输入 | `DurationIntervalInput` 单位/区间 | 普通输入框 | 保留本地 |
| 暂停收尾 | 收尾 15 秒上限与超时客户端不复用 | 终态更新/断点续跑相关修复（机制不同） | 双方合并并回归 |
| 流程超时预算 | 动作前置延迟计入外层超时 | JOIN_CHAT/调试/水位线大改 | 双方合并并回归 |

## 两边都涉及的同类实现（取舍）

| 领域 | 本 fork | 上游 | 结论 |
| --- | --- | --- | --- |
| 二维码首次导出 token | `d1363cc3` 把 `api_id/api_hash` 改为解析后的凭据 | `4e06df9d` 同样修复，并伴随账号锁/清理重构 | 采用上游（本地修复的超集） |
| 签到终态回复匹配 | 上次同步采纳的规则 | `b2d1bec0` 收紧中英文匹配并重构 `signer_matchers.py` | 采用上游最新实现 |
| 任务卡片 | 群发徽章、转为群发、多账号日志入口 | 账号行（已采纳）、多账号运行菜单 | 双方合并 |
| 任务表单 | 群发/错峰/自定义间隔 | JOIN_CHAT、直输目标、调试、分节导航 | 双方合并 |
| 日志弹窗 | 复制、账号总览 | 抽屉布局、底部操作、账号徽章 | 双方合并 |

## 上游新增能力（随合并整体纳入）

- 安全：Passkey 登录（默认关闭）、TOTP 密钥加密与恢复码、敏感设置加密、安全响应头/请求体上限、PWA 清理。
- 任务：JOIN_CHAT 加群动作与护栏、从机器人回复提取加群目标、直输目标解析、单步调试与流程保存、任务模板增强、多排程模式、日志签到日历、外部通知渠道。
- 运行：持久执行队列/检查点/统一网关、漏跑补跑、关键词监听冷却/静默/补触发、运行诊断、备份分块。
- 其他：命令面板、弹窗与全局交互重构、多账号退群/屏蔽、大量回复漏收与终态修复、CI/e2e 更新。

# 关键决定

- 采用 `git merge upstream/dev` 同步，不做 rebase，不重写历史。
- 全量同步 `upstream/dev`，包含 v2.11.0 之后未发布的 Passkey、JOIN_CHAT、调试等提交（Q1 已确认）。
- 冲突按“双方功能都保留”解决；同类修复取上游实现。
- 版本号随上游为 2.11.0；`CHANGELOG.md`/`CLAUDE.md` 采用上游更新内容，并在 CHANGELOG 额外补写本 fork 的群发、错峰、日志等功能条目（Q2 已确认）。
- 合并后更新 `tests/test_batch8_api_contract.py` 的 OpenAPI 基线摘要。

# 范围

## 目录结构

### 修改

- 全部 13 个冲突文件逐个手工解决并保留双方功能：
  - `backend/services/telegram/login_qr.py`（上游锁/清理重构，含同一 token 修复）
  - `frontend/src/components/Modal.vue`（上游焦点管理重构 + 本地剪贴板降级节点放行）
  - `frontend/src/components/accounts/AccountImpactModal.vue`、`EditAccountModal.vue`（上游弹窗工作流 + 本地改名/影响提示）
  - `frontend/src/components/tasks/EditTaskModal.vue`（上游分节导航/调试 + 本地改名后更新）
  - `frontend/src/components/tasks/TaskActionStepCard.vue`（上游 JOIN_CHAT/调试 + 本地延迟单位输入）
  - `frontend/src/components/tasks/TaskForm.vue`（上游 JOIN_CHAT/直输目标/调试 + 本地错峰/群发计数）
  - `frontend/src/components/tasks/TaskFormActionsSection.vue`（上游 JOIN_CHAT + 本地自适应开关/延迟必填）
  - `frontend/src/components/tasks/TaskFormTargetSection.vue`（上游直输目标 + 本地选中反馈）
  - `frontend/src/components/tasks/TaskListToolbar.vue`（上游命令面板/无障碍 + 本地群发入口）
  - `frontend/src/locales/en-US.json`、`zh-CN.json`（双方文案合并）
  - `tests/test_batch8_api_contract.py`（按合并后 schema 更新基线摘要）
- `CHANGELOG.md`、`CLAUDE.md`：合并上游更新，并在 CHANGELOG 补写本 fork 的群发、账号错峰、日志增强、暂停收尾与二维码登录修复等条目，语言符合项目变更记录规范；同步更新根 CLAUDE.md 的变更记录表与当前版本号。
- 自动合并但需回归确认的双方共同文件（共 28 个）：`TaskListCard.vue`、`TaskLogsModal.vue`、`TaskLogsHistoryPanel.vue`、`sign_tasks_v2.py`、`sign_task_crud.py`、`sign_task_runner.py`、`sign_tasks.py`、`flow_engine.py`、`flow_models.py`、`task-form-payload.ts`、`sign-tasks.ts`、`Tasks.vue` 等。
- 上游新增文件、依赖（`webauthn`、`tldextract`）、数据库迁移 v4–v6、文档与 CI 随合并整体带入。

### 明确不建

- 不新增上游之外的功能，不调整群发、错峰、日志增强的数据模型。
- 不改 fork 专用 Docker 流程（`fork-docker.yml`、`docker-compose.fork.yml`）。

# 非目标

- 不重做 UI 设计，只合并双方现有改动。
- 不升级 `upstream/dev` 之外的依赖。
- 不处理主工作区中本 change 之外的未提交改动（`.comet/config.yaml`、`AGENTS.md`、`CLAUDE.md` 的未提交部分、未跟踪归档/规格目录）。

# Open questions

（无未决问题。Q1 已确认全量同步 `upstream/dev`；Q2 已确认额外补写 fork 条目。）

# 验收示例

- A1 合并 `upstream/dev` 后，`git merge-base --is-ancestor upstream/dev HEAD` 为真；源码中无冲突标记残留；13 个冲突文件全部解决。
- A2 本 fork 能力不回归：群发创建/编辑/批次编辑/改名/克隆保留批次/转为群发、账号错峰与发送时间预估、日志账号总览与复制、暂停收尾 15 秒上限、流程动作延迟超时预算、二维码首次导出凭据修复的对应测试全部通过。
- A3 上游能力可用：通行密钥未配置时默认关闭且不可误启用；TOTP 加密迁移与恢复码；JOIN_CHAT 动作与护栏；单步调试；直输目标解析；多账号退群/屏蔽；命令面板；任务编辑器分节导航。
- A4 依赖与迁移：`pyproject.toml` 与 `uv.lock` 一致，`webauthn`/`tldextract` 可导入；旧 SQLite 数据启动后 schema 升级到 v6，既有账号/任务/历史可读。
- A5 后端检查：全量 `pytest` 通过；修改文件的 `ruff format --check`、`ruff check` 通过。
- A6 前端检查：全量 `pnpm test`（vitest）通过；`pnpm run typecheck`、`pnpm run lint` 通过。
- A7 API 契约：`tests/test_batch8_api_contract.py` 基线摘要按合并后的 OpenAPI 更新，测试通过。
- A8 版本与文档：`tg_signer.__version__` 为 2.11.0；CHANGELOG/CLAUDE.md 包含上游更新内容，并在 CHANGELOG 新增本 fork 的群发、账号错峰、日志增强、暂停收尾与二维码登录修复等条目；根 CLAUDE.md 的变更记录表与当前版本号同步更新，文案符合项目变更记录规范。
- A9 冲突文件同时保留双方功能：`TaskForm`、`TaskListCard`、`TaskLogsModal`、`EditTaskModal`、`TaskActionStepCard` 上同时可见上游新入口（JOIN_CHAT、调试、直输目标、抽屉/操作按钮）与本地功能（群发徽章、间隔单位、账号总览、复制）。
