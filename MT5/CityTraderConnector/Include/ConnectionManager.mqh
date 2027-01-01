//+------------------------------------------------------------------+
//| ConnectionManager.mqh — Signed HTTPS WebRequest transport        |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_CONNECTION_MANAGER_MQH
#define CITYTRADER_CONNECTION_MANAGER_MQH

#include "Security.mqh"

bool CT_SendHttp(const string baseUrl,
                 const string method,
                 const string apiPath,
                 const string bodyJson,
                 const string eaToken,
                 const string signingSecret,
                 const int timeoutMs,
                 int &httpCode,
                 string &responseBody,
                 string &errOut)
{
   httpCode = -1;
   responseBody = "";
   errOut = "";

   string cleanBase = baseUrl;
   while(StringLen(cleanBase) > 0 && StringSubstr(cleanBase, StringLen(cleanBase) - 1, 1) == "/")
      cleanBase = StringSubstr(cleanBase, 0, StringLen(cleanBase) - 1);

   string url = cleanBase + apiPath;
   string headers = "Accept: application/json\r\n";
   if(method != "GET" && method != "HEAD")
      headers += "Content-Type: application/json\r\n";

   if(StringLen(eaToken) > 0 && StringLen(signingSecret) > 0)
   {
      string ts = StringFormat("%I64d", (long)TimeGMT());
      string nonce = CT_GenerateNonce();
      string canonical = CT_BuildCanonical(ts, nonce, method, apiPath, bodyJson);
      if(canonical == "")
      {
         errOut = "Failed to compute SHA-256 hash of request body.";
         return false;
      }
      string sig = CT_HmacSha256Hex(signingSecret, canonical);
      if(sig == "")
      {
         errOut = "Failed to compute HMAC-SHA256 signature.";
         return false;
      }
      headers += "X-EA-Token: " + eaToken + "\r\n";
      headers += "X-EA-Timestamp: " + ts + "\r\n";
      headers += "X-EA-Nonce: " + nonce + "\r\n";
      headers += "X-EA-Signature: " + sig + "\r\n";
   }

   uchar postData[];
   if(method == "GET" || method == "HEAD" || StringLen(bodyJson) == 0)
   {
      ArrayResize(postData, 0);
   }
   else
   {
      int bytes = StringToCharArray(bodyJson, postData, 0, WHOLE_ARRAY, CP_UTF8);
      if(bytes > 0 && postData[bytes - 1] == 0)
         ArrayResize(postData, bytes - 1);
   }

   uchar result[];
   string resHeaders = "";
   ResetLastError();
   httpCode = WebRequest(method, url, headers, timeoutMs, postData, result, resHeaders);
   if(httpCode < 0)
   {
      int err = GetLastError();
      if(err == 4014 || err == 4060)
         errOut = "WebRequest blocked (err=" + IntegerToString(err) + "). Add '" + cleanBase + "' to MT5 Tools -> Options -> Expert Advisors -> Allow WebRequest.";
      else
         errOut = "WebRequest failed (err=" + IntegerToString(err) + ").";
      return false;
   }

   if(ArraySize(result) > 0)
      responseBody = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   return (httpCode >= 200 && httpCode < 300);
}

#endif
