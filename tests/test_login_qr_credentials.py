"""QR 登录凭据解析回归测试。

``start_qr_login`` 会先解析账号级/全局 API 凭据，再创建客户端；首次
``ExportLoginToken`` 必须使用同一对解析结果。请求的高级设置留空时入参是
``None``，若直接交给 Pyrogram 序列化，会在本地抛出
``'NoneType' object has no attribute 'to_bytes'``，RPC 根本不会发出。
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from backend.services.telegram.credentials import ResolvedTelegramCredentials
from backend.services.telegram.login_qr import TelegramQrLoginMixin
from backend.services.telegram.sessions import _qr_login_sessions


class _SemaphoreStub:
    """替代全局并发信号量，避免受其它用例影响。"""

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


class _FakeQrClient:
    def __init__(self):
        self.is_connected = False
        self.is_initialized = True
        self.invoke = AsyncMock(return_value=self._token_result())
        self.add_handler = MagicMock(return_value=("group", 0))

    @staticmethod
    def _token_result():
        result = MagicMock()
        result.token = b"qr-token"
        result.expires = None
        result.dc_id = 2
        return result

    async def connect(self):
        self.is_connected = True

    async def disconnect(self):
        self.is_connected = False

    async def initialize(self):
        pass


class _QrService(TelegramQrLoginMixin):
    def __init__(self, session_dir: Path):
        self.session_dir = session_dir

    def _normalize_account_name(self, name: str) -> str:
        return name

    @staticmethod
    def _normalize_login_token_expires(expires) -> int:
        return 1760000000


@pytest.fixture(autouse=True)
def clean_qr_sessions():
    _qr_login_sessions.clear()
    yield
    for data in list(_qr_login_sessions.values()):
        lease = data.get("lock_lease")
        if lease is not None:
            lease.release()
    _qr_login_sessions.clear()


@pytest.fixture
def qr_service(tmp_path):
    return _QrService(tmp_path)


def _config_service():
    config_service = MagicMock()
    config_service.get_telegram_config.return_value = {}
    config_service.get_global_proxy.return_value = None
    config_service.require_proxy_for_telegram.return_value = False
    return config_service


def _consume_expire_task(coro, **kwargs):
    """替代 create_logged_task：关闭未等待的协程并返回可用的任务替身。"""
    coro.close()
    return MagicMock(done=lambda: True)


async def _run_start_qr_login(
    service: _QrService,
    *,
    credentials: ResolvedTelegramCredentials,
    api_id=None,
    api_hash=None,
):
    fake_client = _FakeQrClient()
    client_cls = MagicMock(return_value=fake_client)
    resolve = MagicMock(return_value=credentials)

    with (
        patch("pyrogram.Client", client_cls),
        patch(
            "backend.services.telegram.login_qr._cleanup_expired_login_sessions",
            AsyncMock(),
        ),
        patch(
            "backend.services.telegram.login_qr.get_session_mode",
            lambda: "string",
        ),
        patch(
            "backend.services.telegram.login_qr.get_global_semaphore",
            lambda: _SemaphoreStub(),
        ),
        patch("tg_signer.core.close_client_by_name", AsyncMock()),
        patch(
            "backend.services.config.get_config_service",
            return_value=_config_service(),
        ),
        patch(
            "backend.services.telegram.credentials.resolve_telegram_credentials",
            resolve,
        ),
        patch(
            "backend.services.telegram.login_qr.create_logged_task",
            side_effect=_consume_expire_task,
        ),
    ):
        await service.start_qr_login(
            "qr_credentials_account", api_id=api_id, api_hash=api_hash
        )

    return client_cls, fake_client, resolve


@pytest.mark.asyncio
async def test_qr_start_uses_resolved_credentials_when_request_omits_them(qr_service):
    """请求留空时必须用解析后的凭据导出 token，不能序列化 None。"""
    resolved = ResolvedTelegramCredentials(
        api_id=12345, api_hash="resolved-hash", source="account"
    )

    client_cls, fake_client, resolve = await _run_start_qr_login(
        qr_service, credentials=resolved
    )

    resolve.assert_called_once()
    assert resolve.call_args.kwargs["profile"] is None

    client_kwargs = client_cls.call_args.kwargs
    assert client_kwargs["api_id"] == 12345
    assert client_kwargs["api_hash"] == "resolved-hash"

    exported = fake_client.invoke.call_args.args[0]
    assert exported.api_id == 12345
    assert exported.api_hash == "resolved-hash"
    assert exported.except_ids == []


@pytest.mark.asyncio
async def test_qr_start_prefers_explicit_credentials(qr_service):
    """请求显式提供凭据时，客户端与首次导出 token 都使用显式值。"""
    resolved = ResolvedTelegramCredentials(
        api_id=999, api_hash="explicit-hash", source="account"
    )

    client_cls, fake_client, resolve = await _run_start_qr_login(
        qr_service,
        credentials=resolved,
        api_id=999,
        api_hash="explicit-hash",
    )

    assert resolve.call_args.kwargs["profile"] == {
        "api_id": 999,
        "api_hash": "explicit-hash",
    }

    client_kwargs = client_cls.call_args.kwargs
    assert client_kwargs["api_id"] == 999
    assert client_kwargs["api_hash"] == "explicit-hash"

    exported = fake_client.invoke.call_args.args[0]
    assert exported.api_id == 999
    assert exported.api_hash == "explicit-hash"
