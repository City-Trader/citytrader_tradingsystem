"""Compare live MT5 terminal quotes & OHLC candles against the NestJS WebApp API.

Usage:
  python compare_quotes.py --api http://localhost:4000/api/v1 --symbol XAUUSD --tf M5
"""

from __future__ import annotations

import argparse
import sys
import httpx

from config import load_config
from mt5_client import ReadOnlyMT5Client


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify City Trader API prices match connected MT5 terminal.")
    parser.add_argument("--api", default="http://localhost:4000/api/v1")
    parser.add_argument("--symbol", default="XAUUSD")
    parser.add_argument("--tf", default="M5")
    parser.add_argument("--max-diff", type=float, default=0.50, help="Max acceptable bid/ask diff in price units.")
    args = parser.parse_args()

    cfg = load_config()
    mt5_client = ReadOnlyMT5Client(cfg)
    if not mt5_client.connect():
        print(f"BLOCKER: Could not connect to MT5 terminal: {mt5_client.get_health().get('error')}")
        return 2

    try:
        mt5_health = mt5_client.get_health()
        mt5_quote = mt5_client.get_latest_tick(args.symbol)
        mt5_bars = mt5_client.get_candles(args.symbol, args.tf, 5)
        closed_mt5 = [b for b in mt5_bars if b["isClosed"]][-1]

        with httpx.Client(timeout=10.0) as client:
            api_quote_res = client.get(f"{args.api}/quotes", params={"symbol": args.symbol})
            api_candle_res = client.get(f"{args.api}/candles", params={"symbol": args.symbol, "tf": args.tf, "limit": 5})

        api_quote_res.raise_for_status()
        api_candle_res.raise_for_status()
        api_quote = api_quote_res.json()["data"]
        api_bars = api_candle_res.json()["data"]
        api_closed = [b for b in api_bars if b["isClosed"]][-1]

        bid_diff = abs(mt5_quote["bid"] - api_quote["bid"])
        ask_diff = abs(mt5_quote["ask"] - api_quote["ask"])

        print("=== City Trader MT5 vs WebApp Price Comparison ===")
        print(f"MT5 Server      : {mt5_health['broker_server']}")
        print(f"API Source      : {api_quote.get('source')} (isSimulated={api_quote.get('isSimulated')}, state={api_quote.get('connectionState')})")
        print(f"Symbol / TF     : {args.symbol} / {args.tf}")
        print(f"MT5 Bid / Ask   : {mt5_quote['bid']} / {mt5_quote['ask']} (spread {mt5_quote['spread']})")
        print(f"API Bid / Ask   : {api_quote['bid']} / {api_quote['ask']} (spread {api_quote['spread']})")
        print(f"Bid/Ask Diff    : {bid_diff:.4f} / {ask_diff:.4f}")
        print(f"MT5 Closed Bar  : {closed_mt5}")
        print(f"API Closed Bar  : {api_closed}")

        if api_quote.get("isSimulated"):
            print("WARNING: WebApp API is still running MOCK simulated data — comparison will NOT match live MT5.")
            return 1
        if bid_diff > args.max_diff or ask_diff > args.max_diff:
            print(f"FAIL: Price diff exceeds tolerance {args.max_diff}.")
            return 1
        print("PASS: WebApp prices match connected MT5 terminal within tolerance.")
        return 0
    finally:
        mt5_client.disconnect()


if __name__ == "__main__":
    sys.exit(main())
