# 目标

把上游 `upstream/dev` 自上次同步之后的全部新提交同步到本 fork 的 `tune/dev`，解决合并冲突时保留本 fork 的群发任务、多账号错峰、日志增强、暂停收尾与流程超时预算等自有能力；对两边同类实现先对比分析并交由用户选择取舍。

# 背景与已确认事实

- 上游源：`upstream` = `https://github.com/Silentely/TG-SignPulse.git`，开发分支 `dev`，当前 HEAD `0b09ba3c`。
- 本 fork：`origin` = `https://github.com/tunecc/TG-SignPulse.git`，目标分支 `tune/dev`，当前 HEAD `90ce8b08`（上次同步合并 `10036e27`）。
- 上次同步（change `adopt-upstream-dev-round2`）的合并基线与本次相同，为 `4e06df9d`。
- 上游自 `4e06df9d` 新增 17 个提交（14 个非合并提交 + 3 个合并提交），`git diff --shortstat 4e06df9d..upstream/dev` 为 129 个文件、+10769/-794。
- `git merge-tree --write-tree HEAD upstream/dev` 预检：3 个冲突文件（`CHANGELOG.md`、`CLAUDE.md`、`tests/test_batch8_api_contract.py`，各 1 处冲突）；8 个双方同改文件自动合并（`backend/scheduler/__init__.py`、`backend/services/sign_tasks.py`、`TaskActionStepCard.vue`、`TaskFormTargetSection.vue`、`TaskListToolbar.vue`、`en-US.json`、`zh-CN.json`、`tests/test_batch8_api_contract.py` 另见冲突）。
- 本 fork 独有、上游新提交未涉及的实现：群发任务（独立创建/编辑页、批次编辑、任务改名、克隆保留批次、转为群发、多账号 × 多目标）、多账号错峰与发送时间预估、日志账号执行总览与复制修复、时长输入单位/区间、暂停收尾限时 15 秒、流程动作延迟超时预算；上游新提交未改动 `backend/services/sign_task_runner.py`、`tg_signer/core/flow_engine.py`、`tg_signer/core/flow_models.py`。
- 上游新提交带入了 6 类能力：客户端关闭/僵尸连接与连接状态修复（`d8edaa2a`、`f24ffe10`、`83aa666b`、`f50587a6`、`52893c71`、`51c7b767`、`3ff00367`）；AI 多协议、SSRF/Base-URL 防护、分离式验证码、诗词填空动作与匹配/代理修复（`e66bf354`）；账号会话备份重置与文件夹未缓存对话解析（`aef55e63`）；健康体检、脱敏 AI 排障、降级 readyz、流式日志导出、Argon2id 迁移、模板分享与调度故障隔离（`6f3b3b54`）；Apprise 通知与群保号插件（`df7345bb`）；AI 默认模型修复、页面精简统一与 CI 镜像发布（`43dbe509`、`e11dd62c`、`c49cbfa6`、`0b09ba3c`）。
- 上游在 `backend/services/sign_task_runner.py` 仍直接 `await app.stop()` 无超时保护；本 fork 的收尾限时逻辑仍为必需。
- 上游 `login_qr.py` 的 `ExportLoginToken` 已使用解析后的 `api_id_value/api_hash_value`，与本 fork `d1363cc3` 修复一致并附带会话备份重置，自动合并。

# 对比结论

## 本 fork 独有、上游没有（全部保留）

| 领域 | 本 fork 实现 | 上游新提交现状 | 结论 |
| --- | --- | --- | --- |
| 群发任务 | 独立创建/编辑页、批次编辑、改名、克隆保留批次、转为群发、多账号 × 多目标 | 无 | 保留 |
| 多账号错峰 | `account_stagger` + 发送时间预估 | 无 | 保留 |
| 日志增强 | 账号执行总览、复制修复、失败原因修正 | 系统日志页流式导出（不同页面/能力） | 双方共存 |
| 延迟输入 | `DurationIntervalInput` 单位/区间 | 无 | 保留 |
| 暂停收尾 | 收尾 15 秒上限与超时客户端缓存失效 | 底层 `_safe_close_client` 清理增强（层面不同） | 按 Q1 双方都保留 |
| 流程超时预算 | 动作前置延迟计入外层超时 | `sign_task_runner.py`/`flow_engine.py` 未改动 | 保留 |

## 两边都涉及的同类实现（取舍）

| 领域 | 本 fork | 上游 | 结论 |
| --- | --- | --- | --- |
| 连接关闭/暂停收尾 | `sign_task_runner.py` 收尾每步限时 7.5 秒、超时记录日志并失效客户端缓存 | `client.py` `_safe_close_client` 彻底清理 session/后台任务、修正 `is_connected` 复位（runner 路径仍调用裸 `app.stop()`） | 按 Q1 双方都保留 |
| 二维码首次导出 token | `d1363cc3` 改用解析后的 `api_id_value/api_hash_value` | `aef55e63` 同样使用解析值并附带会话备份/自动恢复 | 采用上游（同一修复的超集） |
| 目标任务选择 | 选中反馈、群发/普通任务复用 | `aef55e63` 文件夹未缓存对话补全解析 | 自动合并，双方功能都保留 |
| 动作编辑器 | 时长区间输入、JOIN_CHAT、调试 | `e66bf354` 诗词填空动作与分离式验证码等待 | 自动合并，双方功能都保留 |
| 调度器 | 多账号错峰 | `6f3b3b54` 单任务注册失败故障隔离 | 自动合并，双方功能都保留 |
| 任务服务 | 日志账号总览相关接口 | `6f3b3b54` 损坏任务扫描失败列表 | 自动合并，双方功能都保留 |

