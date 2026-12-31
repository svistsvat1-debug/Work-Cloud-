from trading_bot.quotes.pocket_option import _guest_auth, parse_po_candles


def test_guest_auth_frame_is_pocket_option_demo() -> None:
    frame = _guest_auth()
    assert frame.startswith('42["auth"')
    assert "token" in frame
    assert "isFastHistory" in frame


def test_parse_pocket_option_history_dicts() -> None:
    body = {
        "asset": "EURUSD",
        "data": [
            {"time": 20, "open": 1.1, "close": 1.2, "high": 1.3, "low": 1.0},
            {"time": 10, "open": 1.0, "close": 1.1, "high": 1.15, "low": 0.9},
        ],
    }
    candles = parse_po_candles(body)
    assert [c.ts for c in candles] == [10, 20]
    assert candles[-1].close == 1.2
