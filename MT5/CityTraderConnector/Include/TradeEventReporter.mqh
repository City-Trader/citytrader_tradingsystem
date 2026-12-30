//+------------------------------------------------------------------+
//| TradeEventReporter.mqh — Ack & execution result reporting        |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_TRADE_EVENT_REPORTER_MQH
#define CITYTRADER_TRADE_EVENT_REPORTER_MQH

#include "ConnectionManager.mqh"
#include "JsonSerializer.mqh"
#include "OrderExecutor.mqh"

bool CT_ReportAck(const string baseUrl,
                  const string eaToken,
                  const string signingSecret,
                  const string commandId,
                  const int timeoutMs,
                  string &errOut)
{
   string path = "/api/v1/ea-bridge/commands/" + commandId + "/ack";
   string body = "{\"message\":\"Received by CityTraderConnector EA.\"}";
   int httpCode = -1;
   string resp = "";
   return CT_SendHttp(baseUrl, "POST", path, body, eaToken, signingSecret, timeoutMs, httpCode, resp, errOut);
}

bool CT_ReportResult(const string baseUrl,
                     const string eaToken,
                     const string signingSecret,
                     const string commandId,
                     const string brokerSymbol,
                     const CT_ExecResult &res,
                     const int timeoutMs,
                     string &errOut)
{
   string path = "/api/v1/ea-bridge/commands/" + commandId + "/result";
   int digits = (int)SymbolInfoInteger(brokerSymbol, SYMBOL_DIGITS);
   if(digits <= 0) digits = 2;
   string ordStr = (res.orderTicket > 0) ? ("\"" + StringFormat("%I64u", res.orderTicket) + "\"") : "null";
   string dealStr = (res.dealTicket > 0) ? ("\"" + StringFormat("%I64u", res.dealTicket) + "\"") : "null";
   string posStr = (res.positionTicket > 0) ? ("\"" + StringFormat("%I64u", res.positionTicket) + "\"") : "null";
   string priceStr = (res.executionPrice > 0.0) ? ("\"" + DoubleToString(res.executionPrice, digits) + "\"") : "null";
   string remStr = (res.remainingVolume >= 0.0) ? ("\"" + DoubleToString(res.remainingVolume, 2) + "\"") : "null";

   string body = StringFormat(
      "{\"status\":\"%s\",\"brokerRetcode\":%I64d,\"brokerMessage\":\"%s\",\"orderTicket\":%s,\"dealTicket\":%s,\"positionTicket\":%s,\"executionPrice\":%s,\"remainingVolume\":%s}",
      CT_JsonEscape(res.status),
      res.retcode,
      CT_JsonEscape(res.message),
      ordStr,
      dealStr,
      posStr,
      priceStr,
      remStr
   );

   int httpCode = -1;
   string resp = "";
   return CT_SendHttp(baseUrl, "POST", path, body, eaToken, signingSecret, timeoutMs, httpCode, resp, errOut);
}

#endif
