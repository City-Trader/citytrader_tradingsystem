//+------------------------------------------------------------------+
//| Reconciliation.mqh — Account-scoped, fail-closed persistent      |
//| executed-command deduplication + single-instance lock.           |
//| Survives EA restarts, chart reloads, and MT5 terminal reboots.   |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_RECONCILIATION_MQH
#define CITYTRADER_RECONCILIATION_MQH

#include "AccountInfo.mqh"
#include "Security.mqh"

string CT_SeenCommands[];
int CT_MaxSeen = 500;
bool CT_SeenLoaded = false;
bool CT_SeenStorageHealthy = true;
string CT_BoundSeenKey = "";
string CT_InstanceLockVar = "";

string CT_AccountScopeKey()
{
   string login = CT_GetAccountLoginString();
   string server = CT_GetAccountServerString();
   string hash = CT_Sha256Hex(login + "|" + server);
   return login + "_" + StringSubstr(hash, 0, 12);
}

string CT_SeenFilePath()
{
   return "CityTraderConnector\\seen_" + CT_AccountScopeKey() + ".txt";
}

bool CT_AcquireInstanceLock()
{
   CT_InstanceLockVar = "CT_EA_LOCK_" + CT_AccountScopeKey();
   if(GlobalVariableCheck(CT_InstanceLockVar))
   {
      double existing = GlobalVariableGet(CT_InstanceLockVar);
      if(existing > 0.0 && (TimeGMT() - (datetime)existing) < 60)
         return false;
   }
   return GlobalVariableTemp(CT_InstanceLockVar) && (GlobalVariableSet(CT_InstanceLockVar, (double)TimeGMT()) > 0);
}

void CT_RefreshInstanceLock()
{
   if(CT_InstanceLockVar != "")
      GlobalVariableSet(CT_InstanceLockVar, (double)TimeGMT());
}

void CT_ReleaseInstanceLock()
{
   if(CT_InstanceLockVar != "" && GlobalVariableCheck(CT_InstanceLockVar))
      GlobalVariableDel(CT_InstanceLockVar);
   CT_InstanceLockVar = "";
}

bool CT_IsValidUuidLike(const string s)
{
   int len = StringLen(s);
   if(len < 8 || len > 128) return false;
   for(int i = 0; i < len; i++)
   {
      ushort c = StringGetCharacter(s, i);
      bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') || (c == '-');
      if(!ok) return false;
   }
   return true;
}

bool CT_LoadSeenCommands()
{
   string scopeKey = CT_AccountScopeKey();
   if(CT_SeenLoaded && CT_BoundSeenKey == scopeKey)
      return CT_SeenStorageHealthy;

   CT_SeenLoaded = true;
   CT_BoundSeenKey = scopeKey;
   CT_SeenStorageHealthy = true;
   ArrayResize(CT_SeenCommands, 0);

   string path = CT_SeenFilePath();
   if(!FileIsExist(path))
      return true;

   ResetLastError();
   int handle = FileOpen(path, FILE_READ | FILE_TXT | FILE_ANSI);
   if(handle == INVALID_HANDLE)
   {
      CT_SeenStorageHealthy = false;
      Print("CityTraderConnector ERROR: Cannot open dedup file (err=", GetLastError(), "). Failing closed.");
      return false;
   }

   int corruptLines = 0;
   while(!FileIsEnding(handle))
   {
      string line = FileReadString(handle);
      StringTrimLeft(line);
      StringTrimRight(line);
      if(line == "") continue;
      if(!CT_IsValidUuidLike(line))
      {
         corruptLines++;
         continue;
      }
      int n = ArraySize(CT_SeenCommands);
      if(n < CT_MaxSeen)
      {
         ArrayResize(CT_SeenCommands, n + 1);
         CT_SeenCommands[n] = line;
      }
      else
      {
         for(int i = 1; i < n; i++)
            CT_SeenCommands[i - 1] = CT_SeenCommands[i];
         CT_SeenCommands[n - 1] = line;
      }
   }
   FileClose(handle);

   if(corruptLines > 0)
   {
      CT_SeenStorageHealthy = false;
      Print("CityTraderConnector ERROR: Detected ", corruptLines, " corrupt line(s) in dedup file. Failing closed until inspected.");
      return false;
   }
   return true;
}

bool CT_PersistSeenCommands()
{
   ResetLastError();
   string path = CT_SeenFilePath();
   int handle = FileOpen(path, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(handle == INVALID_HANDLE)
   {
      CT_SeenStorageHealthy = false;
      Print("CityTraderConnector ERROR: Failed to persist dedup file (err=", GetLastError(), "). Failing closed.");
      return false;
   }

   int n = ArraySize(CT_SeenCommands);
   for(int i = 0; i < n; i++)
      FileWriteString(handle, CT_SeenCommands[i] + "\n");
   FileFlush(handle);
   FileClose(handle);
   return true;
}

bool CT_HasSeenCommand(const string cmdId)
{
   if(!CT_LoadSeenCommands()) return true; // Fail closed: never execute if storage unhealthy
   int n = ArraySize(CT_SeenCommands);
   for(int i = 0; i < n; i++)
      if(CT_SeenCommands[i] == cmdId) return true;
   return false;
}

bool CT_MarkCommandSeen(const string cmdId)
{
   if(!CT_LoadSeenCommands()) return false;
   if(!CT_IsValidUuidLike(cmdId)) return false;

   int n = ArraySize(CT_SeenCommands);
   for(int i = 0; i < n; i++)
      if(CT_SeenCommands[i] == cmdId) return true;

   if(n >= CT_MaxSeen)
   {
      for(int i = 1; i < n; i++)
         CT_SeenCommands[i - 1] = CT_SeenCommands[i];
      CT_SeenCommands[n - 1] = cmdId;
   }
   else
   {
      ArrayResize(CT_SeenCommands, n + 1);
      CT_SeenCommands[n] = cmdId;
   }
   return CT_PersistSeenCommands();
}

#endif
