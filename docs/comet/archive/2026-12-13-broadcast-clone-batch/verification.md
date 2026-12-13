---
generated_from_state_version: 10
---

# 验证

## 当前结果

- 结果: **验收通过，需要你确认**
- 验证情况: **已在实现会话中完成验收**
- 目标周期: 1
- 迭代: 1
- 验证器尝试次数: 1
- 完成时间: 2026-12-13T12:35:06.537Z
- 摘要: 克隆群发任务现在会生成独立的新批次（含旧版 `群发_` 任务），克隆体在列表显示群发徽章与「编辑批次」；普通任务卡片新增「转为群发」入口，确认后仅写入新批次标识并保留配置与历史，失败有提示且不误刷新。全部 8 项验收通过。

## 验收

| 编号 | 结果 | 来源 | 验收项 | 原因 |
| --- | --- | --- | --- | --- |
| A1 | passed | brief.md | A1 克隆一个已有 `broadcast_batch_id` 的群发任务：克隆体获得非空且不同于源批次的新批次标识，`broadcast_batch_detached` 为 false；源任务批次标识不变。 | test_broadcast_batch_id_roundtrip_clone_and_clear 断言克隆体批次非空且不同于源 `batch-1`、detached=false，源任务仍为 `batch-1`；clone_task 对任何非空源批次生成新的 uuid。 |
| A2 | passed | brief.md | A2 克隆一个旧版群发任务（无 `broadcast_batch_id`、未解除批次、名字以 `群发_` 开头），并把克隆体改名为不以 `群发_` 开头的名字：克隆体仍获得新的非空批次标识。 | test_clone_legacy_broadcast_task_without_batch_id_keeps_broadcast：源「群发_群A_1001」无批次标识，克隆为新名「金鼎」后获得非空批次且 detached=false；源任务批次仍为空。 |
| A3 | passed | brief.md | A3 克隆一个已解除批次关联的任务（`broadcast_batch_detached` 为 true、无批次标识）：克隆体仍是无批次标识、已解除批次的普通任务；普通任务克隆后也没有批次标识。 | test_clone_detached_legacy_named_task_stays_plain 断言已解除批次的 `群发_` 任务克隆后批次为空、detached=true；同文件普通任务克隆批次为空。 |
| A4 | passed | brief.md | A4 克隆得到的群发任务在任务列表中显示「群发」徽章，编辑按钮文案为「编辑批次」，点击进入批次编辑页；原群发任务保持原样。 | 克隆结果写入批次标识后 isBroadcastTask 返回 true（有单元断言），TaskListCard 在 broadcastBatch 为 true 时渲染群发徽章并以「编辑批次」作为编辑入口文案；原任务配置未被克隆修改。 |
| A5 | passed | brief.md | A5 任务列表中普通任务卡片显示「转为群发」按钮，群发任务卡片不显示；点击后出现确认说明「转换后可用批次编辑，历史保留」，取消则任务不改动。 | task-list-card 用例确认普通任务显示「转为群发」、群发任务隐藏、busy 时禁用且不触发事件；useTaskListActions 用例确认取消确认时既不请求也不刷新。 |
| A6 | passed | brief.md | A6 确认转换后，任务写入新的批次标识且 `broadcast_batch_detached` 为 false，列表刷新后显示群发徽章与「编辑批次」入口，已有历史记录仍可查看。 | buildConvertToBroadcastUpdate 仅提交 revision 与 batch 两个字段；后端用例验证写入后任务动作、sign_at 与历史文件内容保持不变；成功后调用 loadTasks 刷新列表。 |
| A7 | passed | brief.md | A7 转换失败时提示错误信息，任务保持普通任务状态，列表不因失败被误刷新为已转换。 | 失败用例确认 updateSignTask 拒绝时弹出错误提示、不调用 loadTasks、convertBusyKey 被清空；后端未收到成功写入，任务保持原状态。 |
| A8 | passed | brief.md | A8 中英文文案齐全；后端相关 pytest、前端 vitest 与 `pnpm run typecheck` 通过。 | 中英文 locales 均包含 6 个新键；后端 53 passed、前端全量 914 passed、typecheck、ESLint 与 ruff 检查均通过。 |

## 检查

