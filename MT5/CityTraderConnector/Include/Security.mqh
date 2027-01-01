//+------------------------------------------------------------------+
//| Security.mqh — RFC 2104 HMAC-SHA256 using native MQL5 SHA-256    |
//| Matches Backend/api/src/ea-bridge/ea-crypto.util.ts              |
//+------------------------------------------------------------------+
#ifndef CITYTRADER_SECURITY_MQH
#define CITYTRADER_SECURITY_MQH

string CT_BytesToHex(const uchar &data[])
{
   string out = "";
   int len = ArraySize(data);
   for(int i = 0; i < len; i++)
      out += StringFormat("%02x", data[i]);
   return out;
}

bool CT_Sha256Raw(const uchar &src[], uchar &output[])
{
   uchar key[];
   ArrayResize(key, 0);
   ArrayResize(output, 0);
   int res = CryptEncode(CRYPT_HASH_SHA256, src, key, output);
   return (res == 32);
}

string CT_Sha256Hex(const string text)
{
   // Explicit FIPS 180-4 SHA-256 digest of empty input ("").
   // Prevents CryptEncode() from failing on a 0-byte array in MT5 builds
   // (which caused empty-body GET /commands/poll HMAC signatures to return 401).
   if(StringLen(text) == 0)
      return "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

   uchar raw[];
   int len = StringToCharArray(text, raw, 0, WHOLE_ARRAY, CP_UTF8);
   if(len > 0 && raw[len - 1] == 0)
      ArrayResize(raw, len - 1);
   if(ArraySize(raw) == 0)
      return "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
   uchar digest[];
   if(!CT_Sha256Raw(raw, digest))
      return "";
   return CT_BytesToHex(digest);
}

// Standard RFC 2104 HMAC-SHA256 using native CryptEncode(CRYPT_HASH_SHA256)
string CT_HmacSha256Hex(const string secret, const string message)
{
   uchar keyBytes[];
   int kLen = StringToCharArray(secret, keyBytes, 0, WHOLE_ARRAY, CP_UTF8);
   if(kLen > 0 && keyBytes[kLen - 1] == 0)
   {
      ArrayResize(keyBytes, kLen - 1);
      kLen--;
   }

   if(kLen > 64)
   {
      uchar hashed[];
      if(!CT_Sha256Raw(keyBytes, hashed))
         return "";
      ArrayCopy(keyBytes, hashed, 0, 0, 32);
      kLen = 32;
   }

   uchar kPad[64];
   ArrayInitialize(kPad, 0);
   for(int i = 0; i < kLen; i++)
      kPad[i] = keyBytes[i];

   uchar msgBytes[];
   int mLen = StringToCharArray(message, msgBytes, 0, WHOLE_ARRAY, CP_UTF8);
   if(mLen > 0 && msgBytes[mLen - 1] == 0)
   {
      ArrayResize(msgBytes, mLen - 1);
      mLen--;
   }

   uchar inner[];
   ArrayResize(inner, 64 + mLen);
   for(int i = 0; i < 64; i++)
      inner[i] = (uchar)(kPad[i] ^ 0x36);
   for(int i = 0; i < mLen; i++)
      inner[64 + i] = msgBytes[i];

   uchar innerHash[];
   if(!CT_Sha256Raw(inner, innerHash))
      return "";

   uchar outer[];
   ArrayResize(outer, 96);
   for(int i = 0; i < 64; i++)
      outer[i] = (uchar)(kPad[i] ^ 0x5c);
   for(int i = 0; i < 32; i++)
      outer[64 + i] = innerHash[i];

   uchar finalHash[];
   if(!CT_Sha256Raw(outer, finalHash))
      return "";

   return CT_BytesToHex(finalHash);
}

ulong CT_NonceCounter = 0;

string CT_GenerateNonce()
{
   CT_NonceCounter++;
   ulong tick = GetTickCount64();
   MathSrand((int)(tick ^ TimeLocal() ^ CT_NonceCounter));
   int r1 = MathRand();
   int r2 = MathRand();
   return StringFormat("%I64u-%I64u-%I64u-%d-%d", (ulong)TimeGMT(), tick, CT_NonceCounter, r1, r2);
}

string CT_BuildCanonical(const string timestamp,
                         const string nonce,
                         const string method,
                         const string path,
                         const string rawBody)
{
   string bodyHash = CT_Sha256Hex(rawBody);
   if(bodyHash == "")
      return "";
   return timestamp + ":" + nonce + ":" + method + ":" + path + ":" + bodyHash;
}

#endif
