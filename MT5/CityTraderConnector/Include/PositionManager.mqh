//+------------------------------------------------------------------+
//| PositionManager.mqh & PendingOrderManager.mqh helpers            |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_POSITION_MANAGER_MQH
#define CITYTRADER_POSITION_MANAGER_MQH

#include "JsonSerializer.mqh"

string CT_BuildPositionsJsonArray()
{
   string arr = "[";
   int total = PositionsTotal();
   int written = 0;
   for(int i = 0; i < total; i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!PositionSelectByTicket(ticket)) continue;

      string sym = PositionGetString(POSITION_SYMBOL);
      long ptype = PositionGetInteger(POSITION_TYPE);
      string side = (ptype == POSITION_TYPE_SELL) ? "SELL" : "BUY";
      double vol = PositionGetDouble(POSITION_VOLUME);
      double openPrice = PositionGetDouble(POSITION_PRICE_OPEN);
      double curPrice = PositionGetDouble(POSITION_PRICE_CURRENT);
      double sl = PositionGetDouble(POSITION_SL);
      double tp = PositionGetDouble(POSITION_TP);
      double swap = PositionGetDouble(POSITION_SWAP);
      double profit = PositionGetDouble(POSITION_PROFIT);
      long magic = PositionGetInteger(POSITION_MAGIC);
      string comment = PositionGetString(POSITION_COMMENT);
      datetime openedAt = (datetime)PositionGetInteger(POSITION_TIME);
      int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      if(digits <= 0) digits = 2;

      string slStr = (sl > 0.0) ? ("\"" + DoubleToString(sl, digits) + "\"") : "null";
      string tpStr = (tp > 0.0) ? ("\"" + DoubleToString(tp, digits) + "\"") : "null";

      if(written > 0) arr += ",";
      arr += StringFormat(
         "{\"positionTicket\":\"%I64u\",\"symbol\":\"%s\",\"side\":\"%s\",\"volume\":\"%.2f\",\"openPrice\":\"%.*f\",\"currentPrice\":\"%.*f\",\"stopLoss\":%s,\"takeProfit\":%s,\"swap\":\"%.2f\",\"commission\":\"0.00\",\"profit\":\"%.2f\",\"magicNumber\":\"%I64d\",\"comment\":\"%s\",\"openedAtUtc\":\"%s\"}",
         ticket,
         CT_JsonEscape(sym),
         side,
         vol,
         digits, openPrice,
         digits, curPrice,
         slStr, tpStr,
         swap,
         profit,
         magic,
         CT_JsonEscape(comment),
         CT_IsoUtcNow(openedAt)
      );
      written++;
   }
   arr += "]";
   return arr;
}

#endif
