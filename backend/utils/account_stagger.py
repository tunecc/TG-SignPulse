"""账号错峰间隔与每日稳定顺序。

多账号共享任务在固定定时触发时，按配置的固定值或 ``min-max`` 区间为每个
账号计算相对于触发时刻的启动延迟。顺序与间隔以“本地日期 + 任务组”为种子
打乱，保证同一天所有账号、进程重启后计算结果一致。
"""

from __future__ import annotations

import logging
import math
import random
import re
from collections.abc import Iterable, Mapping
from typing import Any

logger = logging.getLogger(__name__)

# 单个间隔上限 24 小时；避免误输入把账号排到次日之后。
MAX_ACCOUNT_INTERVAL_SECONDS = 86400

_FIXED_PATTERN = re.compile(r"^\d+$")
_RANGE_PATTERN = re.compile(r"^(\d+)\s*-\s*(\d+)$")


def _coerce_interval_text(raw: Any) -> str:
    if isinstance(raw, bool):
        raise ValueError("account_interval 必须是整数秒或 min-max 区间")
    if isinstance(raw, (int, float)):
        if not math.isfinite(float(raw)):
            raise ValueError("account_interval 必须是有限数字")
        if float(raw) == 0:
            return ""
        if not float(raw).is_integer():
            raise ValueError("account_interval 必须是整数秒")
        return str(int(raw))
    return "" if raw is None else str(raw).strip()


def parse_account_interval(raw: Any) -> tuple[float, float] | None:
    """解析账号间隔。

    返回 ``(min_seconds, max_seconds)``；空值、空串或 ``0`` 表示未启用，
    返回 ``None``。格式非法、区间倒置或超出上限时抛出 ``ValueError``。
    """
    text = _coerce_interval_text(raw)
    if not text:
        return None

    if _FIXED_PATTERN.fullmatch(text):
        value = int(text)
        if value > MAX_ACCOUNT_INTERVAL_SECONDS:
            raise ValueError(
                f"account_interval 不能超过 {MAX_ACCOUNT_INTERVAL_SECONDS} 秒"
            )
        return None if value == 0 else (float(value), float(value))

    match = _RANGE_PATTERN.fullmatch(text)
    if not match:
        raise ValueError(
            "account_interval 必须是整数秒或 min-max 区间，例如 300 或 300-600"
        )
    start = int(match.group(1))
    end = int(match.group(2))
    if start > end:
        raise ValueError("account_interval 的起始值不能大于结束值")
    if end > MAX_ACCOUNT_INTERVAL_SECONDS:
        raise ValueError(f"account_interval 不能超过 {MAX_ACCOUNT_INTERVAL_SECONDS} 秒")
    if end == 0:
        return None
    return float(start), float(end)


def normalize_account_interval(raw: Any) -> str:
    """把账号间隔规范化为可持久化的字符串；空/0 返回空串。"""
    parsed = parse_account_interval(raw)
    if parsed is None:
        return ""
    start, end = parsed
    if start == end:
        return str(int(start))
    return f"{int(start)}-{int(end)}"


def build_account_offsets(
    account_names: Iterable[str],
    interval: tuple[float, float] | str,
    seed: str,
) -> dict[str, float]:
    """生成账号 -> 启动偏移秒数的映射。

    账号名排序去重后按种子打乱；第 i 个账号的偏移等于前 i 个间隔之和。
    含通配符 ``*``、少于两个账号或间隔未启用时，所有偏移均为 0。
    """
    names = sorted({str(name).strip() for name in account_names if str(name).strip()})
    if not names:
        return {}
    zero_offsets = dict.fromkeys(names, 0.0)
    if "*" in names or len(names) < 2:
        return zero_offsets

    parsed = parse_account_interval(interval) if isinstance(interval, str) else interval
    if parsed is None:
        return zero_offsets
    low, high = parsed

    rng = random.Random(seed)
    order = list(names)
    rng.shuffle(order)
    gaps = [rng.uniform(low, high) for _ in range(len(order) - 1)]

    offsets: dict[str, float] = {}
    offset = 0.0
    for index, name in enumerate(order):
        offsets[name] = round(offset, 3)
        if index < len(gaps):
            offset += gaps[index]
    return offsets


def resolve_account_stagger_delay(
    task_config: Mapping[str, Any],
    account_name: str,
    local_date: str,
    *,
    task_name: str = "",
) -> float:
    """计算指定账号本次应延迟启动的秒数。

    仅对 ``fixed`` 且显式多账号的任务生效；配置缺失、通配符、账号不在
    列表内、间隔未启用或配置非法时返回 0，绝不阻断调度主链路。
    """
    if not isinstance(task_config, Mapping):
        return 0.0
    if str(task_config.get("execution_mode") or "fixed") != "fixed":
        return 0.0

    raw_names = task_config.get("account_names")
    if not isinstance(raw_names, (list, tuple)):
        return 0.0
    names = [str(name).strip() for name in raw_names if str(name).strip()]
    if "*" in names or len(set(names)) < 2:
        return 0.0

    normalized_account = str(account_name or "").strip()
    if not normalized_account or normalized_account not in names:
        return 0.0

    try:
        interval = parse_account_interval(task_config.get("account_interval"))
    except ValueError as exc:
        logger.warning(
            "任务 %s 的账号间隔配置无效，跳过错峰: %s",
            task_name or task_config.get("name") or "",
            exc,
        )
        return 0.0
    if interval is None:
        return 0.0

    group_id = str(task_config.get("task_group_id") or "").strip()
    seed_key = group_id or task_name or str(task_config.get("name") or "")
    seed = f"account-stagger:{local_date}:{seed_key}"
    offsets = build_account_offsets(names, interval, seed)
    return offsets.get(normalized_account, 0.0)