# Open questions

（无未决问题。Q1 已确认：连接关闭/暂停收尾双方都保留，见「关键决定」。）

- Q1（已确认）：连接关闭/暂停收尾两边各有修复，如何取舍？
  - 本 fork（`bb6ee5b7`）：任务收尾阶段解除网关借用与 `app.stop()` 各限时 7.5 秒，超时记录日志并让客户端缓存失效，界面显示「正在取消并清理」。
  - 上游（`d8edaa2a` 等 7 个提交）：`_safe_close_client` 有界关闭并强制清理残留 session/后台任务，修正 `is_connected` 复位；但任务 runner 仍直接调用无超时的 `app.stop()`。
  - 结论：采用 A（双方都保留）。上游负责所有关闭路径（`__aexit__`、连接失败回滚、改名、会话重置、网关关闭）的彻底清理与状态正确，本 fork 负责任务收尾必须有时间上限；上游关闭失败时会保留 `is_connected=True`，runner 的 `app.stop()` 仍需要 fork 的限时保护，两者互不替代。

# 关键决定

- 采用 `git merge upstream/dev` 同步，不做 rebase，不重写历史。
- 全量同步 `upstream/dev` 的 17 个新提交。
- 3 个冲突文件逐个手工解决：`CHANGELOG.md` 保留本 fork 2026-12-22 条目并纳入上游 2026-12-24 条目；`CLAUDE.md` 合并双方说明；`tests/test_batch8_api_contract.py` 按合并后 OpenAPI 更新基线摘要。
- 版本号保持 `2.11.0`（上游未升级版本）。
- 依赖随合并更新：新增 `argon2-cffi`、可选 `notify`（Apprise），同步 `uv.lock`；Dockerfile/CI 采用上游更新，不触碰 fork 专用 `fork-docker.yml`、`docker-compose.fork.yml`。
- Q1：连接关闭/暂停收尾双方都保留——上游 `client.py` 的 `_safe_close_client` 加固与 `is_connected` 修复全部纳入，同时保留本 fork `sign_task_runner.py` 的收尾 15 秒限时、超时日志与客户端缓存失效。

# 范围

## 目录结构

### 修改

- 冲突文件：`CHANGELOG.md`、`CLAUDE.md`、`tests/test_batch8_api_contract.py`。
- 自动合并但需回归确认的双方共同文件：`backend/scheduler/__init__.py`、`backend/services/sign_tasks.py`、`frontend/src/components/tasks/TaskActionStepCard.vue`、`frontend/src/components/tasks/TaskFormTargetSection.vue`、`frontend/src/components/tasks/TaskListToolbar.vue`、`frontend/src/locales/en-US.json`、`frontend/src/locales/zh-CN.json`、`backend/services/telegram/login_qr.py`。
- 上游新增与改动的其余文件（129 文件范围内）随合并整体纳入：AI 协议、账号会话恢复、运维体检与诊断、Apprise 通知、社区插件、调度故障隔离、客户端清理、样式与 CI。

### 明确不建

- 不新增上游之外的功能，不调整群发、错峰、日志增强的数据模型。
- 不改 fork 专用 Docker 流程（`fork-docker.yml`、`docker-compose.fork.yml`）。

# 非目标

- 不重做 UI 设计，只合并双方现有改动。
- 不升级 `upstream/dev` 之外的依赖。
- 不处理主工作区未提交/未跟踪文件（`docs/comet/changes/fix-task-execution-stuck` 等）。

# 验收示例

- A1 合并 `upstream/dev` 后，`git merge-base --is-ancestor upstream/dev HEAD` 为真；源码中无冲突标记残留；3 个冲突文件全部解决。
- A2 本 fork 能力不回归：群发创建/编辑/批次编辑/改名/克隆保留批次/转为群发、账号错峰与发送时间预估、日志账号总览与复制、暂停收尾 15 秒上限、流程动作延迟超时预算、二维码首次导出凭据修复的对应测试全部通过。
- A3 上游能力可用：AI 多协议与 SSRF/Base-URL 防护、分离式验证码等待、诗词填空动作；账号会话备份重置与文件夹未缓存对话解析；健康体检/脱敏 AI 排障/降级 readyz/流式日志导出/Argon2id 迁移/模板分享；Apprise 通知与群保活插件；客户端关闭清理与连接状态复位。
- A4 依赖与迁移：`pyproject.toml` 与 `uv.lock` 一致，`argon2` 可导入；旧 SQLite 数据启动后 schema 版本与 migrator 正常。
- A5 后端检查：全量 `pytest` 通过；修改文件的 `ruff format --check`、`ruff check` 通过。
- A6 前端检查：全量 `pnpm test`（vitest）通过；`pnpm run typecheck`、`pnpm run lint` 通过。
- A7 API 契约：`tests/test_batch8_api_contract.py` 基线摘要按合并后的 OpenAPI 更新，测试通过。
- A8 文档与版本：`tg_signer.__version__` 保持 `2.11.0`；`CHANGELOG.md` 同时包含上游 2026-12-24 条目与本 fork 2026-12-22 条目；`CLAUDE.md` 合并双方说明。
- A9 重叠文件同时保留双方功能：`TaskActionStepCard`、`TaskFormTargetSection`、`TaskListToolbar` 同时可见上游新能力（诗词填空、分离式验证码、文件夹对话补全、精简样式）与本地功能（时长区间输入、群发入口、选中反馈）；`scheduler/__init__.py`、`sign_tasks.py` 同时保留错峰/账号总览与上游故障隔离/失败扫描；连接关闭相关按 Q1 决定执行且对应测试通过。
