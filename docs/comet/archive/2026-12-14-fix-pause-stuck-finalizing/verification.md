---
generated_from_state_version: 9
---

# 验证

## 当前结果

- 结果: **已归档**
- 验证情况: **已在实现会话中完成验收**
- 目标周期: 1
- 迭代: 1
- 验证器尝试次数: 1
- 完成时间: 2026-12-14T06:40:12.537Z
- 摘要: 12 项验收全部通过。修复后取消的运行在连接清理挂起时最迟约 15 秒完成收尾并到达「已取消」；正常关闭、共享连接、取消不写历史不发通知等既有行为保持不变。

## 验收

| 编号 | 结果 | 来源 | 验收项 | 原因 |
| --- | --- | --- | --- | --- |
| A1 | passed | brief.md | A1：运行被取消，且客户端 `stop()` 一直不返回时，运行在 20 秒内到达「已取消」，不再停留在“收尾中”。 | test_cancelled_run_finishes_when_client_stop_hangs：stop() 挂起时收尾限时返回；真实超时值实测 7.6 秒，低于 20 秒 |
| A2 | passed | brief.md | A2：运行被取消，且解除 Gateway 借用一直不返回时，运行同样在 20 秒内到达「已取消」。 | test_cancelled_run_finishes_when_gateway_release_hangs：解除借用挂起时收尾限时返回 |
| A3 | passed | brief.md | A3：连接清理超时后，任务日志中有一条说明“断开连接超时”的记录，该客户端已从缓存移除，下一次运行会重新建立连接。 | test_cancelled_run_finishes_when_client_stop_hangs 断言日志含“断开连接超时”且缓存失效被调用；test_timed_out_client_is_removed_from_cache 验证缓存条目被移除 |
| A4 | passed | brief.md | A4：网络正常时取消或正常结束的运行，客户端照常被关闭；仍被其他协程引用的共享连接不会被断开。 | test_working_client_is_stopped_without_invalidation 与 test_shared_connection_is_kept_when_cancelled |
| A5 | passed | brief.md | A5：被取消的运行在收尾阶段显示「正在取消并清理」，不显示「写入执行历史」。 | test_cancelled_run_phase_detail_says_cancelling；前端 formatPhaseDetail 直接展示 phase_detail |
| A6 | passed | brief.md | A6：取消的运行不写入执行历史、不发送通知，与修复前一致。 | 既有用例 test_runner_finalize_cancelled_skips_persistence_and_notifications 通过，本次未改动历史与通知分支 |
| A7 | passed | brief.md | A7：相关测试（新增用例及现有的签到运行、取消、收尾用例）全部通过，改动文件通过 ruff 检查。 | 44 个相关测试文件 624 passed；ruff format --check 与 ruff check 通过 |
| A8 | passed | specs/task-run-cancel/spec.md | 客户端停止挂起 给定一个正在运行的任务，其 Telegram 客户端因网络故障无法正常停止； 当用户暂停该任务； 则运行在 20 秒内显示为「已取消」； 并且任务日志中出现“断开连接超时”的记录。 | 同 A1，并断言任务日志出现“断开连接超时” |
| A9 | passed | specs/task-run-cancel/spec.md | 解除网关借用挂起 给定一个正在运行的任务，解除 Gateway 借用一直不返回； 当用户暂停该任务； 则运行在 20 秒内显示为「已取消」。 | 同 A2 |
| A10 | passed | specs/task-run-cancel/spec.md | 超时后的下一次运行 给定某次运行的连接清理超时； 当该账号再次运行任务； 则使用新建的客户端连接，不沿用上一次未正常关闭的连接。 | test_timed_out_client_is_removed_from_cache：缓存中的同名及 ::memory 条目被移除，后续 get_client 需新建客户端 |
| A11 | passed | specs/task-run-cancel/spec.md | 共享连接 给定某账号的连接同时被关键词监听使用； 当该账号的签到任务运行被取消； 则连接保持不断开，监听继续工作。 | test_shared_connection_is_kept_when_cancelled：refcount>0 时不调用 stop 与解除借用 |
| A12 | passed | specs/task-run-cancel/spec.md | 取消后的阶段展示 给定一个正在运行的任务； 当用户暂停该任务，运行进入收尾阶段； 则任务列表显示的阶段说明为「正在取消并清理」； 并且本次运行不产生新的执行历史和通知。 | test_cancelled_run_phase_detail_says_cancelling 与既有取消用例：阶段说明为“正在取消并清理”，不写历史、不发通知 |

