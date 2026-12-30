//+------------------------------------------------------------------+
//| Authentication.mqh — Single-use EA Demo enrollment completion    |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_AUTH_MQH
#define CITYTRADER_AUTH_MQH

#include "AccountInfo.mqh"
#include "ConnectionManager.mqh"
#include "JsonSerializer.mqh"
#include "SymbolSpecification.mqh"

bool CT_CompleteEnrollment(const string baseUrl,
                           const string enrollmentToken,
                           const string brokerSymbol,
                           const int timeoutMs,
                           string &outEaToken,
                           string &outSigningSecret,
                           string &outErr)
{
   outEaToken = "";
   outSigningSecret = "";
   outErr = "";

   if(!CT_IsVerifiedDemoAccount())
   {
      outErr = "BLOCKED: CityTraderConnector only runs on verified MT5 DEMO accounts.";
      return false;
   }

   string specJson = CT_BuildSymbolSpecJson(brokerSymbol);
   string company = AccountInfoString(ACCOUNT_COMPANY);
   string buildStr = IntegerToString((int)TerminalInfoInteger(TERMINAL_BUILD));
   long lev = AccountInfoInteger(ACCOUNT_LEVERAGE);
   string accType = (CT_GetCurrencyCode() == "USC") ? "CENT_DEMO" : "DEMO";

   string body = StringFormat(
      "{\"enrollmentToken\":\"%s\",\"accountLogin\":\"%s\",\"brokerServer\":\"%s\",\"mt5TradeMode\":\"%s\",\"accountType\":\"%s\",\"currency\":\"%s\",\"leverage\":%I64d,\"terminalCompany\":\"%s\",\"terminalBuild\":\"%s\",\"symbolSpec\":%s}",
      CT_JsonEscape(enrollmentToken),
      CT_JsonEscape(CT_GetAccountLoginString()),
      CT_JsonEscape(CT_GetAccountServerString()),
      CT_GetTradeModeString(),
      accType,
      CT_JsonEscape(CT_GetCurrencyCode()),
      lev,
      CT_JsonEscape(company),
      CT_JsonEscape(buildStr),
      specJson
   );

   int httpCode = -1;
   string resp = "";
   if(!CT_SendHttp(baseUrl, "POST", "/api/v1/ea-bridge/enroll/complete", body, "", "", timeoutMs, httpCode, resp, outErr))
   {
      if(outErr == "") outErr = "Enrollment HTTP " + IntegerToString(httpCode);
      return false;
   }

   outEaToken = CT_JsonGetString(resp, "eaToken");
   outSigningSecret = CT_JsonGetString(resp, "signingSecret");
   if(outEaToken == "" || outSigningSecret == "")
   {
      outErr = "Enrollment response did not contain EA credentials.";
      return false;
   }
   return true;
}

#endif
