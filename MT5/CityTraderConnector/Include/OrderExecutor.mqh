//+------------------------------------------------------------------+
//| OrderExecutor.mqh — DEMO-only native MQL5 OrderSend executor     |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_ORDER_EXECUTOR_MQH
#define CITYTRADER_ORDER_EXECUTOR_MQH

#include "AccountInfo.mqh"
#include "JsonSerializer.mqh"
#include "SymbolSpecification.mqh"

struct CT_ExecResult
{
   string status;
   long   retcode;
   string message;
   ulong  orderTicket;
   ulong  dealTicket;
   ulong  positionTicket;
   double executionPrice;
   double remainingVolume;
};

ENUM_ORDER_TYPE CT_ParsePendingOrderType(const string s)
{
   if(s == "BUY_LIMIT") return ORDER_TYPE_BUY_LIMIT;
   if(s == "SELL_LIMIT") return ORDER_TYPE_SELL_LIMIT;
   if(s == "BUY_STOP") return ORDER_TYPE_BUY_STOP;
   if(s == "SELL_STOP") return ORDER_TYPE_SELL_STOP;
   if(s == "BUY_STOP_LIMIT") return ORDER_TYPE_BUY_STOP_LIMIT;
   if(s == "SELL_STOP_LIMIT") return ORDER_TYPE_SELL_STOP_LIMIT;
   return ORDER_TYPE_BUY;
}

string CT_MapRetcodeToStatus(const uint retcode, const bool isPendingOrModify)
{
   if(retcode == TRADE_RETCODE_DONE)
      return isPendingOrModify ? "ACCEPTED" : "FILLED";
   if(retcode == TRADE_RETCODE_PLACED)
      return "ACCEPTED";
   if(retcode == TRADE_RETCODE_DONE_PARTIAL)
      return "PARTIALLY_FILLED";
   if(retcode == TRADE_RETCODE_TIMEOUT || retcode == TRADE_RETCODE_CONNECTION)
      return "UNKNOWN";
   return "REJECTED";
}

