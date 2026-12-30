"""Strictly read-only MetaTrader 5 terminal adapter for City Trader.

This module intentionally exposes NO order execution or trade modification methods.
Only market data quotes, historical OHLC bars, and symbol specifications are read.
"""

from __future__ import annotations

import logging
import time
from typing import Any, Dict, List, Optional

from config import BridgeConfig

logger = logging.getLogger("mt5_bridge.client")

try:
    import MetaTrader5 as mt5  # type: ignore[import-not-found]
    MT5_IMPORT_ERROR: Optional[str] = None
except Exception as exc:  # pragma: no cover - depends on Windows MT5 installation
    mt5 = None
    MT5_IMPORT_ERROR = str(exc)


TIMEFRAME_NAMES = ("M1", "M5", "M15", "M30", "H1", "H4", "D1")


def broker_epoch_to_utc_sec(broker_ts_sec: int, broker_tz_offset_hours: float) -> int:
    """Convert MT5 server-local epoch seconds to true UTC epoch seconds."""
    return int(round(broker_ts_sec - broker_tz_offset_hours * 3600))


def broker_msc_to_utc_msc(broker_ts_msc: int, broker_tz_offset_hours: float) -> int:
    """Convert MT5 server-local epoch milliseconds to true UTC epoch milliseconds."""
    return int(round(broker_ts_msc - broker_tz_offset_hours * 3600 * 1000))


