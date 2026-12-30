//+------------------------------------------------------------------+
//| SymbolSpecification.mqh — XAUUSD broker symbol spec & validation |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_SYMBOL_SPEC_MQH
#define CITYTRADER_SYMBOL_SPEC_MQH

#include "JsonSerializer.mqh"

string CT_SymbolTradeModeStr(const long mode)
{
   if(mode == SYMBOL_TRADE_MODE_FULL) return "FULL";
   if(mode == SYMBOL_TRADE_MODE_LONGONLY) return "LONGONLY";
   if(mode == SYMBOL_TRADE_MODE_SHORTONLY) return "SHORTONLY";
   if(mode == SYMBOL_TRADE_MODE_CLOSEONLY) return "CLOSEONLY";
   return "DISABLED";
}

string CT_SymbolExecModeStr(const long mode)
{
   if(mode == SYMBOL_TRADE_EXECUTION_INSTANT) return "INSTANT";
   if(mode == SYMBOL_TRADE_EXECUTION_REQUEST) return "REQUEST";
   if(mode == SYMBOL_TRADE_EXECUTION_MARKET) return "MARKET";
   if(mode == SYMBOL_TRADE_EXECUTION_EXCHANGE) return "EXCHANGE";
   return "UNKNOWN";
}

ENUM_ORDER_TYPE_FILLING CT_ResolveFillingMode(const string brokerSymbol)
{
   long filling = SymbolInfoInteger(brokerSymbol, SYMBOL_FILLING_MODE);
   if((filling & SYMBOL_FILLING_FOK) == SYMBOL_FILLING_FOK) return ORDER_FILLING_FOK;
   if((filling & SYMBOL_FILLING_IOC) == SYMBOL_FILLING_IOC) return ORDER_FILLING_IOC;
   return ORDER_FILLING_RETURN;
}

string CT_SymbolFillingModeStr(const string brokerSymbol)
{
   ENUM_ORDER_TYPE_FILLING f = CT_ResolveFillingMode(brokerSymbol);
   if(f == ORDER_FILLING_FOK) return "FOK";
   if(f == ORDER_FILLING_IOC) return "IOC";
   return "RETURN";
}

bool CT_ValidateBrokerSymbol(const string brokerSymbol)
{
   if(StringLen(brokerSymbol) < 3) return false;
   if(!SymbolInfoInteger(brokerSymbol, SYMBOL_EXIST))
      SymbolSelect(brokerSymbol, true);
   return SymbolSelect(brokerSymbol, true);
}

string CT_BuildSymbolSpecJson(const string brokerSymbol)
{
   int digits = (int)SymbolInfoInteger(brokerSymbol, SYMBOL_DIGITS);
   double point = SymbolInfoDouble(brokerSymbol, SYMBOL_POINT);
   double tickSize = SymbolInfoDouble(brokerSymbol, SYMBOL_TRADE_TICK_SIZE);
   double tickValue = SymbolInfoDouble(brokerSymbol, SYMBOL_TRADE_TICK_VALUE);
   double minVol = SymbolInfoDouble(brokerSymbol, SYMBOL_VOLUME_MIN);
   double maxVol = SymbolInfoDouble(brokerSymbol, SYMBOL_VOLUME_MAX);
   double volStep = SymbolInfoDouble(brokerSymbol, SYMBOL_VOLUME_STEP);
   long stopsLvl = SymbolInfoInteger(brokerSymbol, SYMBOL_TRADE_STOPS_LEVEL);
   long freezeLvl = SymbolInfoInteger(brokerSymbol, SYMBOL_TRADE_FREEZE_LEVEL);
   double contractSize = SymbolInfoDouble(brokerSymbol, SYMBOL_TRADE_CONTRACT_SIZE);
   long tradeMode = SymbolInfoInteger(brokerSymbol, SYMBOL_TRADE_MODE);
   long execMode = SymbolInfoInteger(brokerSymbol, SYMBOL_TRADE_EXEMODE);
   double bid = SymbolInfoDouble(brokerSymbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(brokerSymbol, SYMBOL_ASK);
   long spreadPts = SymbolInfoInteger(brokerSymbol, SYMBOL_SPREAD);
   bool marketOpen = (tradeMode != SYMBOL_TRADE_MODE_DISABLED && bid > 0.0 && ask > 0.0);

   return StringFormat(
      "{\"canonicalSymbol\":\"XAUUSD\",\"brokerSymbol\":\"%s\",\"digits\":%d,\"point\":\"%.*f\",\"tickSize\":\"%.*f\",\"tickValue\":\"%.6f\",\"minVolume\":\"%.2f\",\"maxVolume\":\"%.2f\",\"volumeStep\":\"%.2f\",\"stopsLevel\":%I64d,\"freezeLevel\":%I64d,\"contractSize\":\"%.2f\",\"tradeMode\":\"%s\",\"executionMode\":\"%s\",\"fillingMode\":\"%s\",\"bid\":\"%.*f\",\"ask\":\"%.*f\",\"spreadPoints\":\"%I64d\",\"marketOpen\":%s,\"capturedAtUtc\":\"%s\"}",
      CT_JsonEscape(brokerSymbol),
      digits,
      digits, point,
      digits, tickSize,
      tickValue,
      minVol, maxVol, volStep,
      stopsLvl, freezeLvl,
      contractSize,
      CT_SymbolTradeModeStr(tradeMode),
      CT_SymbolExecModeStr(execMode),
      CT_SymbolFillingModeStr(brokerSymbol),
      digits, bid,
      digits, ask,
      spreadPts,
      marketOpen ? "true" : "false",
      CT_IsoUtcNow()
   );
}

#endif
