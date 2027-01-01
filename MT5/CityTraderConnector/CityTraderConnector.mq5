//+------------------------------------------------------------------+
//| CityTraderConnector.mq5                                          |
//| City Trader Phase 1 — XAUUSD DEMO-Only MT5 EA Bridge             |
//|                                                                  |
//| SAFETY: Strictly verifies ACCOUNT_TRADE_MODE_DEMO on init,       |
//| every heartbeat, and right before every OrderSend().             |
//| Never logs or prints EA tokens, signing secrets, or passwords.   |
//+------------------------------------------------------------------+
#property strict
#property copyright "City Trader"
#property version   "1.01"
#property description "XAUUSD DEMO-only Expert Advisor bridge connecting user-owned MT5 Demo terminal to City Trader."

input string InpApiBaseUrl         = "https://citytrader-api.duckdns.org"; // HTTPS API origin (no trailing slash)
input string InpBrokerSymbol       = "XAUUSD";                             // Broker-specific gold symbol (e.g. XAUUSD, XAUUSDm, GOLD)
input string InpEnrollmentToken    = "";                                   // One-time enrollment token (leave blank if using issued token)
input string InpEaToken            = "";                                   // Issued account-scoped EA token
input string InpSigningSecret      = "";                                   // Issued HMAC-SHA256 signing secret
input int    InpPollIntervalSec    = 2;                                    // Command poll interval (seconds)
input int    InpHeartbeatSec       = 10;                                   // Heartbeat & sync interval (seconds)
input int    InpRequestTimeoutMs   = 5000;                                 // HTTP timeout (ms)

#include "Include/AccountInfo.mqh"
#include "Include/Authentication.mqh"
#include "Include/CommandPolling.mqh"
#include "Include/ConnectionManager.mqh"
#include "Include/Heartbeat.mqh"
#include "Include/SymbolSpecification.mqh"

string g_eaToken = "";
string g_signingSecret = "";
string g_boundLogin = "";
string g_boundServer = "";
datetime g_lastHeartbeat = 0;
datetime g_lastSync = 0;
int g_consecutiveFailures = 0;
datetime g_nextRetryAt = 0;
bool g_syncPending = false;

