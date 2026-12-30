"""FastAPI read-only MT5 Market Data Bridge for City Trader (Windows VPS/Local).

Exposes ONLY read-only market data endpoints (NO trade/order endpoints):
  - GET  /health
  - GET  /symbols
  - GET  /symbols/{symbol}
  - GET  /quotes/{symbol}
  - GET  /candles/{symbol}?timeframe=M5&limit=500
  - WS   /ws/ticks?symbols=XAUUSD
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Dict

from fastapi import Depends, FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect

from config import load_config
from mt5_client import ReadOnlyMT5Client
from security import ReplayGuard, verify_signature

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("mt5_bridge.main")

CONFIG = load_config()
MT5_CLIENT = ReadOnlyMT5Client(CONFIG)
REPLAY_GUARD = ReplayGuard()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if not CONFIG.hmac_secret or len(CONFIG.hmac_secret) < 16:
        logger.error("MT5_BRIDGE_HMAC_SECRET is missing or < 16 chars. Protected endpoints will reject all calls.")
    if not CONFIG.read_only_acknowledged:
        logger.warning("MT5_READ_ONLY_ACKNOWLEDGED is false. Bridge still operates strictly read-only.")
    MT5_CLIENT.connect()
    try:
        yield
    finally:
        MT5_CLIENT.disconnect()


app = FastAPI(
    title="City Trader Read-Only MT5 Market Data Bridge",
    version="1.0.0",
    description="Read-only bridge streaming real MT5 quotes, symbol specs, and OHLC candles to NestJS. Trade execution endpoints do NOT exist.",
    lifespan=lifespan,
)


def require_hmac(request: Request) -> None:
    path = request.url.path
    if request.url.query:
        path = f"{path}?{request.url.query}"
    ok, msg = verify_signature(
        CONFIG.hmac_secret,
        request.method,
        path,
        request.headers.get("x-bridge-timestamp"),
        request.headers.get("x-bridge-signature"),
        nonce=request.headers.get("x-bridge-nonce"),
        replay_guard=REPLAY_GUARD,
    )
    if not ok:
        raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": msg})


@app.get("/health")
def health():
    return MT5_CLIENT.get_health()


@app.get("/symbols", dependencies=[Depends(require_hmac)])
def list_symbols():
    try:
        return {"symbols": MT5_CLIENT.get_symbols()}
    except Exception as exc:
        raise HTTPException(status_code=503, detail={"code": "MT5_UNAVAILABLE", "message": str(exc)}) from exc


@app.get("/symbols/{symbol}", dependencies=[Depends(require_hmac)])
def get_symbol(symbol: str):
    try:
        return {"symbol": MT5_CLIENT.get_symbol_spec(symbol)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"code": "INVALID_SYMBOL", "message": str(exc)}) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail={"code": "MT5_UNAVAILABLE", "message": str(exc)}) from exc


@app.get("/quotes/{symbol}", dependencies=[Depends(require_hmac)])
def get_quote(symbol: str):
    try:
        return {"quote": MT5_CLIENT.get_latest_tick(symbol)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"code": "INVALID_SYMBOL", "message": str(exc)}) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail={"code": "MT5_UNAVAILABLE", "message": str(exc)}) from exc


@app.get("/candles/{symbol}", dependencies=[Depends(require_hmac)])
def get_candles(
    symbol: str,
    timeframe: str = Query(default="M5"),
    limit: int = Query(default=500, ge=1, le=2000),
):
    try:
        return {"candles": MT5_CLIENT.get_candles(symbol, timeframe, limit)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail={"code": "INVALID_TIMEFRAME", "message": str(exc)}) from exc
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"code": "INVALID_SYMBOL", "message": str(exc)}) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail={"code": "MT5_UNAVAILABLE", "message": str(exc)}) from exc


@app.websocket("/ws/ticks")
async def stream_ticks(ws: WebSocket):
    raw_path = ws.url.path
    ts = ws.headers.get("x-bridge-timestamp") or ws.query_params.get("ts")
    sig = ws.headers.get("x-bridge-signature") or ws.query_params.get("sig")
    nonce = ws.headers.get("x-bridge-nonce") or ws.query_params.get("nonce")
    ok, msg = verify_signature(
        CONFIG.hmac_secret,
        "GET",
        raw_path,
        ts,
        sig,
        nonce=nonce,
        replay_guard=REPLAY_GUARD,
    )
    if not ok:
        await ws.close(code=4401, reason=msg[:120])
        return

    await ws.accept()
    raw_symbols = ws.query_params.get("symbols", ",".join(CONFIG.symbol_map.keys()))
    symbols = [s.strip().upper() for s in raw_symbols.split(",") if s.strip() in CONFIG.symbol_map]
    last_seen: Dict[str, tuple[int, float, float]] = {}

    logger.info("NestJS WebSocket subscribed to MT5 tick stream symbols=%s", symbols)
    try:
        while True:
            for sym in symbols:
                try:
                    tick = MT5_CLIENT.get_latest_tick(sym)
                    fp = (int(tick["time_msc"]), float(tick["bid"]), float(tick["ask"]))
                    if last_seen.get(sym) != fp:
                        last_seen[sym] = fp
                        await ws.send_json({"type": "tick", "tick": tick})
                except Exception as exc:
                    await ws.send_json(
                        {"type": "status", "connected": False, "symbol": sym, "message": str(exc)}
                    )
            await asyncio.sleep(CONFIG.poll_interval_ms / 1000.0)
    except WebSocketDisconnect:
        logger.info("NestJS WebSocket disconnected from MT5 tick stream.")
