"""收尾阶段连接清理的限时等待：取消任务后不得因关闭连接挂起而卡在“收尾中”。"""

from __future__ import annotations

import asyncio
import contextlib
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from backend.services import sign_task_runner as runner
from backend.services.sign_task_runner import _runner_finalize

CLIENT_KEY = "acc-finalize-teardown"


class _HangingClient:
    """is_connected 为真、stop() 永不返回的客户端替身（模拟网络故障）。"""

    key = CLIENT_KEY
    is_connected = True

    async def stop(self) -> None:
        await asyncio.Event().wait()


class _WorkingClient:
    """可正常关闭的客户端替身。"""

    key = CLIENT_KEY
    is_connected = True

    def __init__(self) -> None:
        self.stopped = False

    async def stop(self) -> None:
        self.stopped = True


def _cancelled_state(app, *, refcount: int = 0):
    """构造“已取消、已持锁”的收尾状态，并返回客户端缓存失效的 mock。"""
    svc = MagicMock()
    svc._active_logs = {}
    svc._cleanup_tasks = {}
    svc._active_tasks = {}
    svc._account_last_run_end = {}
    svc._background_run_tasks = {}
    signer = MagicMock()
    signer.context = None
    signer.app = app
    state = {
        "svc": svc,
        "account_name": "acc1",
        "task_name": "task1",
        "task_key": "acc1:task1",
        "run_id": "run-1",
        "signer": signer,
        "cancelled": True,
        "success": False,
        "lock_acquired": True,
    }
    invalidate = MagicMock()
    common = [
        patch.object(runner, "get_client_refcount", return_value=refcount),
        patch.object(runner, "invalidate_cached_client", new=invalidate),
    ]
    return state, invalidate, common


async def _finalize_with_watchdog(state, timeout: float = 3.0) -> None:
    await asyncio.wait_for(_runner_finalize(state), timeout=timeout)


def _logged(state) -> str:
    return " ".join(
        str(call.args[1]) for call in state["svc"]._append_active_log.call_args_list
    )


@pytest.mark.asyncio
async def test_cancelled_run_finishes_when_client_stop_hangs():
    """复现用例：stop() 挂起时取消的运行仍须在限时内结束收尾。"""
    state, invalidate, common = _cancelled_state(_HangingClient())
    with contextlib.ExitStack() as stack:
        for item in common:
            stack.enter_context(item)
        stack.enter_context(patch.object(runner, "FINALIZE_STOP_TIMEOUT_SECONDS", 0.2))
        stack.enter_context(
            patch.object(runner, "FINALIZE_RELEASE_TIMEOUT_SECONDS", 0.2)
        )
        try:
            await _finalize_with_watchdog(state)
        except asyncio.TimeoutError:
            pytest.fail("收尾因客户端 stop() 挂起而未结束（卡在“收尾中”）")

    # 超时留痕并让客户端缓存失效，后续运行重新建连
    assert "断开连接超时" in _logged(state)
    invalidate.assert_called_once_with(CLIENT_KEY)


@pytest.mark.asyncio
async def test_cancelled_run_finishes_when_gateway_release_hangs():
    state, _invalidate, common = _cancelled_state(_WorkingClient())
    with contextlib.ExitStack() as stack:
        for item in common:
            stack.enter_context(item)
        stack.enter_context(patch.object(runner, "FINALIZE_STOP_TIMEOUT_SECONDS", 5.0))
        stack.enter_context(
            patch.object(runner, "FINALIZE_RELEASE_TIMEOUT_SECONDS", 0.2)
        )
        stack.enter_context(
            patch(
                "tg_signer.core.gateway.runtime.release_gateway_client",
                AsyncMock(side_effect=lambda _c: asyncio.Event().wait()),
            )
        )
        try:
            await _finalize_with_watchdog(state)
        except asyncio.TimeoutError:
            pytest.fail("收尾因解除 Gateway 借用挂起而未结束（卡在“收尾中”）")


@pytest.mark.asyncio
async def test_working_client_is_stopped_without_invalidation():
    """网络正常时客户端照常关闭，不移出缓存。"""
    app = _WorkingClient()
    state, invalidate, common = _cancelled_state(app)
    with contextlib.ExitStack() as stack:
        for item in common:
            stack.enter_context(item)
        stack.enter_context(
            patch(
                "tg_signer.core.gateway.runtime.release_gateway_client",
                AsyncMock(),
            )
        )
        await _finalize_with_watchdog(state)

    assert app.stopped is True
    invalidate.assert_not_called()
    assert "断开连接超时" not in _logged(state)


