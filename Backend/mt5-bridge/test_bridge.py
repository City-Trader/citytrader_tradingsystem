"""Pure stdlib unit tests for City Trader Read-Only MT5 Python Bridge helpers."""

import ast
import os
import time
import unittest

from config import parse_symbol_map
from mt5_client import broker_epoch_to_utc_sec, broker_msc_to_utc_msc
from security import ReplayGuard, compute_signature, verify_signature


class TestBridgeHelpers(unittest.TestCase):
    def test_hmac_roundtrip_tamper_and_nonce_replay_rejection(self) -> None:
        secret = "test-bridge-hmac-secret-at-least-32-chars"
        now = int(time.time())
        ts = str(now)
        nonce = "abc123nonce001"
        guard = ReplayGuard(ttl_sec=120)
        sig = compute_signature(secret, "GET", "/quotes/XAUUSD", ts, nonce)

        ok, msg = verify_signature(
            secret, "GET", "/quotes/XAUUSD", ts, sig, nonce=nonce, replay_guard=guard, now_sec=now
        )
        self.assertTrue(ok, msg)

        # Replaying the exact same nonce inside skew window MUST be rejected!
        replayed, rmsg = verify_signature(
            secret, "GET", "/quotes/XAUUSD", ts, sig, nonce=nonce, replay_guard=guard, now_sec=now
        )
        self.assertFalse(replayed)
        self.assertIn("nonce", rmsg.lower())

        bad_sig, _ = verify_signature(
            secret, "GET", "/quotes/XAUUSD", ts, "0" * 64, nonce="fresh1", replay_guard=guard, now_sec=now
        )
        self.assertFalse(bad_sig)

        stale, _ = verify_signature(
            secret, "GET", "/quotes/XAUUSD", str(now - 120), sig, nonce="fresh2", replay_guard=guard, now_sec=now
        )
        self.assertFalse(stale)

        wrong_path, _ = verify_signature(
            secret, "GET", "/candles/XAUUSD", ts, sig, nonce=nonce, replay_guard=guard, now_sec=now
        )
        self.assertFalse(wrong_path)

    def test_symbol_mapping_and_timezone_normalization(self) -> None:
        m = parse_symbol_map('{"xauusd": "XAUUSD.m"}')
        self.assertEqual(m, {"XAUUSD": "XAUUSD.m"})
        self.assertEqual(broker_epoch_to_utc_sec(1760000000, 0), 1760000000)
        self.assertEqual(broker_epoch_to_utc_sec(1760007200, 2), 1760000000)
        self.assertEqual(broker_msc_to_utc_msc(1760007200123, 2), 1760000000123)

    def test_bridge_contains_no_trade_execution_calls(self) -> None:
        bridge_dir = os.path.dirname(__file__)
        forbidden = {"order_send", "order_check"}
        for fname in ("mt5_client.py", "main.py"):
            with open(os.path.join(bridge_dir, fname), "r", encoding="utf-8") as fh:
                tree = ast.parse(fh.read(), filename=fname)
            for node in ast.walk(tree):
                if isinstance(node, ast.Attribute) and node.attr in forbidden:
                    self.fail(f"Forbidden trade execution call '{node.attr}' found in {fname}")


if __name__ == "__main__":
    unittest.main()
