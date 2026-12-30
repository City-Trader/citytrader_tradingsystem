//+------------------------------------------------------------------+
//| PendingOrderManager.mqh — Serialize active MT5 pending orders    |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_PENDING_ORDER_MANAGER_MQH
#define CITYTRADER_PENDING_ORDER_MANAGER_MQH

#include "JsonSerializer.mqh"

string CT_OrderTypeToStr(const long otype)
{
   if(otype == ORDER_TYPE_BUY_LIMIT) return "BUY_LIMIT";
   if(otype == ORDER_TYPE_SELL_LIMIT) return "SELL_LIMIT";
   if(otype == ORDER_TYPE_BUY_STOP) return "BUY_STOP";
   if(otype == ORDER_TYPE_SELL_STOP) return "SELL_STOP";
   if(otype == ORDER_TYPE_BUY_STOP_LIMIT) return "BUY_STOP_LIMIT";
   if(otype == ORDER_TYPE_SELL_STOP_LIMIT) return "SELL_STOP_LIMIT";
   return "";
}

string CT_BuildPendingOrdersJsonArray()
{
   string arr = "[";
   int total = OrdersTotal();
   int written = 0;
   for(int i = 0; i < total; i++)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0) continue;
      if(!OrderSelect(ticket)) continue;

      long otype = OrderGetInteger(ORDER_TYPE);
      string typeStr = CT_OrderTypeToStr(otype);
      if(typeStr == "") continue;

      string sym = OrderGetString(ORDER_SYMBOL);
      double vol = OrderGetDouble(ORDER_VOLUME_CURRENT);
      double price = OrderGetDouble(ORDER_PRICE_OPEN);
      double sl = OrderGetDouble(ORDER_SL);
      double tp = OrderGetDouble(ORDER_TP);
      string comment = OrderGetString(ORDER_COMMENT);
      datetime placed = (datetime)OrderGetInteger(ORDER_TIME_SETUP);
      datetime exp = (datetime)OrderGetInteger(ORDER_TIME_EXPIRATION);
      int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      if(digits <= 0) digits = 2;

      string slStr = (sl > 0.0) ? ("\"" + DoubleToString(sl, digits) + "\"") : "null";
      string tpStr = (tp > 0.0) ? ("\"" + DoubleToString(tp, digits) + "\"") : "null";
      string expStr = (exp > 0) ? ("\"" + CT_IsoUtcNow(exp) + "\"") : "null";

      if(written > 0) arr += ",";
      arr += StringFormat(
         "{\"orderTicket\":\"%I64u\",\"symbol\":\"%s\",\"orderType\":\"%s\",\"volume\":\"%.2f\",\"price\":\"%.*f\",\"stopLoss\":%s,\"takeProfit\":%s,\"comment\":\"%s\",\"placedAtUtc\":\"%s\",\"expiresAtUtc\":%s}",
         ticket,
         CT_JsonEscape(sym),
         typeStr,
         vol,
         digits, price,
         slStr, tpStr,
         CT_JsonEscape(comment),
         CT_IsoUtcNow(placed),
         expStr
      );
      written++;
   }
   arr += "]";
   return arr;
}

#endif