| Agent 报告的检查 | 结果 | 执行与证据 | 验收项 | 执行原因 |
| --- | --- | --- | --- | --- |
| pytest tests/test_sign_task_rename_and_batch.py -q --no-cov | passed | Verifier 重新运行：8 passed。覆盖带批次源任务克隆新批次（A1）、旧版 `群发_` 任务克隆改名「金鼎」仍成批（A2）、已解除批次/普通任务克隆保持普通（A3）、field_mask 转群发保留动作与历史文件（A6）。 | A1, A2, A3, A6 | — |
| pytest 相关 sign_task 回归（rename_and_batch / config_build / config_field_preservation / config_lost_update / group / toggle_enabled） | passed | Verifier 重新运行：53 passed，批次字段改动未影响配置构造、字段保留、分组与启停。 | A1, A2, A3, A6 | — |
| pnpm exec vitest run broadcast-task-batch / useTaskListActions / task-list-card | passed | 3 files / 38 tests passed：转换 payload 仅含批次字段、确认/取消/失败/已是群发四种路径、卡片按钮显隐与 busy 禁用。 | A5, A6, A7 | — |
| pnpm test（vitest 全量） | passed | Verifier 重新运行：122 files / 914 tests passed。 | A4, A8 | — |
| pnpm run typecheck | passed | vue-tsc -p tsconfig.app.json --noEmit 无报错。 | A8 | — |
| pnpm run lint | passed | Verifier 重新运行 ESLint：无 error/warning。 | A8 | — |
| ruff format --check / ruff check（修改的 Python 文件） | passed | Verifier 重新运行：3 files already formatted；All checks passed! | A8 | — |
| 代码走查：克隆来源判定与批次展示链路 | passed | clone_task 以 `broadcast_batch_id` 或未解除批次的 `群发_` 前缀判定来源并生成 uuid 新批次；isBroadcastTask 对批次标识返回 true，TaskListCard 据此显示群发徽章与「编辑批次」；转换函数只写 broadcast_batch_id/detached，大小写与既有 detach 逻辑一致；中英文文案键齐全。 | A1, A2, A3, A4, A5, A6, A7, A8 | — |

### Builder 报告的证据

以下为 Builder 报告，不等同于 Runtime 检查凭据或独立验收结果。

- pytest tests/test_sign_task_rename_and_batch.py -q --no-cov: passed — 8 passed。覆盖：带批次源任务克隆生成不同新批次且源不变（A1）；旧版 `群发_` 任务克隆改名「金鼎」仍获得新批次（A2）；已解除批次与普通任务克隆无批次标识（A3）；普通任务按 field_mask 转群发只写 broadcast_batch_id/detached，任务动作、sign_at 与历史文件内容不变（A6）。
- pytest 相关 sign_task 回归（rename_and_batch / config_build / config_field_preservation / config_lost_update / group / toggle_enabled）: passed — 53 passed，确认新增克隆判定与批次字段未影响既有配置构造、字段保留、分组与启停逻辑。
- pnpm exec vitest run src/test/broadcast-task-batch.spec.ts src/test/useTaskListActions.spec.ts src/test/task-list-card.spec.ts: passed — 3 files / 38 tests passed。覆盖：转换为群发只写批次字段（A6）；确认后提交 payload 并刷新、取消不调用、失败提示错误且不刷新、已是群发时忽略（A5/A7）；普通任务显示「转为群发」、群发任务隐藏、忙碌禁用（A5）。
- pnpm test（vitest 全量，frontend 目录）: passed — 122 files / 914 tests passed（本次变更后的完整前端测试）。
- pnpm run typecheck: passed — vue-tsc -p tsconfig.app.json --noEmit 无报错。
- pnpm run lint: passed — ESLint Flat Config 检查通过，无 error/warning。
- ruff format + ruff check（修改的 Python 文件）: passed — backend/services/sign_task_crud.py、sign_task_config_build.py、tests/test_sign_task_rename_and_batch.py 格式化后 check 全部通过。
- 已知限制: 已存在的普通任务（如「金鼎」）不会自动识别来源，需要用户在任务卡片手动点「转为群发」；这是已确认的方案。
- 已知限制: 克隆旧版群发任务时，克隆体按新批次独立成批，不会并入源任务所在批次。
- 已知限制: 前端交互由 vitest 与类型检查覆盖，未在真实浏览器中做人工点击验收。
- 已知限制: 本机 Node 为 v24.22.3，高于仓库要求的 22.23.1<23；安装与测试仅出现引擎警告，实际通过。

## 阻塞项

- **user**: Verification passed; user acceptance is required before Archive. — next: `await-user`

## 风险与跳过的工作

- 已有普通任务不会自动识别来源，需要用户手动点「转为群发」；与已确认方案一致。
- 前端交互由 vitest 与类型检查覆盖，未在真实浏览器中做人工点击验收。
- 本机 Node v24.22.3 高于仓库要求 22.23.1<23，测试通过但存在引擎版本警告。

## 之前的迭代

| 目标周期 | 迭代 | 尝试 | 结果 | 未解决项 | 摘要 | 完成时间 |
| ---: | ---: | ---: | --- | --- | --- | --- |
| 1 | 1 | 1 | pass | — | 克隆群发任务现在会生成独立的新批次（含旧版 `群发_` 任务），克隆体在列表显示群发徽章与「编辑批次」；普通任务卡片新增「转为群发」入口，确认后仅写入新批次标识并保留配置与历史，失败有提示且不误刷新。全部 8 项验收通过。 | 2026-12-13T12:35:06.537Z |



## 结论

克隆群发任务现在会生成独立的新批次（含旧版 `群发_` 任务），克隆体在列表显示群发徽章与「编辑批次」；普通任务卡片新增「转为群发」入口，确认后仅写入新批次标识并保留配置与历史，失败有提示且不误刷新。全部 8 项验收通过。
