from trading_bot.quotes.pocket_option import _guest_auth, parse_po_assets, parse_po_candles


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


def test_parse_po_assets_reads_payout_and_otc() -> None:
    rows = [
        [1, "EURUSD", "EUR/USD", "currency", 2, 45, 60, 30, 3, 0, 170, 0, [], 0, True],
        [2, "EURUSD_otc", "EUR/USD OTC", "currency", 2, 92, 60, 30, 3, 1, 170, 0, [], 0, True],
        [3, "GBPUSD_otc", "GBP/USD OTC", "currency", 2, 80, 60, 30, 3, 1, 170, 0, [], 0, False],
    ]
    assets = parse_po_assets(rows)
    assert assets["EURUSD_otc"]["payout"] == 92
    assert assets["EURUSD_otc"]["is_otc"] is True
    assert assets["EURUSD"]["is_otc"] is False
    assert assets["GBPUSD_otc"]["tradable"] is False
