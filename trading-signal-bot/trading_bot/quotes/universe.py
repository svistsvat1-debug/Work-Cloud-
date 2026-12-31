from __future__ import annotations

PUBLIC_PAIRS: dict[str, dict[str, str]] = {
    "EURUSD": {"yahoo": "EURUSD=X", "kind": "fx"},
    "GBPUSD": {"yahoo": "GBPUSD=X", "kind": "fx"},
    "USDJPY": {"yahoo": "USDJPY=X", "kind": "fx"},
    "AUDUSD": {"yahoo": "AUDUSD=X", "kind": "fx"},
    "USDCAD": {"yahoo": "USDCAD=X", "kind": "fx"},
    "USDCHF": {"yahoo": "USDCHF=X", "kind": "fx"},
    "NZDUSD": {"yahoo": "NZDUSD=X", "kind": "fx"},
    "EURJPY": {"yahoo": "EURJPY=X", "kind": "fx"},
    "GBPJPY": {"yahoo": "GBPJPY=X", "kind": "fx"},
    "XAUUSD": {"yahoo": "GC=F", "kind": "commodity"},
    "BTCUSD": {"yahoo": "BTC-USD", "coinbase": "BTC-USD", "kind": "crypto"},
    "ETHUSD": {"yahoo": "ETH-USD", "coinbase": "ETH-USD", "kind": "crypto"},
    "SOLUSD": {"yahoo": "SOL-USD", "coinbase": "SOL-USD", "kind": "crypto"},
    "XRPUSD": {"yahoo": "XRP-USD", "coinbase": "XRP-USD", "kind": "crypto"},
    "SPX": {"yahoo": "^GSPC", "kind": "index"},
    "NAS100": {"yahoo": "^IXIC", "kind": "index"},
    "DJI": {"yahoo": "^DJI", "kind": "index"},
}

POCKET_PAIRS = [
    "EURUSD_otc",
    "GBPUSD_otc",
    "USDJPY_otc",
    "AUDUSD_otc",
    "USDCAD_otc",
    "USDCHF_otc",
    "EURUSD",
    "GBPUSD",
    "USDJPY",
    "BTCUSD",
    "ETHUSD",
    "XAUUSD_otc",
    "SP500_otc",
]
