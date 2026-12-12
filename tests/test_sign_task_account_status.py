"""账号执行状态聚合与 GET /account-status 路由测试。"""

from __future__ import annotations

import json

import pytest
from fastapi import HTTPException


@pytest.fixture
def service(isolated_env, monkeypatch):
    """绑定临时目录的真实 SignTaskService（不复用其他用例的单例）。"""
    monkeypatch.setenv("SIGN_TASK_FORCE_IN_MEMORY", "1")
    from backend.core import config as config_module
    from backend.services import sign_tasks as sign_tasks_module
    from backend.services.sign_tasks import get_sign_task_service

    config_module.get_settings.cache_clear()
    monkeypatch.setattr(sign_tasks_module, "_sign_task_service", None)
    monkeypatch.setattr(
        sign_tasks_module, "list_account_names", lambda: ["account-a", "account-b"]
    )
    svc = get_sign_task_service()
    svc.create_task(
        task_name="shared-task",
        account_name="account-a",
        account_names=["account-a", "account-b"],
        sign_at="08:00",
        chats=[],
    )
    svc.invalidate_tasks_cache()
    return svc


def _write_last_run(service, account: str, last_run: dict) -> None:
    config_path = service.signs_dir / account / "shared-task" / "config.json"
    config = json.loads(config_path.read_text(encoding="utf-8"))
    config["last_run"] = last_run
    config_path.write_text(json.dumps(config), encoding="utf-8")


def test_account_status_reads_per_account_last_run_in_config_order(service):
    _write_last_run(
        service,
        "account-a",
        {"time": "2026-12-12T00:05:00Z", "success": True, "message": "ok"},
    )
    service.invalidate_tasks_cache()

    result = service.get_task_account_status("shared-task")

    assert result is not None
    assert result["task_name"] == "shared-task"
    assert result["total"] == 2
    assert [item["account_name"] for item in result["accounts"]] == [
        "account-a",
        "account-b",
    ]
    assert result["accounts"][0]["last_run"] == {
        "time": "2026-12-12T00:05:00Z",
        "success": True,
        "message": "ok",
    }
    assert result["accounts"][1]["last_run"] is None
    assert result["accounts"][1]["active_run"] is None


def test_account_status_includes_active_run_per_account(service, monkeypatch):
    monkeypatch.setattr(
        service,
        "_run_statuses",
        {
            service._task_key("account-b", "shared-task"): {
                "state": "running",
                "run_id": "run-1",
                "phase": "running",
                "phase_detail": "发送消息",
                "account_name": "account-b",
                "task_name": "shared-task",
                "started_at": "2026-12-12T00:00:00Z",
            }
        },
    )

    result = service.get_task_account_status("shared-task")

    assert result is not None
    active = result["accounts"][1]["active_run"]
    assert active is not None
    assert active["run_id"] == "run-1"
    assert active["account_name"] == "account-b"


def test_account_status_rejects_invalid_last_run(service):
    _write_last_run(service, "account-a", {"success": True})
    service.invalidate_tasks_cache()

    result = service.get_task_account_status("shared-task")

    assert result is not None
    assert result["accounts"][0]["last_run"] is None


def test_account_status_returns_none_for_missing_task(service):
    assert service.get_task_account_status("missing-task") is None


def test_account_status_route_returns_payload(service, monkeypatch):
    from backend.api.routes import sign_tasks_v2

    monkeypatch.setattr(sign_tasks_v2, "get_sign_task_service", lambda: service)
    _write_last_run(
        service,
        "account-a",
        {"time": "2026-12-12T00:05:00Z", "success": True, "message": ""},
    )
    service.invalidate_tasks_cache()

    result = sign_tasks_v2.get_sign_task_account_status(task_name="shared-task")

    assert result["task_name"] == "shared-task"
    assert result["total"] == 2
    assert result["accounts"][0]["account_name"] == "account-a"
    assert result["accounts"][0]["last_run"] is not None


def test_account_status_route_returns_404_for_missing_task(service, monkeypatch):
    from backend.api.routes import sign_tasks_v2

    monkeypatch.setattr(sign_tasks_v2, "get_sign_task_service", lambda: service)

    with pytest.raises(HTTPException) as exc_info:
        sign_tasks_v2.get_sign_task_account_status(task_name="missing-task")

    assert exc_info.value.status_code == 404
    assert exc_info.value.detail == "TASK_NOT_FOUND"
