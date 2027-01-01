//+------------------------------------------------------------------+
//| CommandPolling.mqh — Poll, ack, execute, report, resync          |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_COMMAND_POLLING_MQH
#define CITYTRADER_COMMAND_POLLING_MQH

#include "ConnectionManager.mqh"
#include "Heartbeat.mqh"
#include "JsonSerializer.mqh"
#include "OrderExecutor.mqh"
#include "Reconciliation.mqh"
#include "TradeEventReporter.mqh"

int g_lastPollErrCode = 0;
datetime g_lastPollErrLogAt = 0;

void CT_PollAndProcessCommands(const string baseUrl,
                               const string eaToken,
                               const string signingSecret,
                               const string configuredBrokerSymbol,
                               const int timeoutMs)
{
   int httpCode = -1;
   string resp = "";
   string err = "";
   if(!CT_SendHttp(baseUrl, "GET", "/api/v1/ea-bridge/commands/poll?limit=1", "", eaToken, signingSecret, timeoutMs, httpCode, resp, err))
   {
      datetime now = TimeGMT();
      if(httpCode != g_lastPollErrCode || (now - g_lastPollErrLogAt) >= 30)
      {
         string safeResp = (StringLen(resp) > 200) ? StringSubstr(resp, 0, 200) : resp;
         Print("CityTraderConnector poll warning: http=", httpCode, " err=", err, " body=", safeResp);
         g_lastPollErrCode = httpCode;
         g_lastPollErrLogAt = now;
      }
      return;
   }
   g_lastPollErrCode = 0;

   string commandId = CT_JsonGetString(resp, "commandId");
   if(commandId == "") return;
   if(!CT_LoadSeenCommands())
   {
      Print("CityTraderConnector BLOCKED: Dedup storage unavailable/corrupted; refusing commandId=", commandId);
      return;
   }
   if(CT_HasSeenCommand(commandId)) return;

   string expiresAt = CT_JsonGetString(resp, "expiresAt");
   if(expiresAt != "" && CT_IsoUtcNow() >= expiresAt)
   {
      Print("CityTraderConnector SKIPPED expired commandId=", commandId);
      CT_MarkCommandSeen(commandId);
      return;
   }

   // Persist BEFORE ack and OrderSend() — fail closed if persistence fails (at-most-once safety).
   if(!CT_MarkCommandSeen(commandId))
   {
      Print("CityTraderConnector BLOCKED: Could not persist command dedup marker; aborting before OrderSend().");
      return;
   }
   string ackErr = "";
   if(!CT_ReportAck(baseUrl, eaToken, signingSecret, commandId, timeoutMs, ackErr))
      Print("CityTraderConnector ack warning: commandId=", commandId, " err=", ackErr);

   string commandType = CT_JsonGetString(resp, "commandType");
   string brokerSymbol = CT_JsonGetString(resp, "brokerSymbol");
   if(brokerSymbol == "") brokerSymbol = configuredBrokerSymbol;
   if(StringCompare(brokerSymbol, configuredBrokerSymbol, false) != 0)
   {
      Print("CityTraderConnector BLOCKED: Command brokerSymbol mismatch (", brokerSymbol, " != ", configuredBrokerSymbol, ").");
      return;
   }
   string side = CT_JsonGetString(resp, "side");
   string orderTypeStr = CT_JsonGetString(resp, "orderType");
   double vol = StringToDouble(CT_JsonGetString(resp, "volume"));
   double reqPrice = StringToDouble(CT_JsonGetString(resp, "requestedPrice"));
   double sl = StringToDouble(CT_JsonGetString(resp, "stopLoss"));
   double tp = StringToDouble(CT_JsonGetString(resp, "takeProfit"));
   ulong deviation = (ulong)StringToInteger(CT_JsonGetString(resp, "deviationPoints"));
   ulong posTicket = (ulong)StringToInteger(CT_JsonGetString(resp, "positionTicket"));
   ulong ordTicket = (ulong)StringToInteger(CT_JsonGetString(resp, "orderTicket"));

   CT_ExecResult execRes;
   CT_ExecuteCommand(commandId, commandType, brokerSymbol, side, orderTypeStr,
                     vol, reqPrice, sl, tp, deviation, posTicket, ordTicket, execRes);
   Print("CityTraderConnector executed commandId=", commandId,
         " type=", commandType,
         " status=", execRes.status,
         " retcode=", execRes.retcode,
         " order=", execRes.orderTicket,
         " deal=", execRes.dealTicket);

   string resErr = "";
   if(!CT_ReportResult(baseUrl, eaToken, signingSecret, commandId, brokerSymbol, execRes, timeoutMs, resErr))
      Print("CityTraderConnector result report warning: commandId=", commandId, " err=", resErr);
   CT_SendFullSync(baseUrl, eaToken, signingSecret, configuredBrokerSymbol, timeoutMs, err);
}

#endif
