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
      return;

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
   CT_ReportAck(baseUrl, eaToken, signingSecret, commandId, timeoutMs, err);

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

   CT_ReportResult(baseUrl, eaToken, signingSecret, commandId, brokerSymbol, execRes, timeoutMs, err);
   CT_SendFullSync(baseUrl, eaToken, signingSecret, configuredBrokerSymbol, timeoutMs, err);
}

#endif
