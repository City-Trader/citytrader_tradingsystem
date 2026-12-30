//+------------------------------------------------------------------+
//| JsonSerializer.mqh — Minimal safe JSON escape & extraction       |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_JSON_SERIALIZER_MQH
#define CITYTRADER_JSON_SERIALIZER_MQH

string CT_JsonEscape(const string src)
{
   string out = "";
   int len = StringLen(src);
   for(int i = 0; i < len; i++)
   {
      ushort ch = StringGetCharacter(src, i);
      if(ch == '"') out += "\\\"";
      else if(ch == '\\') out += "\\\\";
      else if(ch == '\n') out += "\\n";
      else if(ch == '\r') out += "\\r";
      else if(ch == '\t') out += "\\t";
      else out += ShortToString(ch);
   }
   return out;
}

string CT_IsoUtcNow(const datetime t = 0)
{
   datetime src = (t == 0) ? TimeGMT() : t;
   MqlDateTime dt;
   TimeToStruct(src, dt);
   return StringFormat("%04d-%02d-%02dT%02d:%02d:%02d.000Z",
                       dt.year, dt.mon, dt.day, dt.hour, dt.min, dt.sec);
}

string CT_JsonGetString(const string json, const string key, const int startPos = 0)
{
   string needle = "\"" + key + "\"";
   int idx = StringFind(json, needle, startPos);
   if(idx < 0) return "";
   int colon = StringFind(json, ":", idx + StringLen(needle));
   if(colon < 0) return "";
   int pos = colon + 1;
   int total = StringLen(json);
   while(pos < total)
   {
      ushort c = StringGetCharacter(json, pos);
      if(c != ' ' && c != '\t' && c != '\r' && c != '\n') break;
      pos++;
   }
   if(pos >= total) return "";
   if(StringGetCharacter(json, pos) != '"')
   {
      // Read unquoted primitive (number/bool/null)
      int end = pos;
      while(end < total)
      {
         ushort c = StringGetCharacter(json, end);
         if(c == ',' || c == '}' || c == ']' || c == ' ' || c == '\r' || c == '\n') break;
         end++;
      }
      string prim = StringSubstr(json, pos, end - pos);
      if(prim == "null") return "";
      return prim;
   }
   pos++; // skip opening quote
   string out = "";
   while(pos < total)
   {
      ushort c = StringGetCharacter(json, pos);
      if(c == '\\' && pos + 1 < total)
      {
         pos++;
         ushort esc = StringGetCharacter(json, pos);
         if(esc == '"') out += "\"";
         else if(esc == '\\') out += "\\";
         else if(esc == 'n') out += "\n";
         else out += ShortToString(esc);
         pos++;
         continue;
      }
      if(c == '"') break;
      out += ShortToString(c);
      pos++;
   }
   return out;
}

#endif
