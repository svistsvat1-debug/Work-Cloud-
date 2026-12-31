from __future__ import annotations

# Regular Pocket Option FX pairs, not OTC. TradingView symbols use the live market feed.
POCKET_LIVE_FX: dict[str, str] = {
    "EURUSD": "FX_IDC:EURUSD",
    "GBPUSD": "FX_IDC:GBPUSD",
    "USDJPY": "FX_IDC:USDJPY",
    "AUDUSD": "FX_IDC:AUDUSD",
    "USDCAD": "FX_IDC:USDCAD",
    "USDCHF": "FX_IDC:USDCHF",
    "NZDUSD": "FX_IDC:NZDUSD",
    "AUDCAD": "FX_IDC:AUDCAD",
    "AUDCHF": "FX_IDC:AUDCHF",
    "AUDJPY": "FX_IDC:AUDJPY",
    "CADCHF": "FX_IDC:CADCHF",
    "CADJPY": "FX_IDC:CADJPY",
    "CHFJPY": "FX_IDC:CHFJPY",
    "EURAUD": "FX_IDC:EURAUD",
    "EURCAD": "FX_IDC:EURCAD",
    "EURCHF": "FX_IDC:EURCHF",
    "EURGBP": "FX_IDC:EURGBP",
    "EURJPY": "FX_IDC:EURJPY",
    "GBPAUD": "FX_IDC:GBPAUD",
    "GBPCAD": "FX_IDC:GBPCAD",
    "GBPCHF": "FX_IDC:GBPCHF",
    "GBPJPY": "FX_IDC:GBPJPY",
}

# Kept for optional fallback if TradingView is unavailable.
PUBLIC_PAIRS: dict[str, dict[str, str]] = {
    symbol: {"yahoo": f"{symbol}=X", "kind": "fx"} for symbol in POCKET_LIVE_FX
}

POCKET_PAIRS = list(POCKET_LIVE_FX)