## 检查

| Agent 报告的检查 | 结果 | 执行与证据 | 验收项 | 执行原因 |
| --- | --- | --- | --- | --- |
| 验收复核 pytest：签到运行相关 44 个测试文件（含新增 tests/test_sign_task_finalize_teardown_timeout.py 8 例） | passed | 目录 .worktrees/fix-pause-stuck-finalizing；624 passed。新增用例覆盖：stop() 挂起限时结束并留痕与缓存失效、解除借用挂起限时结束、正常客户端照常关闭、共享连接不断开、取消/正常结束的阶段文案、stop() 抛错沿用静默忽略、超时客户端移出缓存 | A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, A11, A12 | — |
| 验收复核 ruff format --check 与 ruff check（改动文件） | passed | All checks passed; 2 files already formatted | A7 | — |
| 验收复核：真实超时值下测量取消后收尾耗时（stop() 挂起） | passed | 单独脚本使用默认常量运行 _runner_finalize：7.6 秒返回，日志含“断开连接超时”，客户端缓存已失效；两步上限合计 15 秒，低于 20 秒 | A1, A3, A8 | — |
| 验收复核：前端阶段说明展示逻辑 | passed | frontend/src/lib/run-status.ts formatPhaseDetail 优先展示后端 phase_detail，因此“正在取消并清理”无需改前端即可显示 | A5, A12 | — |
| 验收复核：原始请求与规格对照 | passed | 原始请求为修复“暂停任务后卡在收尾中”；实现位于 _runner_finalize 的连接清理，与 brief、specs/task-run-cancel/spec.md 的 R1–R4 对应，未改动范围外行为 | — | — |

### Builder 报告的证据

以下为 Builder 报告，不等同于 Runtime 检查凭据或独立验收结果。

- pytest 复现与回归用例 tests/test_sign_task_finalize_teardown_timeout.py: passed — 目录 .worktrees/fix-pause-stuck-finalizing；7 passed：stop() 挂起时限时结束并留痕、缓存失效；解除借用挂起时限时结束；正常客户端照常关闭且不失效缓存；共享连接不断开；取消后阶段文案为“正在取消并清理”；正常结束仍为“写入执行历史”；超时客户端移出缓存
- pytest 收尾/取消/状态既有用例（finalize_observability、context、run_status）: passed — 46 passed；其中 test_runner_finalize_cancelled_skips_persistence_and_notifications 验证取消的运行不写历史、不发通知
- pytest 签到运行相关测试文件（sign_task*、sign_batch、task_runner、flood_backoff、workflow_task、signer_runner、test_api、cancel）: passed — 44 个测试文件，623 passed
- ruff format + ruff check（backend/services/sign_task_runner.py、tests/test_sign_task_finalize_teardown_timeout.py）: passed — All checks passed!
- 修复前复现脚本：取消后 stop() 挂起: passed — 未修改代码时 _runner_finalize 在 3 秒看门狗内未返回，阶段停留在 finalizing / 写入执行历史，确认原因判断
- 已知限制: 未在真实 Telegram 网络故障环境端到端验证，仅用挂起的客户端替身复现与验证
- 已知限制: 超时的客户端其底层存储句柄不会在此处额外关闭，仅移出缓存

## 阻塞项

_无。_

## 风险与跳过的工作

- 未在真实 Telegram 网络故障环境做端到端验证，证据来自挂起的客户端替身与单元测试
- 超时客户端的底层存储句柄未额外关闭，仅移出客户端缓存

## 之前的迭代

| 目标周期 | 迭代 | 尝试 | 结果 | 未解决项 | 摘要 | 完成时间 |
| ---: | ---: | ---: | --- | --- | --- | --- |
| 1 | 1 | 1 | pass | — | 12 项验收全部通过。修复后取消的运行在连接清理挂起时最迟约 15 秒完成收尾并到达「已取消」；正常关闭、共享连接、取消不写历史不发通知等既有行为保持不变。 | 2026-12-14T06:40:12.537Z |



## 结论

12 项验收全部通过。修复后取消的运行在连接清理挂起时最迟约 15 秒完成收尾并到达「已取消」；正常关闭、共享连接、取消不写历史不发通知等既有行为保持不变。
