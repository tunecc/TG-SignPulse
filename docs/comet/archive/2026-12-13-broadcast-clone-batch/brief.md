# 目标

修复「从群发任务克隆得到的新任务不再是群发任务」的问题，并补上存量任务的恢复入口：

1. 克隆任意群发任务，克隆体都自动成为一个**独立的新群发批次**，任务列表显示「群发」徽章，编辑入口为「编辑批次」。
2. 任务列表为普通任务提供「转为群发」入口，把已经克隆成普通任务的存量任务（如「金鼎」）一键转为单任务群发批次，历史保留。

# 范围

## 背景事实（已核实）

- 群发批次用配置字段 `broadcast_batch_id` 标识，`broadcast_batch_detached` 标记已解除批次的普通任务；前端 `isBroadcastTask` 的判定顺序是：`broadcast_batch_detached` 为 true 时一律普通；否则有 `broadcast_batch_id` 或任务名以 `群发_` 开头即为群发任务（`frontend/src/lib/broadcast-task-form.ts`）。
- 依次为群发时，任务列表 `TaskListCard` 显示群发徽章，编辑按钮文案为「编辑批次」，点击进入批次编辑页 `broadcast-task-edit`（`frontend/src/components/tasks/TaskListCard.vue`、`frontend/src/views/Tasks.vue`）。
- 后端 `SignTaskCrudMixin.clone_task`（`backend/services/sign_task_crud.py`）当前只在源任务已有 `broadcast_batch_id` 时给克隆体分配新的批次标识。源任务是旧版群发任务（没有批次标识，仅靠 `群发_` 前缀被识别为群发）时，克隆体既没有批次标识，名字又常常改成非 `群发_` 开头（本次问题中的「金鼎」），于是被当成普通任务。
- `创建群发`/批次编辑会为旧批次补写批次标识；「编辑」普通任务不会。
- 转换所需的写接口已存在：`PUT /api/sign-tasks/{task_name}` 接受 `broadcast_batch_id` / `broadcast_batch_detached` 与 `field_mask`，并会把配置分发到该任务的全部关联账号副本（`backend/services/sign_task_crud.py` 的 `update_task`）。
- 前端已有生成批次标识的纯函数 `createBroadcastBatchId()`（`frontend/src/lib/broadcast-task-form.ts`）。

## 后端改动

- `backend/services/sign_task_config_build.py`：新增群发任务名前缀常量 `BROADCAST_TASK_NAME_PREFIX = "群发_"`，作为后端识别旧版群发任务的唯一来源。
- `backend/services/sign_task_crud.py`：`clone_task` 判定源任务的群发属性时，除 `broadcast_batch_id` 外同时识别「未解除批次且任务名以 `群发_` 开头」的旧版群发任务；命中即为克隆体分配新的批次标识（`broadcast_batch_detached` 保持 false）。源任务已有批次标识、已解除批次、普通任务三种情况保持现有语义。

## 前端改动

- `frontend/src/components/tasks/TaskListCard.vue`：非群发任务的操作区新增「转为群发」按钮；点击后经确认弹窗调用转换，成功后列表刷新。
- `frontend/src/composables/useTaskListActions.ts`：新增 `convertToBroadcast(task)`：用 `createBroadcastBatchId()` 生成批次标识，调用 `updateSignTask` 提交 `field_mask: ['broadcast_batch_id', 'broadcast_batch_detached']`、`broadcast_batch_id: <新标识>`、`broadcast_batch_detached: false`；成功提示并刷新列表，失败走 `notifyApiError`，任务保持原状。
- `frontend/src/views/Tasks.vue`：把转换动作接到任务卡片事件上。
- `frontend/src/locales/zh-CN.json`、`frontend/src/locales/en-US.json`：新增「转为群发」按钮、确认文案、成功/失败提示的中英文 key。

## 测试改动

- `tests/test_sign_task_rename_and_batch.py`：补充「克隆旧版 `群发_` 前缀任务得到新批次」「克隆已解除批次任务仍是普通任务」「克隆带批次标识任务仍是新批次」「普通任务克隆仍是普通任务」的用例。
- `frontend/src/test/broadcast-task-batch.spec.ts`：补充转换判定与更新载荷的纯函数用例（如抽出转换载荷构造函数）或直接覆盖 `isBroadcastTask` 转换前后的判定。
- `frontend/src/test/useTaskListActions.spec.ts`：补充转换成功调用 `updateSignTask` 并刷新、失败提示且不刷新列表的用例。
- `frontend/src/test/task-list-card.spec.ts`：补充普通任务显示「转为群发」、群发任务不显示该按钮的用例。

## 明确不建

- 不新增后端转换专用端点，复用现有任务更新接口。
- 不改变批次内「移除会话 = 解除批次关联」的现有语义。
- 不做历史任务自动识别/批量迁移；无批次标识且名字不是 `群发_` 开头的任务只能通过「转为群发」手动转换。

# 非目标

- 不改变「一次提交创建 N 个任务、每个目标会话一个任务」的群发模型。
- 不改变批次编辑页的字段、保存差异与新增/移除会话逻辑。
- 不合并群发批次的历史视图，历史仍按单任务查看。
- 不修改任务克隆的其他字段（账号、时间、动作、通知等）的复制逻辑。

# 关键决定

| 决定 | 结论 |
|------|------|
| 工作区隔离 | 新 worktree，基线分支 `tune/dev` |
| 克隆后的批次关系 | 独立新批次：克隆体获得新的批次标识，只包含自己，原批次不受影响 |
| 旧版群发任务的克隆 | 源任务无批次标识但未解除批次且名字以 `群发_` 开头时，同样视为群发任务，克隆体获得新的批次标识 |
| 存量普通任务恢复 | 任务列表为普通任务提供「转为群发」入口，一次确认后写成单任务群发批次，历史保留 |
| 转换的实现 | 复用现有任务更新接口与 `createBroadcastBatchId()`，不新增后端端点 |

# 验收示例

- A1 克隆一个已有 `broadcast_batch_id` 的群发任务：克隆体获得非空且不同于源批次的新批次标识，`broadcast_batch_detached` 为 false；源任务批次标识不变。
- A2 克隆一个旧版群发任务（无 `broadcast_batch_id`、未解除批次、名字以 `群发_` 开头），并把克隆体改名为不以 `群发_` 开头的名字：克隆体仍获得新的非空批次标识。
- A3 克隆一个已解除批次关联的任务（`broadcast_batch_detached` 为 true、无批次标识）：克隆体仍是无批次标识、已解除批次的普通任务；普通任务克隆后也没有批次标识。
- A4 克隆得到的群发任务在任务列表中显示「群发」徽章，编辑按钮文案为「编辑批次」，点击进入批次编辑页；原群发任务保持原样。
- A5 任务列表中普通任务卡片显示「转为群发」按钮，群发任务卡片不显示；点击后出现确认说明「转换后可用批次编辑，历史保留」，取消则任务不改动。
- A6 确认转换后，任务写入新的批次标识且 `broadcast_batch_detached` 为 false，列表刷新后显示群发徽章与「编辑批次」入口，已有历史记录仍可查看。
- A7 转换失败时提示错误信息，任务保持普通任务状态，列表不因失败被误刷新为已转换。
- A8 中英文文案齐全；后端相关 pytest、前端 vitest 与 `pnpm run typecheck` 通过。
