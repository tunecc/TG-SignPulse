# 目标

同步上游 `upstream/dev`，一次性吸收值得学习的改进，同时保留本 fork 已有的群发、日志与二维码修复能力。完成后给出明确对比：哪些是上游做得更好、应当采纳；哪些是本 fork 已领先、不应被覆盖。

# 背景与已确认事实

- 上游源：`upstream` = `https://github.com/Silentely/TG-SignPulse.git`，开发分支 `dev`。
- 本 fork 目标分支：`tune/dev`。当前与上游的共同祖先是 `d6cf927e`；`tune/dev` 领先 11 个提交，上游 `dev` 领先 3 个提交：

| 上游提交 | 内容 |
| --- | --- |
| `154de760` | 修正签到成功与终止回复的识别：新增「每日成功出勤」默认成功规则；「签到功能已关闭」判为不可重试终止失败；旧默认规则加载时升级；JEV 默认值改用 ResultPolicy |
| `0504a2d6` | 任务卡片在名称下方显示适用账号；通配符显示「全部账号」；补充中英文文案与组件测试 |
| `f6119098` | 修正回复超时继承：未填写时不写死 90 秒，改为继承全局；任务表单按目标会话保留各自流程草稿并修正脏状态 |

- 使用 `git merge-tree --write-tree tune/dev upstream/dev` 预检：唯一内容冲突在 `frontend/src/components/tasks/TaskListCard.vue`；`TaskForm.vue`、`flow_engine.py` 等可自动合并。
- 上游完全没有本 fork 的群发任务体系（`git grep broadcast_batch_id|broadcastBatch|群发 upstream/dev` 无结果）。

# 对比结论

| 领域 | 上游做法 | 本 fork 现状 | 结论 |
| --- | --- | --- | --- |
| 群发任务 | 无 | 独立创建页、批次编辑、批次改名、克隆独立成批、转为群发、账号执行总览、日志复制修复 | 我们更好且更完整，保持并防止合并回归 |
| 任务卡片 | 名称下新增适用账号（多账号用 ` · `，通配符「全部账号」） | 有群发徽章、转为群发、多账号日志入口等，但没有账号行 | 互补；采纳上游账号行，保留我们的徽章与操作 |
| 回复超时 | 留空表示继承全局，flow step 只在显式设置时写超时 | UI 启用等待回复即写 90，flow step 也兜底 90，掩盖全局配置 | 上游更好；采纳上游 |
| 成功/终止回复 | 增加「每日成功出勤」成功规则；「签到功能已关闭」终止失败并保留原文 | 两处都缺失，可能误判成功或继续重试 | 上游更好；采纳上游 |
| JEV 默认门槛 | 默认 0.93、差距 0.25，引擎统一读 ResultPolicy | 默认 0.97，引擎硬编码 0.97/0.25 | 上游更好；采纳上游 |
| 多目标会话流程编辑 | 每个目标保留独立流程草稿；未编辑目标不产生草稿；脏状态准确 | 切换目标会丢失/串用流程编辑内容 | 上游更好；采纳上游 |
| 日志复制/失败原因 | 未见对应实现 | 已修复复制与失败原因误标 | 我们更好；保持 |

# 范围

采用「合并上游分支 + 解决唯一冲突」的方式同步，不做 rebase，不重写历史。

## 目录结构

### 修改

- `tg_signer/reply_settings.py`：默认成功规则加入「每日成功出勤」；旧默认成功规则升级；「签到功能已关闭」纳入每日终止失败。
- `tg_signer/semantic/models.py`：`SemanticResultPolicy.min_probability` 默认 0.93。
- `tg_signer/core/flow_engine.py`：语义结果门槛改为读取 `ResultPolicy` 默认值。
- `frontend/src/lib/task-form-utils.ts`：默认成功规则与旧规则升级；回复超时不再兜底 90；解析时忽略非正超时。
- `frontend/src/components/tasks/TaskActionReplyRules.vue`：超时输入允许留空并校验回退。
- `frontend/src/components/tasks/TaskListCard.vue`：合并上游账号行；保留本 fork 的群发徽章与操作；解决唯一冲突。
- `frontend/src/components/tasks/TaskForm.vue`：按目标会话保存流程草稿；未编辑目标不写草稿；脏状态使用流程草稿快照。
- `frontend/src/locales/en-US.json`、`frontend/src/locales/zh-CN.json`：新增账号行文案，更新超时占位文案。
- 上游相关测试：`tests/test_reply_keyword_retry.py`、`tests/test_semantic_action_defaults.py`、`frontend/src/test/task-form-actions-section.spec.ts`、`task-form-lossless.spec.ts`、`task-form-utils.spec.ts`、`task-list-card.spec.ts`。
- 必要的补充测试：验证合并后任务卡片同时显示账号行与群发徽章；本 fork 现有群发用例继续通过。

### 明确不建

- 不新增上游之外的功能，不调整群发任务的数据模型与接口。
- 不升级依赖，不改 CI 与构建配置。

# 非目标

- 不把上游未合并的其他分支或未来提交带入本 change。
- 不修改本 fork 已确认的群发行为（批次标识、批次编辑、克隆独立成批、转为群发）。
- 不重做任务卡片布局或视觉风格，只增加账号行。
- 不更新 CHANGELOG / 用户文档，除非合并后现有文档与行为直接冲突。

# 验收示例

- A1 合并 `upstream/dev` 后，change 分支包含提交 `154de760`、`0504a2d6`、`f6119098`（以 `git merge-base --is-ancestor` 判断），工作区无冲突标记；唯一冲突 `TaskListCard.vue` 已同时保留上游账号行与本 fork 群发徽章/按钮。
- A2 前后端默认成功规则都包含「每日成功出勤」；加载或编译旧默认成功规则时升级到新默认，包含之前版本的完整默认组合；用户自定义成功规则保持原样。
- A3 回复文本「签到功能已关闭，开启时间请关注…的公告栏」被判为不可重试终止失败，错误信息保留完整回复原文，失败分类为 `strong_failure`，不再重试。
- A4 回复超时留空时前端不写入 90 秒默认值，提交的 flow step 不含 `timeout_seconds`，由后端继承全局配置；显式填写的超时仍生效，低于 30 秒按 30 秒下限处理。
- A5 任务卡片在任务名下方显示适用账号：单账号显示账号名，多账号用 ` · ` 分隔，任一账号字段为 `*` 时显示「全部账号」，无可显示账号时隐藏该行；中英文文案齐全；群发任务同时保留群发徽章与「编辑批次」入口。
- A6 编辑已有任务时，在多个目标会话之间切换会保留各自未保存的流程编辑；未编辑的目标不会生成流程草稿；流程编辑变化会使表单进入未保存状态，恢复原状后回到干净状态。
- A7 JEV 默认采纳门槛为 0.93、候选差距为 0.25；`flow_engine` 在未显式配置时使用 `ResultPolicy` 默认值；概率 0.94 的候选可采纳，0.92 的候选返回等待。
- A8 本 fork 既有能力不回归：群发任务识别、批次编辑入口、转为群发、账号执行总览、任务日志复制与失败原因展示相关前后端测试继续通过。
- A9 检查通过：相关后端 pytest、前端全量 `vitest`、`pnpm run typecheck`、`pnpm run lint`，以及修改文件的 `ruff format --check` / `ruff check`。
