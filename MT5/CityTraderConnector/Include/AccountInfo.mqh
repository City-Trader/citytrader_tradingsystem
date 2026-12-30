//+------------------------------------------------------------------+
//| AccountInfo.mqh — Independent MT5 DEMO mode verification         |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_ACCOUNT_INFO_MQH
#define CITYTRADER_ACCOUNT_INFO_MQH

string CT_GetTradeModeString()
{
   long mode = AccountInfoInteger(ACCOUNT_TRADE_MODE);
   if(mode == ACCOUNT_TRADE_MODE_DEMO) return "DEMO";
   if(mode == ACCOUNT_TRADE_MODE_CONTEST) return "CONTEST";
   if(mode == ACCOUNT_TRADE_MODE_REAL) return "REAL";
   return "UNKNOWN";
}

bool CT_IsVerifiedDemoAccount()
{
   return (AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO);
}

string CT_GetAccountLoginString()
{
   return StringFormat("%I64d", AccountInfoInteger(ACCOUNT_LOGIN));
}

string CT_GetAccountServerString()
{
   return AccountInfoString(ACCOUNT_SERVER);
}

string CT_GetCurrencyCode()
{
   string cur = AccountInfoString(ACCOUNT_CURRENCY);
   StringToUpper(cur);
   if(cur == "USC" || StringFind(cur, "CNT") >= 0) return "USC";
   return cur;
}

string CT_GetAccountSnapshotFieldsJson()
{
   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   double mar = AccountInfoDouble(ACCOUNT_MARGIN);
   double freeMar = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   double marLvl = AccountInfoDouble(ACCOUNT_MARGIN_LEVEL);
   long lev = AccountInfoInteger(ACCOUNT_LEVERAGE);

   string mlJson = (mar > 0.0 && MathIsValidNumber(marLvl)) ? ("\"" + DoubleToString(marLvl, 2) + "\"") : "null";

   return StringFormat(
      "\"accountLogin\":\"%s\",\"brokerServer\":\"%s\",\"mt5TradeMode\":\"%s\",\"currency\":\"%s\",\"leverage\":%I64d,\"balance\":\"%.2f\",\"equity\":\"%.2f\",\"margin\":\"%.2f\",\"freeMargin\":\"%.2f\",\"marginLevel\":%s",
      CT_JsonEscape(CT_GetAccountLoginString()),
      CT_JsonEscape(CT_GetAccountServerString()),
      CT_JsonEscape(CT_GetTradeModeString()),
      CT_JsonEscape(CT_GetCurrencyCode()),
      lev,
      bal,
      eq,
      mar,
      freeMar,
      mlJson
   );
}

#endif