void CT_ExecuteCommand(const string commandId,
                       const string commandType,
                       const string brokerSymbol,
                       const string side,
                       const string orderTypeStr,
                       const double volume,
                       const double reqPrice,
                       const double sl,
                       const double tp,
                       const ulong deviation,
                       const ulong posTicket,
                       const ulong ordTicket,
                       CT_ExecResult &outRes)
{
   outRes.status = "REJECTED";
   outRes.retcode = -1;
   outRes.message = "";
   outRes.orderTicket = 0;
   outRes.dealTicket = 0;
   outRes.positionTicket = posTicket;
   outRes.executionPrice = 0.0;
   outRes.remainingVolume = 0.0;

   // Final hard DEMO guard right before OrderSend()
   if(!CT_IsVerifiedDemoAccount())
   {
      outRes.message = "BLOCKED: Non-DEMO account detected before OrderSend().";
      return;
   }

   if(!CT_ValidateBrokerSymbol(brokerSymbol))
   {
      outRes.message = "Broker symbol unavailable: " + brokerSymbol;
      return;
   }

   int digits = (int)SymbolInfoInteger(brokerSymbol, SYMBOL_DIGITS);
   if(digits <= 0) digits = 2;

   MqlTradeRequest req;
   MqlTradeResult res;
   ZeroMemory(req);
   ZeroMemory(res);

   req.comment = "CT:" + StringSubstr(commandId, 0, 12);
   bool isPendingOrModify = false;

   if(commandType == "OPEN_MARKET")
   {
      req.action = TRADE_ACTION_DEAL;
      req.symbol = brokerSymbol;
      req.volume = volume;
      req.type = (side == "SELL") ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
      req.price = (req.type == ORDER_TYPE_BUY)
                  ? SymbolInfoDouble(brokerSymbol, SYMBOL_ASK)
                  : SymbolInfoDouble(brokerSymbol, SYMBOL_BID);
      req.sl = (sl > 0.0) ? NormalizeDouble(sl, digits) : 0.0;
      req.tp = (tp > 0.0) ? NormalizeDouble(tp, digits) : 0.0;
      req.deviation = deviation;
      req.type_filling = CT_ResolveFillingMode(brokerSymbol);
   }
   else if(commandType == "PLACE_PENDING")
   {
      isPendingOrModify = true;
      req.action = TRADE_ACTION_PENDING;
      req.symbol = brokerSymbol;
      req.volume = volume;
      req.type = CT_ParsePendingOrderType(orderTypeStr);
      req.price = NormalizeDouble(reqPrice, digits);
      req.sl = (sl > 0.0) ? NormalizeDouble(sl, digits) : 0.0;
      req.tp = (tp > 0.0) ? NormalizeDouble(tp, digits) : 0.0;
      req.type_time = ORDER_TIME_GTC;
      req.type_filling = CT_ResolveFillingMode(brokerSymbol);
   }
   else if(commandType == "CANCEL_PENDING")
   {
      isPendingOrModify = true;
      req.action = TRADE_ACTION_REMOVE;
      req.order = ordTicket;
   }
   else if(commandType == "MODIFY_PENDING")
   {
      isPendingOrModify = true;
      req.action = TRADE_ACTION_MODIFY;
      req.order = ordTicket;
      req.price = NormalizeDouble(reqPrice, digits);
      req.sl = (sl > 0.0) ? NormalizeDouble(sl, digits) : 0.0;
      req.tp = (tp > 0.0) ? NormalizeDouble(tp, digits) : 0.0;
      req.type_time = ORDER_TIME_GTC;
   }
   else if(commandType == "MODIFY_POSITION")
   {
      isPendingOrModify = true;
      if(!PositionSelectByTicket(posTicket))
      {
         outRes.message = "Position ticket not found.";
         return;
      }
      req.action = TRADE_ACTION_SLTP;
      req.position = posTicket;
      req.symbol = PositionGetString(POSITION_SYMBOL);
      req.sl = (sl > 0.0) ? NormalizeDouble(sl, digits) : 0.0;
      req.tp = (tp > 0.0) ? NormalizeDouble(tp, digits) : 0.0;
   }
   else if(commandType == "CLOSE_POSITION" || commandType == "PARTIAL_CLOSE_POSITION")
   {
      if(!PositionSelectByTicket(posTicket))
      {
         outRes.message = "Position ticket not found.";
         return;
      }
      long ptype = PositionGetInteger(POSITION_TYPE);
      double curVol = PositionGetDouble(POSITION_VOLUME);
      double closeVol = (commandType == "PARTIAL_CLOSE_POSITION" && volume > 0.0 && volume < curVol)
                        ? volume : curVol;
      string sym = PositionGetString(POSITION_SYMBOL);
      req.action = TRADE_ACTION_DEAL;
      req.position = posTicket;
      req.symbol = sym;
      req.volume = closeVol;
      req.type = (ptype == POSITION_TYPE_BUY) ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
      req.price = (req.type == ORDER_TYPE_BUY)
                  ? SymbolInfoDouble(sym, SYMBOL_ASK)
                  : SymbolInfoDouble(sym, SYMBOL_BID);
      req.deviation = deviation;
      req.type_filling = CT_ResolveFillingMode(sym);
      outRes.remainingVolume = MathMax(0.0, curVol - closeVol);
   }
   else
   {
      outRes.message = "Unsupported commandType: " + commandType;
      return;
   }

   bool ok = OrderSend(req, res);
   outRes.retcode = (long)res.retcode;
   outRes.orderTicket = res.order;
   outRes.dealTicket = res.deal;
   outRes.executionPrice = res.price;
   outRes.message = res.comment;

   if(!ok && res.retcode == 0)
   {
      outRes.status = "UNKNOWN";
      outRes.message = "OrderSend returned false with retcode=0 (err=" + IntegerToString(GetLastError()) + ").";
      return;
   }

   outRes.status = CT_MapRetcodeToStatus(res.retcode, isPendingOrModify);
   if(commandType == "CANCEL_PENDING" && res.retcode == TRADE_RETCODE_DONE)
      outRes.status = "CANCELLED";
}

#endif
