"""群发批次标识、任务改名迁移与账号改名引用同步的回归测试。"""

import json
from pathlib import Path

import pytest

from backend.services.sign_task_config_build import (
    apply_account_rename_to_config,
    normalize_broadcast_batch_id,
)
from backend.services.sign_tasks import SignTaskService


@pytest.fixture
def service(tmp_path: Path, monkeypatch) -> SignTaskService:
    monkeypatch.setenv("TG_SIGNER_WORKDIR", str(tmp_path))
    monkeypatch.setattr(
        "backend.scheduler.add_or_update_sign_task_job", lambda *a, **kw: None
    )
    monkeypatch.setattr("backend.scheduler.remove_sign_task_job", lambda *a, **kw: None)
    svc = SignTaskService()
    svc.signs_dir = tmp_path / "signs"
    svc.signs_dir.mkdir()
    return svc


CHAT = [{"chat_id": 1, "action_interval": 1, "actions": [{"action": 1, "text": "hi"}]}]


def test_broadcast_batch_id_roundtrip_clone_and_clear(service: SignTaskService):
    service.create_task(
        task_name="batch_a",
        sign_at="09:00",
        chats=CHAT,
        account_name="acc1",
        account_names=["acc1", "acc2"],
        broadcast_batch_id="batch-1",
    )
    stored = service.get_task("batch_a", account_name="acc1")
    assert stored is not None
    assert stored["broadcast_batch_id"] == "batch-1"
    assert stored["broadcast_batch_detached"] is False

    clones = service.clone_task("batch_a", "batch_a_copy", account_name="acc1")
    assert clones["broadcast_batch_id"]
    assert clones["broadcast_batch_id"] != "batch-1"
    # 原批次保持不变
    assert service.get_task("batch_a", account_name="acc1")["broadcast_batch_id"] == (
        "batch-1"
    )
    # 普通任务克隆后仍然没有批次标识
    service.create_task(
        task_name="plain", sign_at="09:00", chats=CHAT, account_name="acc1"
    )
    plain_copy = service.clone_task("plain", "plain_copy", account_name="acc1")
    assert plain_copy["broadcast_batch_id"] == ""

    service.update_task(
        "batch_a",
        account_name="acc1",
        broadcast_batch_id="",
        broadcast_batch_detached=True,
    )
    detached = service.get_task("batch_a", account_name="acc1")
    assert detached["broadcast_batch_id"] == ""
    assert detached["broadcast_batch_detached"] is True
    # 已移除批次的任务再克隆仍是普通任务，不会因群发命名重新归组
    detached_copy = service.clone_task(
        "batch_a", "batch_a_detached_copy", account_name="acc1"
    )
    assert detached_copy["broadcast_batch_id"] == ""
    assert detached_copy["broadcast_batch_detached"] is True


def test_normalize_broadcast_batch_id_rejects_invalid():
    assert normalize_broadcast_batch_id("") == ""
    assert normalize_broadcast_batch_id(" batch_1-A ") == "batch_1-A"
    with pytest.raises(ValueError):
        normalize_broadcast_batch_id("bad id")
    with pytest.raises(ValueError):
        normalize_broadcast_batch_id("x" * 65)


def test_rename_task_migrates_dir_history_chain_and_scheduler(
    service: SignTaskService, monkeypatch
):
    service.create_task(
        task_name="old_task", sign_at="09:00", chats=CHAT, account_name="acc1"
    )
    service.create_task(
        task_name="next_task",
        sign_at="10:00",
        chats=CHAT,
        account_name="acc1",
        next_task_on_success="old_task",
    )
    # 预置历史文件（条目内带 task_name，改名后应同步改写）
    history_file = service.history_store.get_history_file_path("acc1", "old_task")
    history_file.parent.mkdir(parents=True, exist_ok=True)
    history_file.write_text(
        json.dumps(
            [
                {
                    "time": "2026-01-01T00:00:00Z",
                    "success": True,
                    "task_name": "old_task",
                    "account_name": "acc1",
                }
            ]
        ),
        encoding="utf-8",
    )

    added: list[tuple] = []
    removed: list[tuple] = []
    monkeypatch.setattr(
        "backend.scheduler.add_or_update_sign_task_job",
        lambda account, task, *a, **kw: added.append((account, task)),
    )
    monkeypatch.setattr(
        "backend.scheduler.remove_sign_task_job",
        lambda account, task: removed.append((account, task)),
    )

    renamed = service.rename_task("old_task", "new_task")

    assert renamed["name"] == "new_task"
    old_dir = service.signs_dir / "acc1" / "old_task"
    new_dir = service.signs_dir / "acc1" / "new_task"
    assert not old_dir.exists()
    assert (new_dir / "config.json").exists()

    new_history = service.history_store.get_history_file_path("acc1", "new_task")
    assert new_history.exists()
    assert not history_file.exists()
    payload = json.loads(new_history.read_text(encoding="utf-8"))
    assert payload[0]["task_name"] == "new_task"
    assert payload[0]["account_name"] == "acc1"

    next_config = json.loads(
        (service.signs_dir / "acc1" / "next_task" / "config.json").read_text()
    )
    assert next_config["next_task_on_success"] == "new_task"

    assert ("acc1", "old_task") in removed
    assert ("acc1", "new_task") in added
    assert service.get_task("old_task") is None
    assert service.get_task("new_task") is not None


def test_rename_task_rejects_conflict_and_busy(service: SignTaskService):
    service.create_task(
        task_name="old_task", sign_at="09:00", chats=CHAT, account_name="acc1"
    )
    service.create_task(
        task_name="taken", sign_at="09:00", chats=CHAT, account_name="acc1"
    )

    with pytest.raises(ValueError, match="已存在"):
        service.rename_task("old_task", "taken")
    with pytest.raises(ValueError, match="必须与原名不同"):
        service.rename_task("old_task", "old_task")

    service._active_tasks[("acc1", "old_task")] = True
    with pytest.raises(ValueError, match="TASK_BUSY"):
        service.rename_task("old_task", "renamed")


def test_account_rename_syncs_chat_source_account():
    config = {
        "account_name": "acc1",
        "account_names": ["acc1", "acc2"],
        "chats": [
            {"chat_id": 1, "source_account": "acc1"},
            {"chat_id": 2, "source_account": "acc2"},
        ],
    }
    assert apply_account_rename_to_config(config, "acc1", "acc9") is True
    assert config["account_name"] == "acc9"
    assert config["account_names"] == ["acc9", "acc2"]
    assert config["chats"][0]["source_account"] == "acc9"
    assert config["chats"][1]["source_account"] == "acc2"