class ReadOnlyMT5Client:
    """Read-only wrapper around the official MetaTrader5 Python package."""

    def __init__(self, config: BridgeConfig) -> None:
        self._config = config
        self._connected = False
        self._last_error: Optional[str] = MT5_IMPORT_ERROR
        self._last_tick_msc: Optional[int] = None

    def _timeframe_constant(self, timeframe: str) -> int:
        if mt5 is None:
            raise RuntimeError("MetaTrader5 Python package is not installed.")
        mapping = {
            "M1": mt5.TIMEFRAME_M1,
            "M5": mt5.TIMEFRAME_M5,
            "M15": mt5.TIMEFRAME_M15,
            "M30": mt5.TIMEFRAME_M30,
            "H1": mt5.TIMEFRAME_H1,
            "H4": mt5.TIMEFRAME_H4,
            "D1": mt5.TIMEFRAME_D1,
        }
        tf = timeframe.upper()
        if tf not in mapping:
            raise ValueError(f"Unsupported timeframe '{timeframe}'.")
        return int(mapping[tf])

    def connect(self) -> bool:
        if mt5 is None:
            self._connected = False
            self._last_error = f"MetaTrader5 package unavailable: {MT5_IMPORT_ERROR}"
            return False

        kwargs: Dict[str, Any] = {}
        if self._config.terminal_path:
            kwargs["path"] = self._config.terminal_path
        if (
            self._config.account_login
            and self._config.account_password
            and self._config.broker_server
        ):
            kwargs["login"] = int(self._config.account_login)
            kwargs["password"] = self._config.account_password
            kwargs["server"] = self._config.broker_server

        ok = bool(mt5.initialize(**kwargs))
        if not ok:
            self._connected = False
            err = mt5.last_error()
            self._last_error = f"MT5 initialize() failed: {err}"
            logger.warning(self._last_error)
            return False

        # Ensure mapped symbols are selected in Market Watch (read-only visibility).
        for broker_sym in self._config.symbol_map.values():
            mt5.symbol_select(broker_sym, True)

        self._connected = True
        self._last_error = None
        info = mt5.account_info()
        term = mt5.terminal_info()
        logger.info(
            "Connected READ-ONLY to MT5 server=%s company=%s terminal_connected=%s",
            getattr(info, "server", "unknown"),
            getattr(term, "company", "unknown"),
            getattr(term, "connected", False),
        )
        return True

    def disconnect(self) -> None:
        if mt5 is not None and self._connected:
            mt5.shutdown()
        self._connected = False

    def ensure_connected(self) -> None:
        if not self._connected:
            if not self.connect():
                raise RuntimeError(self._last_error or "MT5 terminal is disconnected.")
        term = mt5.terminal_info()
        if term is None or not bool(getattr(term, "connected", False)):
            self._connected = False
            self._last_error = "MT5 terminal lost broker server connectivity."
            raise RuntimeError(self._last_error)

    def resolve_broker_symbol(self, canonical_symbol: str) -> str:
        key = canonical_symbol.strip().upper()
        if key not in self._config.symbol_map:
            raise KeyError(f"Canonical symbol '{key}' is not configured in MT5_SYMBOL_MAP_JSON.")
        return self._config.symbol_map[key]

    def get_health(self) -> Dict[str, Any]:
        if mt5 is None:
            return {
                "connected": False,
                "read_only": True,
                "mt5_package_available": False,
                "broker_server": self._config.broker_server or "UNCONNECTED",
                "terminal_connected": False,
                "last_tick_msc": None,
                "error": self._last_error,
            }

        term = mt5.terminal_info() if self._connected else None
        acct = mt5.account_info() if self._connected else None
        terminal_connected = bool(getattr(term, "connected", False)) if term is not None else False
        mode_map = {0: "DEMO", 1: "CONTEST", 2: "REAL"}
        trade_mode = getattr(acct, "trade_mode", None) if acct is not None else None
        return {
            "connected": self._connected and terminal_connected,
            "read_only": True,
            "mt5_package_available": True,
            "account_mode": mode_map.get(trade_mode, "UNKNOWN"),
            "broker_server": str(getattr(acct, "server", "") or self._config.broker_server or "UNCONNECTED"),
            "terminal_company": str(getattr(term, "company", "") or ""),
            "terminal_connected": terminal_connected,
            "last_tick_msc": self._last_tick_msc,
            "broker_tz_offset_hours": self._config.broker_tz_offset_hours,
            "symbols": list(self._config.symbol_map.keys()),
            "error": self._last_error if not (self._connected and terminal_connected) else None,
        }

    def get_symbol_spec(self, canonical_symbol: str) -> Dict[str, Any]:
        self.ensure_connected()
        canon = canonical_symbol.strip().upper()
        broker_sym = self.resolve_broker_symbol(canon)
        mt5.symbol_select(broker_sym, True)
        info = mt5.symbol_info(broker_sym)
        if info is None:
            raise LookupError(f"MT5 symbol '{broker_sym}' not found: {mt5.last_error()}")
        acct = mt5.account_info()
        broker_server = str(getattr(acct, "server", "") or self._config.broker_server)
        return {
            "canonicalSymbol": canon,
            "brokerSymbol": broker_sym,
            "brokerServer": broker_server,
            "provider": "MT5_BRIDGE",
            "description": str(info.description or broker_sym),
            "category": "METALS" if canon.startswith("XAU") or canon.startswith("XAG") else "FOREX",
            "baseCurrency": str(info.currency_base or canon[:3]),
            "quoteCurrency": str(info.currency_profit or canon[3:6] or "USD"),
            "digits": int(info.digits),
            "point": str(info.point),
            "tickSize": str(info.trade_tick_size),
            "tickValue": str(info.trade_tick_value),
            "contractSize": str(info.trade_contract_size),
            "minLot": str(info.volume_min),
            "maxLot": str(info.volume_max),
            "lotStep": str(info.volume_step),
            "stopsLevelPoints": int(info.trade_stops_level),
            "freezeLevelPoints": int(info.trade_freeze_level),
            "defaultSpreadPoints": str(info.spread),
            "commissionPerLot": "0",
            "priceBasis": "BID",
            "isMockSpec": False,
            "isEnabled": True,
            "minEntitlementTier": "AUTHENTICATED",
            "tradingSessions": {
                "timezone": "Etc/GMT-2" if self._config.broker_tz_offset_hours == 2 else "UTC",
                "dailyRolloverHour": 0,
                "weeklyCloseDayUtc": 5,
                "weeklyCloseHourUtc": 22,
                "weeklyOpenDayUtc": 0,
                "weeklyOpenHourUtc": 22,
                "dailyBreakStartHourUtc": 22,
                "dailyBreakEndHourUtc": 23,
            },
        }

    def get_symbols(self) -> List[Dict[str, Any]]:
        return [self.get_symbol_spec(canon) for canon in self._config.symbol_map]

    def get_latest_tick(self, canonical_symbol: str) -> Dict[str, Any]:
        self.ensure_connected()
        canon = canonical_symbol.strip().upper()
        broker_sym = self.resolve_broker_symbol(canon)
        tick = mt5.symbol_info_tick(broker_sym)
        if tick is None:
            raise LookupError(f"No tick available for '{broker_sym}': {mt5.last_error()}")
        info = mt5.symbol_info(broker_sym)
        digits = int(info.digits) if info is not None else 2
        raw_msc = int(getattr(tick, "time_msc", 0) or int(tick.time) * 1000)
        utc_msc = broker_msc_to_utc_msc(raw_msc, self._config.broker_tz_offset_hours)
        bid = round(float(tick.bid), digits)
        ask = round(float(tick.ask), digits)
        self._last_tick_msc = utc_msc
        return {
            "symbol": canon,
            "brokerSymbol": broker_sym,
            "bid": bid,
            "ask": ask,
            "last": round(float(getattr(tick, "last", 0) or bid), digits),
            "digits": digits,
            "spread": round(ask - bid, digits),
            "time_msc": utc_msc,
            "broker_time_msc": raw_msc,
            "volume": float(getattr(tick, "volume", 0) or 0),
            "source": "MT5_BRIDGE",
            "captured_at_msc": int(time.time() * 1000),
        }

    def get_candles(self, canonical_symbol: str, timeframe: str, limit: int = 500) -> List[Dict[str, Any]]:
        self.ensure_connected()
        canon = canonical_symbol.strip().upper()
        broker_sym = self.resolve_broker_symbol(canon)
        tf_const = self._timeframe_constant(timeframe)
        safe_limit = max(1, min(int(limit), 2000))
        rates = mt5.copy_rates_from_pos(broker_sym, tf_const, 0, safe_limit)
        if rates is None:
            raise LookupError(f"copy_rates_from_pos failed for '{broker_sym}' {timeframe}: {mt5.last_error()}")
        info = mt5.symbol_info(broker_sym)
        digits = int(info.digits) if info is not None else 2

        bars: List[Dict[str, Any]] = []
        last_idx = len(rates) - 1
        for idx, row in enumerate(rates):
            broker_sec = int(row["time"])
            bars.append(
                {
                    "time": broker_epoch_to_utc_sec(broker_sec, self._config.broker_tz_offset_hours),
                    "open": round(float(row["open"]), digits),
                    "high": round(float(row["high"]), digits),
                    "low": round(float(row["low"]), digits),
                    "close": round(float(row["close"]), digits),
                    "volume": int(row["tick_volume"]),
                    "isClosed": idx < last_idx,
                }
            )
        return bars
