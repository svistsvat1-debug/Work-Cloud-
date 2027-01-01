from trading_bot.bot import runtime_paused


def test_runtime_paused_detects_clock_jump() -> None:
    assert runtime_paused(100.0, 108.0) is False
    assert runtime_paused(100.0, 120.0) is True
