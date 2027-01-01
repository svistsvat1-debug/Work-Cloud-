from trading_bot.quotes.coinbase import parse_coinbase_candles
from trading_bot.quotes.tradingview import parse_tradingview_payload
from trading_bot.quotes.universe import POCKET_LIVE_FX
from trading_bot.quotes.pocket_option import parse_po_candles
from trading_bot.quotes.yahoo import parse_yahoo_chart


def test_parse_yahoo_chart_skips_nulls() -> None:
    payload = {
        "chart": {
            "result": [
                {
                    "timestamp": [1, 2, 3],
                    "indicators": {
                        "quote": [
                            {
                                "open": [1.0, None, 1.2],
                                "high": [1.1, None, 1.3],
                                "low": [0.9, None, 1.1],
                                "close": [1.05, None, 1.25],
                                "volume": [10, None, 12],
                            }
                        ]
                    },
                }
            ]
        }
    }
    candles = parse_yahoo_chart(payload)
    assert len(candles) == 2
    assert candles[-1].close == 1.25


def test_parse_coinbase_orders_oldest_first() -> None:
    payload = [
        [200, 1.0, 1.2, 1.1, 1.15, 5],
        [100, 0.9, 1.1, 1.0, 1.05, 4],
    ]
    candles = parse_coinbase_candles(payload)
    assert [c.ts for c in candles] == [100, 200]


def test_parse_tradingview_payload() -> None:
    raw = '~m~40~m~{"m":"timescale_update","p":[{"s":[{"i":0,"v":[100,1.1,1.2,1.0,1.15,9]}]}]}'
    candles = parse_tradingview_payload(raw)
    assert len(candles) == 1
    assert candles[0].close == 1.15
    assert candles[0].high == 1.2


def test_pocket_live_universe_has_no_otc() -> None:
    assert "EURUSD" in POCKET_LIVE_FX
    assert "AUDCHF" in POCKET_LIVE_FX
    assert "AUDCAD" in POCKET_LIVE_FX
    assert all("_otc" not in symbol.lower() for symbol in POCKET_LIVE_FX)


def test_parse_pocket_option_list_format() -> None:
    body = {"candles": [[10, 1.0, 1.2, 1.3, 0.9], [20, 1.2, 1.1, 1.25, 1.05]]}
    candles = parse_po_candles(body)
    assert len(candles) == 2
    assert candles[0].high == 1.3
    assert candles[1].close == 1.1
