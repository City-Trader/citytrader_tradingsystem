"""Configuration loader for the read-only City Trader MT5 Python Bridge."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Dict


def _load_dotenv_if_present() -> None:
    env_path = os.path.join(os.path.dirname(__file__), ".env")
    if not os.path.exists(env_path):
        return
    with open(env_path, "r", encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val


def parse_symbol_map(raw: str) -> Dict[str, str]:
    """Parse canonical -> broker symbol mapping JSON safely."""
    data = json.loads(raw or '{"XAUUSD":"XAUUSD"}')
    if not isinstance(data, dict):
        raise ValueError("MT5_SYMBOL_MAP_JSON must be a JSON object.")
    result: Dict[str, str] = {}
    for k, v in data.items():
        if not isinstance(k, str) or not isinstance(v, str) or not k.strip() or not v.strip():
            raise ValueError("Symbol mapping keys and values must be non-empty strings.")
        result[k.strip().upper()] = v.strip()
    return result


@dataclass(frozen=True)
class BridgeConfig:
    host: str
    port: int
    hmac_secret: str
    terminal_path: str
    account_login: str
    account_password: str
    broker_server: str
    symbol_map: Dict[str, str]
    broker_tz_offset_hours: float
    poll_interval_ms: int
    read_only_acknowledged: bool


def load_config() -> BridgeConfig:
    _load_dotenv_if_present()
    secret = os.environ.get("MT5_BRIDGE_HMAC_SECRET", "").strip()
    poll_ms = max(100, int(os.environ.get("MT5_POLL_INTERVAL_MS", "250")))
    tz_offset = float(os.environ.get("MT5_BROKER_TZ_OFFSET_HOURS", "2"))
    ack = os.environ.get("MT5_READ_ONLY_ACKNOWLEDGED", "true").strip().lower() == "true"

    return BridgeConfig(
        host=os.environ.get("MT5_BRIDGE_HOST", "127.0.0.1").strip(),
        port=int(os.environ.get("MT5_BRIDGE_PORT", "8090")),
        hmac_secret=secret,
        terminal_path=os.environ.get("MT5_TERMINAL_PATH", "").strip(),
        account_login=os.environ.get("MT5_ACCOUNT_LOGIN", "").strip(),
        account_password=os.environ.get("MT5_ACCOUNT_PASSWORD", "").strip(),
        broker_server=os.environ.get("MT5_BROKER_SERVER", "").strip(),
        symbol_map=parse_symbol_map(os.environ.get("MT5_SYMBOL_MAP_JSON", '{"XAUUSD":"XAUUSD"}')),
        broker_tz_offset_hours=tz_offset,
        poll_interval_ms=poll_ms,
        read_only_acknowledged=ack,
    )