@pytest.mark.asyncio
async def test_shared_connection_is_kept_when_cancelled():
    """仍被关键词监听等协程引用的共享连接不断开。"""
    app = _WorkingClient()
    state, invalidate, common = _cancelled_state(app, refcount=1)
    release = AsyncMock()
    with contextlib.ExitStack() as stack:
        for item in common:
            stack.enter_context(item)
        stack.enter_context(
            patch(
                "tg_signer.core.gateway.runtime.release_gateway_client",
                release,
            )
        )
        await _finalize_with_watchdog(state)

    assert app.stopped is False
    release.assert_not_awaited()
    invalidate.assert_not_called()


@pytest.mark.asyncio
async def test_cancelled_run_phase_detail_says_cancelling():
    """被取消的运行在收尾阶段不显示“写入执行历史”。"""
    state, _invalidate, common = _cancelled_state(_WorkingClient())
    with contextlib.ExitStack() as stack:
        for item in common:
            stack.enter_context(item)
        await _finalize_with_watchdog(state)

    phase_calls = [
        call
        for call in state["svc"]._update_run_phase.call_args_list
        if call.kwargs.get("phase") == "finalizing"
    ]
    assert phase_calls, "收尾阶段未写入 finalizing"
    detail = phase_calls[-1].kwargs.get("phase_detail")
    assert detail == "正在取消并清理"
    assert "写入执行历史" not in detail


@pytest.mark.asyncio
async def test_finished_run_phase_detail_still_says_writing_history():
    """正常结束的运行保持原有阶段文案。"""
    state, _invalidate, common = _cancelled_state(_WorkingClient())
    state["cancelled"] = False
    state["success"] = True
    with contextlib.ExitStack() as stack:
        for item in common:
            stack.enter_context(item)
        stack.enter_context(
            patch(
                "tg_signer.core.gateway.runtime.release_gateway_client",
                AsyncMock(),
            )
        )
        stack.enter_context(patch.object(runner, "_runner_save_run_info", AsyncMock()))
        stack.enter_context(
            patch.object(runner, "_runner_send_notifications", AsyncMock())
        )
        stack.enter_context(
            patch.object(runner, "_runner_record_artifact", AsyncMock())
        )
        await _finalize_with_watchdog(state)

    phase_calls = [
        call
        for call in state["svc"]._update_run_phase.call_args_list
        if call.kwargs.get("phase") == "finalizing"
    ]
    assert phase_calls[-1].kwargs.get("phase_detail") == "写入执行历史"


def test_timed_out_client_is_removed_from_cache():
    """连接清理超时后，该账号的客户端缓存被移除，下次运行重新建连。"""
    from tg_signer.core import client as client_module

    saved = dict(client_module._CLIENT_INSTANCES)
    try:
        client_module._CLIENT_INSTANCES[CLIENT_KEY] = object()
        client_module._CLIENT_INSTANCES[f"{CLIENT_KEY}::memory"] = object()
        client_module._CLIENT_REFS[CLIENT_KEY] = 0

        client_module.invalidate_cached_client(CLIENT_KEY)

        assert CLIENT_KEY not in client_module._CLIENT_INSTANCES
        assert f"{CLIENT_KEY}::memory" not in client_module._CLIENT_INSTANCES
        assert CLIENT_KEY not in client_module._CLIENT_REFS
    finally:
        client_module._CLIENT_INSTANCES.clear()
        client_module._CLIENT_INSTANCES.update(saved)
        client_module._CLIENT_REFS.pop(CLIENT_KEY, None)


@pytest.mark.asyncio
async def test_stop_raising_is_ignored_like_before():
    """stop() 自身抛错时沿用修复前行为：不记超时、不移出缓存。"""
    app = _WorkingClient()
    app.stop = AsyncMock(side_effect=ConnectionError("Client is already terminated"))
    state, invalidate, common = _cancelled_state(app)
    with contextlib.ExitStack() as stack:
        for item in common:
            stack.enter_context(item)
        stack.enter_context(
            patch(
                "tg_signer.core.gateway.runtime.release_gateway_client",
                AsyncMock(),
            )
        )
        await _finalize_with_watchdog(state)

    invalidate.assert_not_called()
    assert "断开连接超时" not in _logged(state)
