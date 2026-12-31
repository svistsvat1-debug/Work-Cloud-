from trading_bot.bot import runtime_paused


def test_runtime_paused_detects_clock_jump() -> None:
    assert runtime_paused(100.0, 110.0) is False
    assert runtime_paused(100.0, 140.0) is True
