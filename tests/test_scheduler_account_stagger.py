"""调度器账号错峰接入测试。"""

from __future__ import annotations

import time
from datetime import datetime
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from backend.scheduler import _job_run_sign_task
from backend.utils.account_stagger import (
    build_account_offsets,
    resolve_account_stagger_delay,
)


def _config(
    *,
    interval: str = "300",
    accounts: list[str] | None = None,
    mode: str = "fixed",
    group_id: str = "group-1",
) -> dict:
    return {
        "name": "daily",
        "execution_mode": mode,
        "account_names": accounts or ["acc1", "acc2", "acc3"],
        "account_interval": interval,
        "task_group_id": group_id,
    }


def _seed_offset(config: dict, account: str) -> float:
    local_date = datetime.now().strftime("%Y-%m-%d")
    return resolve_account_stagger_delay(config, account, local_date, task_name="daily")


def _oldest_account(config: dict) -> str:
    local_date = datetime.now().strftime("%Y-%m-%d")
    seed = f"account-stagger:{local_date}:{config['task_group_id']}"
    offsets = build_account_offsets(
        config["account_names"], config["account_interval"], seed
    )
    return max(offsets, key=offsets.get)


@pytest.mark.asyncio
async def test_account_stagger_delay_passed_to_queue_once():
    config = _config()
    account = _oldest_account(config)
    expected = _seed_offset(config, account)
    assert expected > 0

    mock_service = MagicMock()
    mock_service.get_task.return_value = config
    mock_service.run_task_with_logs = AsyncMock(return_value={"success": True})
    admitted = MagicMock(
        job_id="job-1",
        created=True,
        available_at=time.time(),
    )

    with (
        patch(
            "backend.services.sign_tasks.get_sign_task_service",
            return_value=mock_service,
        ),
        patch("backend.scheduler._resolve_scheduler_timezone", return_value=None),
        patch(
            "backend.services.execution_queue_runtime.is_queue_execution_active",
            return_value=True,
        ),
        patch(
            "backend.services.execution_queue_runtime.enqueue_scheduled_run",
            return_value=admitted,
        ) as enqueue,
        patch("asyncio.sleep", new_callable=AsyncMock) as mock_sleep,
    ):
        await _job_run_sign_task(account, "daily")

    enqueue.assert_called_once()
    assert enqueue.call_args.kwargs["delay_seconds"] == pytest.approx(expected)
    mock_sleep.assert_not_called()
    mock_service.run_task_with_logs.assert_not_awaited()


@pytest.mark.asyncio
async def test_account_stagger_delay_fallback_sleeps_once():
    config = _config(interval="10", accounts=["acc1", "acc2", "acc3", "acc4"])
    account = _oldest_account(config)
    expected = _seed_offset(config, account)
    assert 0 < expected <= 30

    mock_service = MagicMock()
    mock_service.get_task.return_value = config
    mock_service.run_task_with_logs = AsyncMock(return_value={"success": True})

    with (
        patch(
            "backend.services.sign_tasks.get_sign_task_service",
            return_value=mock_service,
        ),
        patch("backend.scheduler._resolve_scheduler_timezone", return_value=None),
        patch("backend.scheduler.scheduler", None),
        patch(
            "backend.services.execution_queue_runtime.is_queue_execution_active",
            return_value=False,
        ),
        patch("asyncio.sleep", new_callable=AsyncMock) as mock_sleep,
    ):
        await _job_run_sign_task(account, "daily")

    mock_sleep.assert_awaited_once_with(pytest.approx(expected))
    mock_service.run_task_with_logs.assert_awaited_once_with(
        account, "daily", force=False
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("kwargs", [{"is_direct": True}, {"is_catch_up": True}])
async def test_account_stagger_skipped_for_direct_and_catch_up(kwargs):
    config = _config()
    account = _oldest_account(config)

    mock_service = MagicMock()
    mock_service.get_task.return_value = config
    mock_service.run_task_with_logs = AsyncMock(return_value={"success": True})

    with (
        patch(
            "backend.services.sign_tasks.get_sign_task_service",
            return_value=mock_service,
        ),
        patch("backend.scheduler._resolve_scheduler_timezone", return_value=None),
        patch(
            "backend.services.execution_queue_runtime.is_queue_execution_active",
            return_value=False,
        ),
        patch("asyncio.sleep", new_callable=AsyncMock) as mock_sleep,
    ):
        await _job_run_sign_task(account, "daily", **kwargs)

    mock_sleep.assert_not_called()
    mock_service.run_task_with_logs.assert_awaited_once()


@pytest.mark.asyncio
async def test_account_stagger_skipped_for_range_mode():
    config = _config(mode="range")
    config.update({"range_start": "08:00", "range_end": "09:00"})
    account = _oldest_account(config)

    mock_service = MagicMock()
    mock_service.get_task.return_value = config
    mock_service.run_task_with_logs = AsyncMock(return_value={"success": True})

    with (
        patch(
            "backend.services.sign_tasks.get_sign_task_service",
            return_value=mock_service,
        ),
        patch("backend.scheduler._resolve_scheduler_timezone", return_value=None),
        patch(
            "backend.scheduler._resolve_range_delay_seconds",
            return_value=(0.0, 600.0),
        ),
        patch(
            "backend.services.execution_queue_runtime.is_queue_execution_active",
            return_value=False,
        ),
        patch("asyncio.sleep", new_callable=AsyncMock) as mock_sleep,
    ):
        await _job_run_sign_task(account, "daily")

    mock_sleep.assert_not_called()
    mock_service.run_task_with_logs.assert_awaited_once()


@pytest.mark.asyncio
async def test_account_stagger_expands_wildcard_accounts():
    config = _config(interval="10", accounts=["*"])
    expanded = ["acc1", "acc2", "acc3"]
    expanded_config = {**config, "account_names": expanded}
    account = _oldest_account(expanded_config)
    expected = _seed_offset(expanded_config, account)
    assert expected > 0

    mock_service = MagicMock()
    mock_service.get_task.return_value = config
    mock_service._expand_account_names.return_value = expanded
    mock_service.run_task_with_logs = AsyncMock(return_value={"success": True})

    with (
        patch(
            "backend.services.sign_tasks.get_sign_task_service",
            return_value=mock_service,
        ),
        patch("backend.scheduler._resolve_scheduler_timezone", return_value=None),
        patch("backend.scheduler.scheduler", None),
        patch(
            "backend.services.execution_queue_runtime.is_queue_execution_active",
            return_value=False,
        ),
        patch("asyncio.sleep", new_callable=AsyncMock) as mock_sleep,
    ):
        await _job_run_sign_task(account, "daily")

    mock_sleep.assert_awaited_once_with(pytest.approx(expected))
    mock_service._expand_account_names.assert_called_once_with(["*"])
