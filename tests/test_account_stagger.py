"""账号错峰纯函数测试。"""

from __future__ import annotations

import pytest

from backend.utils.account_stagger import (
    MAX_ACCOUNT_INTERVAL_SECONDS,
    build_account_offsets,
    normalize_account_interval,
    parse_account_interval,
    resolve_account_stagger_delay,
)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, ""),
        ("", ""),
        ("   ", ""),
        (0, ""),
        ("0", ""),
        ("300", "300"),
        (" 0300 ", "300"),
        ("300-600", "300-600"),
        ("0300 - 0600", "300-600"),
        ("300-300", "300"),
        (600, "600"),
    ],
)
def test_normalize_account_interval(raw, expected):
    assert normalize_account_interval(raw) == expected


@pytest.mark.parametrize(
    "raw",
    ["-1", "abc", "600-300", str(MAX_ACCOUNT_INTERVAL_SECONDS + 1), "1-2-3", 1.5],
)
def test_normalize_account_interval_rejects_invalid(raw):
    with pytest.raises(ValueError):
        normalize_account_interval(raw)


def test_parse_account_interval_disabled_and_range():
    assert parse_account_interval("") is None
    assert parse_account_interval("0") is None
    assert parse_account_interval("300") == (300.0, 300.0)
    assert parse_account_interval("300-600") == (300.0, 600.0)


def test_build_account_offsets_fixed_is_stable_and_cumulative():
    names = [f"acc{i}" for i in range(10)]
    seed = "account-stagger:2026-12-11:group-1"
    offsets = build_account_offsets(names, "300", seed)
    repeated = build_account_offsets(reversed(names), "300", seed)

    assert offsets == repeated
    assert sorted(offsets.values()) == [i * 300 for i in range(10)]
    assert max(offsets.values()) == 2700


def test_build_account_offsets_random_range_and_daily_stability():
    names = [f"acc{i}" for i in range(10)]
    seed = "account-stagger:2026-12-11:group-1"
    offsets = build_account_offsets(names, "300-600", seed)
    repeated = build_account_offsets(names, "300-600", seed)

    assert offsets == repeated
    ordered = [offsets[name] for name in sorted(offsets, key=offsets.get)]
    assert ordered[0] == 0
    assert 2700 <= ordered[-1] <= 5400
    gaps = [b - a for a, b in zip(ordered, ordered[1:], strict=False)]
    assert all(300 <= gap <= 600 for gap in gaps)


def test_build_account_offsets_skips_wildcard_and_single_account():
    assert build_account_offsets(["*", "acc1"], "300", "seed") == {
        "*": 0.0,
        "acc1": 0.0,
    }
    assert build_account_offsets(["acc1"], "300", "seed") == {"acc1": 0.0}


def test_resolve_account_stagger_delay_scope_and_seed():
    config = {
        "execution_mode": "fixed",
        "account_names": ["acc1", "acc2", "acc3"],
        "account_interval": "300",
        "task_group_id": "group-1",
    }
    offsets = build_account_offsets(
        config["account_names"], "300", "account-stagger:2026-12-11:group-1"
    )

    for name, expected in offsets.items():
        assert resolve_account_stagger_delay(
            config, name, "2026-12-11", task_name="daily"
        ) == pytest.approx(expected)

    # 同组不同任务名使用相同顺序与偏移
    other_name = resolve_account_stagger_delay(
        {**config, "account_names": ["acc3", "acc2", "acc1"]},
        "acc2",
        "2026-12-11",
        task_name="other-task",
    )
    assert other_name == pytest.approx(offsets["acc2"])


def test_resolve_account_stagger_delay_skips_non_applicable():
    base = {
        "execution_mode": "fixed",
        "account_names": ["acc1", "acc2"],
        "account_interval": "300",
        "task_group_id": "group-1",
    }
    assert (
        resolve_account_stagger_delay(
            {**base, "execution_mode": "range"}, "acc1", "2026-12-11"
        )
        == 0
    )
    assert (
        resolve_account_stagger_delay(
            {**base, "execution_mode": "listen"}, "acc1", "2026-12-11"
        )
        == 0
    )
    assert (
        resolve_account_stagger_delay(
            {**base, "account_names": ["*"]}, "acc1", "2026-12-11"
        )
        == 0
    )
    assert (
        resolve_account_stagger_delay(
            {**base, "account_names": ["acc1"]}, "acc1", "2026-12-11"
        )
        == 0
    )
    assert resolve_account_stagger_delay(base, "missing", "2026-12-11") == 0
    assert (
        resolve_account_stagger_delay(
            {**base, "account_interval": ""}, "acc1", "2026-12-11"
        )
        == 0
    )
    assert (
        resolve_account_stagger_delay(
            {**base, "account_interval": "600-300"}, "acc1", "2026-12-11"
        )
        == 0
    )
