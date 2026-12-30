//+------------------------------------------------------------------+
//| Heartbeat.mqh — Periodic heartbeat & snapshot sync               |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_HEARTBEAT_MQH
#define CITYTRADER_HEARTBEAT_MQH

#include "AccountInfo.mqh"
#include "ConnectionManager.mqh"
#include "JsonSerializer.mqh"
#include "PendingOrderManager.mqh"
#include "PositionManager.mqh"
#include "SymbolSpecification.mqh"

bool CT_SendHeartbeat(const string baseUrl,
                      const string eaToken,
                      const string signingSecret,
                      const string brokerSymbol,
                      const int timeoutMs,
                      string &errOut)
{
   int digits = (int)SymbolInfoInteger(brokerSymbol, SYMBOL_DIGITS);
   if(digits <= 0) digits = 2;
   double bid = SymbolInfoDouble(brokerSymbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(brokerSymbol, SYMBOL_ASK);
   long spreadPts = SymbolInfoInteger(brokerSymbol, SYMBOL_SPREAD);
   long tradeMode = SymbolInfoInteger(brokerSymbol, SYMBOL_TRADE_MODE);
   bool marketOpen = (tradeMode != SYMBOL_TRADE_MODE_DISABLED && bid > 0.0 && ask > 0.0);

   string body = StringFormat(
      "{\"accountLogin\":\"%s\",\"brokerServer\":\"%s\",\"mt5TradeMode\":\"%s\",\"bid\":\"%.*f\",\"ask\":\"%.*f\",\"spreadPoints\":\"%I64d\",\"marketOpen\":%s}",
      CT_JsonEscape(CT_GetAccountLoginString()),
      CT_JsonEscape(CT_GetAccountServerString()),
      CT_GetTradeModeString(),
      digits, bid,
      digits, ask,
      spreadPts,
      marketOpen ? "true" : "false"
   );

   int httpCode = -1;
   string resp = "";
   return CT_SendHttp(baseUrl, "POST", "/api/v1/ea-bridge/heartbeat", body, eaToken, signingSecret, timeoutMs, httpCode, resp, errOut);
}

bool CT_SendFullSync(const string baseUrl,
                     const string eaToken,
                     const string signingSecret,
                     const string brokerSymbol,
                     const int timeoutMs,
                     string &errOut)
{
   string fields = CT_GetAccountSnapshotFieldsJson();
   string spec = CT_BuildSymbolSpecJson(brokerSymbol);
   string posArr = CT_BuildPositionsJsonArray();
   string ordArr = CT_BuildPendingOrdersJsonArray();

   string body = "{" + fields + ",\"symbolSpec\":" + spec + ",\"positions\":" + posArr + ",\"pendingOrders\":" + ordArr + "}";
   int httpCode = -1;
   string resp = "";
   return CT_SendHttp(baseUrl, "POST", "/api/v1/ea-bridge/sync", body, eaToken, signingSecret, timeoutMs, httpCode, resp, errOut);
}

#endif