int OnInit()
{
   // Hard safety check: refuse REAL, CONTEST, and UNKNOWN accounts immediately!
   if(!CT_IsVerifiedDemoAccount())
   {
      Alert("CityTraderConnector BLOCKED: Only verified MT5 DEMO accounts are permitted. Current mode: " + CT_GetTradeModeString());
      Print("CityTraderConnector refused to start on non-DEMO account mode=", CT_GetTradeModeString());
      return INIT_FAILED;
   }

   if(!CT_ValidateBrokerSymbol(InpBrokerSymbol))
   {
      Alert("CityTraderConnector ERROR: Broker symbol '" + InpBrokerSymbol + "' not found in Market Watch.");
      return INIT_PARAMETERS_INCORRECT;
   }

   g_eaToken = InpEaToken;
   g_signingSecret = InpSigningSecret;

   if((g_eaToken == "" || g_signingSecret == "") && InpEnrollmentToken != "")
   {
      string issuedToken = "";
      string issuedSecret = "";
      string err = "";
      if(!CT_CompleteEnrollment(InpApiBaseUrl, InpEnrollmentToken, InpBrokerSymbol, InpRequestTimeoutMs, issuedToken, issuedSecret, err))
      {
         Alert("CityTraderConnector Enrollment Failed: " + err);
         Print("CityTraderConnector enrollment failed: ", err);
         return INIT_FAILED;
      }
      g_eaToken = issuedToken;
      g_signingSecret = issuedSecret;
      Print("CityTraderConnector enrolled DEMO account successfully. Save issued credentials securely (not printed in logs).");
   }

   if(g_eaToken == "" || g_signingSecret == "")
   {
      Alert("CityTraderConnector: Provide either InpEnrollmentToken or InpEaToken + InpSigningSecret.");
      return INIT_PARAMETERS_INCORRECT;
   }

   g_boundLogin = CT_GetAccountLoginString();
   g_boundServer = CT_GetAccountServerString();
   if(!CT_AcquireInstanceLock())
   {
      Alert("CityTraderConnector BLOCKED: Another CityTraderConnector instance is already active for this account.");
      return INIT_FAILED;
   }
   if(!CT_LoadSeenCommands())
   {
      Alert("CityTraderConnector WARNING: Dedup storage is corrupted or unwritable — order execution is paused.");
   }
   // Self-check empty-body SHA-256 (required for signed GET /commands/poll?limit=1).
   if(CT_Sha256Hex("") != "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
   {
      Alert("CityTraderConnector ERROR: Empty-body SHA-256 self-check failed.");
      return INIT_FAILED;
   }

   int safePoll = MathMax(1, MathMin(InpPollIntervalSec, 30));
   EventSetTimer(safePoll);
   g_syncPending = true;
   Print("CityTraderConnector v1.01 initialized (DEMO verified, symbol=", InpBrokerSymbol, ", poll=", safePoll, "s).");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   CT_ReleaseInstanceLock();
   if(g_eaToken != "" && g_signingSecret != "")
   {
      int httpCode = -1;
      string resp = "";
      string err = "";
      CT_SendHttp(InpApiBaseUrl, "POST", "/api/v1/ea-bridge/disconnect", "{}", g_eaToken, g_signingSecret, InpRequestTimeoutMs, httpCode, resp, err);
   }
   Print("CityTraderConnector stopped (reason=", reason, ").");
}

void OnTimer()
{
   if(!CT_IsVerifiedDemoAccount())
   {
      Alert("CityTraderConnector EMERGENCY STOP: Non-DEMO account detected.");
      ExpertRemove();
      return;
   }
   if(CT_GetAccountLoginString() != g_boundLogin || CT_GetAccountServerString() != g_boundServer)
   {
      Alert("CityTraderConnector EMERGENCY STOP: Terminal account switched. Re-attach EA to verify.");
      ExpertRemove();
      return;
   }
   CT_RefreshInstanceLock();

   datetime now = TimeGMT();
   if(now < g_nextRetryAt) return;

   string err = "";
   if(now - g_lastHeartbeat >= MathMax(5, InpHeartbeatSec))
   {
      if(CT_SendHeartbeat(InpApiBaseUrl, g_eaToken, g_signingSecret, InpBrokerSymbol, InpRequestTimeoutMs, err))
      {
         g_lastHeartbeat = now;
         g_consecutiveFailures = 0;
         g_nextRetryAt = 0;
      }
      else
      {
         g_consecutiveFailures++;
         int backoffSec = (int)MathMin(60, 2 * MathPow(2, MathMin(g_consecutiveFailures, 5)));
         g_nextRetryAt = now + backoffSec;
         Print("CityTraderConnector heartbeat warning: ", err, " (backoff=", backoffSec, "s)");
         return;
      }
   }

   if(g_syncPending || (now - g_lastSync >= MathMax(10, InpHeartbeatSec)))
   {
      if(CT_SendFullSync(InpApiBaseUrl, g_eaToken, g_signingSecret, InpBrokerSymbol, InpRequestTimeoutMs, err))
      {
         g_lastSync = now;
         g_syncPending = false;
      }
   }

   CT_PollAndProcessCommands(InpApiBaseUrl, g_eaToken, g_signingSecret, InpBrokerSymbol, InpRequestTimeoutMs);
}

void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
{
   if(trans.type == TRADE_TRANSACTION_DEAL_ADD ||
      trans.type == TRADE_TRANSACTION_ORDER_ADD ||
      trans.type == TRADE_TRANSACTION_ORDER_DELETE ||
      trans.type == TRADE_TRANSACTION_ORDER_UPDATE ||
      trans.type == TRADE_TRANSACTION_POSITION)
   {
      g_syncPending = true;
   }
}
//+------------------------------------------------------------------+
