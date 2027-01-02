//+------------------------------------------------------------------+
//| BetterChartsHistoryReader.mq5                                    |
//| MT5 bridge history reader: read-only history pages.              |
//+------------------------------------------------------------------+
#property strict
#define BRIDGE_HISTORY_READER_VERSION "1.009"
#property version BRIDGE_HISTORY_READER_VERSION
#property description "Better Charts MT5 history reader: read-only history pages for the bridge. It never trades."

#include <Generic\HashMap.mqh>

// The same inputs as the EA, so one preset configures both programs.
input string InpBridgeHost  = "127.0.0.1";
input ushort InpBridgePort  = 8765;
input string InpBridgeToken = "";
input uint InpBridgeMaxFrameMiB = 8;
input uint InpBridgeMaxTicksPerPage = 262144;

#define BRIDGE_PROTOCOL_VERSION 1
#define BRIDGE_MAX_FRAME        1048576
#define BRIDGE_READ_CHUNK       4096
#define BRIDGE_SEND_CHUNK       65536
// The pre-negotiation tick-page bound; history_hello_ack negotiates the real one.
#define BRIDGE_DEFAULT_MAX_TICKS_PER_PAGE 5000
#define BRIDGE_CONNECT_TIMEOUT  500
#define BRIDGE_HEARTBEAT_MS     2000
#define BRIDGE_IDLE_TIMEOUT_MS  6000
#define BRIDGE_HANDSHAKE_TIMEOUT_MS 3000
// Timer period of the EA's loop turn: each turn reads the socket, checks the clocks and heartbeats.
#define BRIDGE_IDLE_MS          10
// A second reader would replace this one's history connection, so look for one every second.
#define BRIDGE_DUPLICATE_CHECK_MS 1000
// A copy finds another by the temporary terminal global variable every copy refreshes
// every second; a chart function on another chart runs on that chart's queue and never
// returns when the chart is closing. A mark older than this belongs to a copy that is
// stuck or gone, so nobody gives way to it.
#define BRIDGE_READER_ALIVE_PREFIX "BetterChartsHistoryReader.alive."
#define BRIDGE_READER_ALIVE_MAX_AGE_MS 5000
// A blocking read runs on this program's own thread and stops the service
// heartbeating, which the host tolerates while it awaits the answer it asked for
// (150 s). Giving up after 60 s always answers before the host gives up.
#define BRIDGE_HISTORY_READ_DEADLINE_MS 60000
// The chart's window answers within the app's initialHistorySyncTimeoutMs
// (config/bridge.json), so the app's wait notice and this deadline end together.
#define BRIDGE_INITIAL_HISTORY_SYNC_TIMEOUT_MS 10000
// A series or symbol MT5 is still building is retried at this pace until then.
#define BRIDGE_HISTORY_READ_RETRY_MS 100
// CopyTicks answers a zero `from` with the newest ticks instead of the oldest,
// and no tick carries a time of zero, so the read starts at this millisecond at
// the earliest.
#define BRIDGE_TICK_READ_FLOOR_MS 1
// Marks a symbol whose recent ticks MT5 has served, so the bridge EA may read its live
// ticks without blocking; the name is shared with BetterChartsBridge.
#define BRIDGE_TICKS_READY_PREFIX "BetterChartsTicksReady."
// A read whose last tick lies this close to the symbol's last quote has read its recent ticks.
#define BRIDGE_RECENT_TICKS_MS 60000
// Marks a chart our experts opened, so a copy leaving it may close it; a global
// variable survives a restart, like the chart, and the name is shared with
// BetterChartsBridge.
#define BRIDGE_OWN_CHART_PREFIX "BetterChartsOwnChart."
// The host bounds one history page at 1000 candles, as the EA does.
#define BRIDGE_HISTORY_BARS_MAX 1000
// Reconnect delays 1, 2, 4, 8 and then 10 seconds; index 4 is the longest.
#define BRIDGE_BACKOFF_MAX_INDEX 4
// A footprint request names at most this many bars. A level key packs its bar
// index above the price key, so a bar index that reached the stride would alias
// another bar's level; with this bound, tenths of a digit stay far below it.
#define BRIDGE_FOOTPRINT_MAX_BARS 4096
#define BRIDGE_FOOTPRINT_LEVEL_BAR_SHIFT 48
#define BRIDGE_FOOTPRINT_LEVEL_STRIDE ((long)1<<BRIDGE_FOOTPRINT_LEVEL_BAR_SHIFT)
// Half a point, in the tenths of a digit a footprint price key holds.
#define BRIDGE_FOOTPRINT_HALF_POINT 5
// The longest decimal text a request's carry price may carry.
#define BRIDGE_DECIMAL_TEXT_MAX 32
// Powers of ten up to this digit stay exact integers in both a double and a ulong.
#define BRIDGE_FAST_DECIMAL_MAX_DIGITS 15
// A scaled value stays an exact integer in a double only below this bound.
#define BRIDGE_FAST_DECIMAL_MAX_SCALED 9.0e15
// A scaled value this close to an integer rounds to it under DoubleToString too, far from any .5 tie.
#define BRIDGE_DECIMAL_GRID_TOLERANCE 0.25
// The larger, false-complete envelope suffix a raw page reserves after its records.
#define BRIDGE_TICK_SUFFIX_BYTES 21
// volume_real is always reported with these many decimals.
#define BRIDGE_VOLUME_REAL_DIGITS 8

enum BridgeState { BRIDGE_DISCONNECTED=0, BRIDGE_CONNECTING=1, BRIDGE_HELLO_SENT=2, BRIDGE_READY=3 };
int g_socket=INVALID_HANDLE;
BridgeState g_state=BRIDGE_DISCONNECTED;
uchar g_rx[];
uint g_rx_size=0;
ulong g_next_connect_ms=0, g_connected_ms=0, g_last_rx_ms=0, g_last_heartbeat_ms=0;
ulong g_last_duplicate_check_ms=0;
int g_backoff_index=0;
bool g_warned_oversize=false;
ulong g_message_id=0;
ulong g_heartbeat_sequence=0;
uint g_max_frame_bytes=BRIDGE_MAX_FRAME;
uint g_max_ticks_per_page=BRIDGE_DEFAULT_MAX_TICKS_PER_PAGE;
// The live EA session this connection is bound to, from history_hello_ack.
string g_session_id="";
// The identity the handshake advertised: a change of login or server reconnects,
// because a session is bound to one account.
string g_identity_login="", g_identity_server="";
// Negotiated per connection in history_hello_ack.
bool g_price_counts_enabled=false, g_footprint_counts_enabled=false;
// The last refusal the host answered, so a retried refusal is printed once.
string g_last_refusal="";
// One tick page at a time: the host keeps one tick request in flight on this
// connection and MT5 serves one tick read per program.
string g_tick_request="", g_tick_symbol="";
long g_tick_from=0, g_tick_to=0, g_tick_max=0, g_tick_through=0;
int g_tick_accepted=0;
bool g_tick_complete=false, g_tick_aggregate=false, g_tick_footprint=false;
bool g_tick_synchronized=false;
MqlTick g_tick_page[];
uchar g_tick_payload[];
int g_tick_payload_size=0;
int g_tick_budget=0;
// The bit pattern of a double, so a set sign bit reads as a negative `bits`.
union DoubleBits { double value; long bits; };
// The powers of ten one raw tick record scales its prices and real volume by.
struct TickRecordScales { int price_digits; double price_scale; ulong price_unit; double volume_scale; ulong volume_unit; };
struct TickPriceCounter { double price; uint total,bid,ask; bool bid_seen; };
TickPriceCounter g_prices[];
int g_price_count=0, g_tick_rejected=0;
double g_tick_min_quote=0, g_tick_max_quote=0;
struct FootprintLevel { double price; double buy; double sell; };
// One bar a multi-bar request splits at: its open and the trades counted in it.
struct FootprintBar { long open_ms; int trades; };
FootprintLevel g_footprint_levels[];
long g_footprint_keys[];
int g_footprint_level_count=0, g_footprint_emit_bar=-1, g_footprint_bar_levels=0;
int g_footprint_bar_count=0, g_footprint_bar_index=0, g_footprint_trades=0;
FootprintBar g_footprint_bars[];
bool g_footprint_real_volume=false, g_footprint_last_basis=false;
bool g_footprint_has_carry=false, g_footprint_answer_has_carry=false;
double g_footprint_carry_price=0, g_footprint_answer_price=0;
long g_footprint_carry_key=0;
string g_footprint_carry_side="", g_footprint_answer_side="";
// The service answers one request at a time, so one clock times the request in
// hand: when it arrived and how long MT5 took to read its history.
ulong g_page_started_ms=0, g_page_read_ms=0;
// MT5's standard periods, shared by parsing and history reads.
ENUM_TIMEFRAMES g_supported_timeframes[]={
   PERIOD_M1,PERIOD_M2,PERIOD_M3,PERIOD_M4,PERIOD_M5,PERIOD_M6,
   PERIOD_M10,PERIOD_M12,PERIOD_M15,PERIOD_M20,PERIOD_M30,
   PERIOD_H1,PERIOD_H2,PERIOD_H3,PERIOD_H4,PERIOD_H6,PERIOD_H8,PERIOD_H12,
   PERIOD_D1,PERIOD_W1,PERIOD_MN1
};

//--- JSON and text helpers ------------------------------------------------

bool Utf8Bytes(const string text,uchar &bytes[])
  {
   const int count=StringToCharArray(text,bytes,0,WHOLE_ARRAY,CP_UTF8);
   if(count<=0) return false;
   if(bytes[count-1]==0) ArrayResize(bytes,count-1);
   return ArraySize(bytes)>0;
  }

string JsonEscape(const string text)
  {
   const int length=StringLen(text);
   // Most escaped values (symbols, ids, timeframes) hold nothing a JSON string
   // must escape, so the common case returns the input untouched instead of
   // rebuilding it one character at a time.
   bool escaped=false;
   for(int i=0;i<length;i++)
     {
      const ushort c=StringGetCharacter(text,i);
      if(c==34 || c==92 || c<32) { escaped=true; break; }
     }
   if(!escaped) return text;
   string out="";
   StringReserve(out,length+8);
   for(int i=0;i<length;i++)
     {
      const ushort c=StringGetCharacter(text,i);
      if(c==34) out+="\\\"";
      else if(c==92) out+="\\\\";
      else if(c==10) out+="\\n";
      else if(c==13) out+="\\r";
      else if(c==9) out+="\\t";
      else if(c<32) out+=StringFormat("\\u%04X",c);
      else out+=ShortToString(c);
     }
   return out;
  }

// Skips the JSON whitespace before the next token.
int JsonNextValueStart(const string json,int index)
  {
   while(index<StringLen(json) && StringGetCharacter(json,index)<=32) index++;
   return index;
  }

string JsonStringField(const string json,const string field)
  {
   string marker="\""+field+"\":\"";
   int start=StringFind(json,marker);
   if(start<0)
     {
      marker="\""+field+"\": \"";
      start=StringFind(json,marker);
     }
   if(start<0)
     {
      marker="\""+field+"\" : \"";
      start=StringFind(json,marker);
     }
   if(start<0) return "";
   const int value_start=start+StringLen(marker);
   const int end=StringFind(json,"\"",value_start);
   if(end<0) return "";
   return StringSubstr(json,value_start,end-value_start);
  }

long JsonIntegerField(const string json,const string field,const long fallback)
  {
   string marker="\""+field+"\":";
   int start=StringFind(json,marker);
   if(start<0)
     {
      marker="\""+field+"\": ";
      start=StringFind(json,marker);
     }
   if(start<0) return fallback;
   const int value_start=start+StringLen(marker);
   int end=value_start;
   while(end<StringLen(json))
     {
      const ushort c=StringGetCharacter(json,end);
      if(c<'0' || c>'9') break;
      end++;
     }
   if(end==value_start) return fallback;
   return StringToInteger(StringSubstr(json,value_start,end-value_start));
  }

// The optional wait_ms of a history page. Absent keeps the full history read
// deadline; a present value outside 0..=that deadline fails the request rather
// than reading as absent, so a bad wait never becomes a full one.
bool ParseHistoryWaitMs(const string json,long &wait_ms)
  {
   wait_ms=(long)BRIDGE_HISTORY_READ_DEADLINE_MS;
   const string marker="\"wait_ms\"";
   int index=StringFind(json,marker);
   if(index<0) return true;
   index=JsonNextValueStart(json,index+StringLen(marker));
   if(index>=StringLen(json) || StringGetCharacter(json,index)!=':') return false;
   index=JsonNextValueStart(json,index+1);
   const int first_digit=index;
   while(index<StringLen(json) && StringGetCharacter(json,index)>='0' && StringGetCharacter(json,index)<='9') index++;
   const int digits=index-first_digit;
   if(digits<1 || digits>18) return false;
   if(index<StringLen(json))
     {
      const ushort next=StringGetCharacter(json,index);
      if(next!=',' && next!='}' && next>32) return false;
     }
   const long parsed=StringToInteger(StringSubstr(json,first_digit,digits));
   if(parsed>(long)BRIDGE_HISTORY_READ_DEADLINE_MS) return false;
   wait_ms=parsed;
   return true;
  }

// True only for a literal boolean `true` under `name`; an absent field or any
// other token reads false.
bool JsonBooleanIsTrue(const string json,const string name)
  {
   const string marker="\""+name+"\"";
   int index=StringFind(json,marker);
   if(index<0) return false;
   index=JsonNextValueStart(json,index+StringLen(marker));
   if(index>=StringLen(json) || StringGetCharacter(json,index)!=':') return false;
   index=JsonNextValueStart(json,index+1);
   return StringSubstr(json,index,4)=="true";
  }

// Parses the request's optional array of integer timestamps into `values`: at
// most `capacity` entries, and only digits, commas, whitespace and the closing
// bracket are accepted, so any other content rejects the whole request. Absent
// is an empty array; a present but malformed one is never read as empty.
bool ParseJsonIntegerArray(const string json,const string field,long &values[],const int capacity,int &count)
  {
   count=0;
   ArrayResize(values,0);
   const string marker="\""+field+"\"";
   int index=StringFind(json,marker);
   if(index<0) return true;
   index=JsonNextValueStart(json,index+StringLen(marker));
   if(index>=StringLen(json) || StringGetCharacter(json,index)!=':') return false;
   index=JsonNextValueStart(json,index+1);
   if(index>=StringLen(json) || StringGetCharacter(json,index)!='[') return false;
   index++;
   bool done=false;
   while(!done)
     {
      index=JsonNextValueStart(json,index);
      if(index>=StringLen(json)) return false;
      // An empty array and the closing bracket after the last value end it.
      if(StringGetCharacter(json,index)==']') { done=true; continue; }
      const int first_digit=index;
      while(index<StringLen(json) && StringGetCharacter(json,index)>='0' && StringGetCharacter(json,index)<='9') index++;
      const int digits=index-first_digit;
      // A millisecond timestamp holds far fewer than 18 digits; a longer run is
      // no timestamp, and the count bound rejects a request that names too many.
      if(digits<1 || digits>18 || count>=capacity) return false;
      if(ArrayResize(values,count+1)!=count+1) return false;
      values[count]=StringToInteger(StringSubstr(json,first_digit,digits));
      count++;
      index=JsonNextValueStart(json,index);
      if(index>=StringLen(json)) return false;
      const ushort separator=StringGetCharacter(json,index);
      if(separator==',') index++;
      else if(separator==']') done=true;
      else return false;
     }
   return true;
  }

// A positive decimal as the wire spells it: digits with at most one point and
// nothing else. Zero, a negative number and any other token fail closed, so a
// malformed carry never names a side.
bool ParsePositiveDecimal(const string text,double &value)
  {
   value=0.0;
   const int length=StringLen(text);
   if(length<1 || length>BRIDGE_DECIMAL_TEXT_MAX) return false;
   int digits=0, points=0;
   for(int i=0;i<length;i++)
     {
      const ushort c=StringGetCharacter(text,i);
      if(c=='.') { points++; continue; }
      if(c<'0' || c>'9') return false;
      digits++;
     }
   if(digits<1 || points>1) return false;
   const double parsed=StringToDouble(text);
   if(!MathIsValidNumber(parsed) || parsed<=0.0) return false;
   value=parsed;
   return true;
  }

bool ParseTimeframe(const string name,ENUM_TIMEFRAMES &timeframe)
  {
   for(int i=0;i<ArraySize(g_supported_timeframes);i++)
     {
      const ENUM_TIMEFRAMES period=g_supported_timeframes[i];
      if(name==StringSubstr(EnumToString(period),7))
        {
         timeframe=period;
         return true;
        }
     }
   return false;
  }

// Selecting the symbol puts it in Market Watch, which is also what starts its
// history in the terminal; a symbol this terminal does not have fails here.
bool EnsureSymbol(const string symbol)
  {
   return (symbol!="" && SymbolSelect(symbol,true));
  }

//--- Framing -------------------------------------------------------------

bool SendPayloadBytes(const uchar &payload[],const int payload_size)
  {
   if(payload_size<=0 || payload_size>(int)g_max_frame_bytes || payload_size>ArraySize(payload)) return false;
   uchar frame[];
   ArrayResize(frame,payload_size+4);
   frame[0]=(uchar)((payload_size>>24)&0xff);
   frame[1]=(uchar)((payload_size>>16)&0xff);
   frame[2]=(uchar)((payload_size>>8)&0xff);
   frame[3]=(uchar)(payload_size&0xff);
   ArrayCopy(frame,payload,4,0,payload_size);
   const int frame_size=ArraySize(frame);
   // A local TCP write normally accepts the whole frame. Send the original
   // buffer first and allocate/copy a remainder only for a partial write.
   int sent=SocketSend(g_socket,frame,frame_size);
   if(sent<=0) return false;
   uchar part[];
   while(sent<frame_size)
     {
      int length=frame_size-sent;
      if(length>BRIDGE_SEND_CHUNK) length=BRIDGE_SEND_CHUNK;
      ArrayResize(part,length);
      ArrayCopy(part,frame,0,sent,length);
      const int n=SocketSend(g_socket,part,length);
      if(n<=0) return false;
      sent+=n;
     }
   return true;
  }

bool SendFrame(const string json)
  {
   uchar payload[];
   if(!Utf8Bytes(json,payload)) return false;
   return SendPayloadBytes(payload,ArraySize(payload));
  }

// Starts the clock of the request just received; its read duration is not known
// until the read ends.
void StartPageClock()
  {
   g_page_started_ms=GetTickCount64();
   g_page_read_ms=0;
  }

// Ends the read phase: the time since the request arrived is MT5's history read,
// and everything before the send is the answer's serialization.
void StopReadClock()
  {
   g_page_read_ms=GetTickCount64()-g_page_started_ms;
  }

// The three stage durations of one delivered page: the MT5 read, the build of the
// answer and the socket write that began at `send_started_ms`.
string PageTimings(const ulong send_started_ms)
  {
   const ulong read_ended_ms=g_page_started_ms+g_page_read_ms;
   // A send stamped before the read ended would underflow the build duration.
   const ulong build_ms=(send_started_ms>read_ended_ms ? send_started_ms-read_ended_ms : (ulong)0);
   return StringFormat("read_ms=%I64u build_ms=%I64u send_ms=%I64u",g_page_read_ms,build_ms,GetTickCount64()-send_started_ms);
  }

bool AppendReceived(const uchar &chunk[],const int count)
  {
   if(count<=0) return true;
   if(g_rx_size+(uint)count>g_max_frame_bytes+4) return false;
   ArrayResize(g_rx,(int)(g_rx_size+(uint)count));
   ArrayCopy(g_rx,chunk,(int)g_rx_size,0,count);
   g_rx_size+=(uint)count;
   return true;
  }

uint FrameLength()
  { return ((uint)g_rx[0]<<24)|((uint)g_rx[1]<<16)|((uint)g_rx[2]<<8)|(uint)g_rx[3]; }

bool TakeFrame(string &json)
  {
   json="";
   if(g_rx_size<4) return false;
   const uint length=FrameLength();
   if(length==0)
     {
      Print("BetterChartsHistoryReader rejected zero-length frame");
      return false;
     }
   if(length>g_max_frame_bytes)
     {
      if(!g_warned_oversize) Print("BetterChartsHistoryReader rejected oversized frame");
      g_warned_oversize=true;
      return false;
     }
   if(g_rx_size<length+4) return false;
   uchar payload[];
   ArrayResize(payload,(int)length);
   if(length>0) ArrayCopy(payload,g_rx,0,4,(int)length);
   json=CharArrayToString(payload,0,(int)length,CP_UTF8);
   const uint remaining=g_rx_size-length-4;
   if(remaining>0) ArrayCopy(g_rx,g_rx,0,(int)(length+4),(int)remaining);
   g_rx_size=remaining;
   if(remaining==0) ArrayFree(g_rx);
   else ArrayResize(g_rx,(int)remaining);
   return true;
  }

// The frames this connection may receive: the handshake answer, heartbeats and
// the history requests the host routes here. Nothing else belongs on it.
string ControlType(const string json)
  {
   static string types[]=
     {
      "history_hello_ack","heartbeat_ack","history_request","tick_history_request","error"
     };
   for(int i=0;i<ArraySize(types);i++)
     {
      if(StringFind(json,"\"type\":\""+types[i]+"\"")>=0 || StringFind(json,"\"type\": \""+types[i]+"\"")>=0) return types[i];
     }
   return "";
  }

//--- Connection lifecycle ------------------------------------------------

int BackoffSeconds(const int index)
  {
   if(index<=0) return 1;
   if(index==1) return 2;
   if(index==2) return 4;
   if(index==3) return 8;
   return 10;
  }

void ScheduleReconnect()
  {
   const int seconds=BackoffSeconds(g_backoff_index);
   if(g_backoff_index<BRIDGE_BACKOFF_MAX_INDEX) g_backoff_index++;
   g_next_connect_ms=GetTickCount64()+(ulong)seconds*1000;
  }

void CancelTickHistory()
  {
   g_tick_request="";
   g_tick_symbol="";
   g_tick_from=0;
   g_tick_to=0;
   g_tick_max=0;
   g_tick_through=0;
   g_tick_accepted=0;
   g_tick_complete=false;
   g_tick_aggregate=false;
   g_tick_footprint=false;
   g_tick_synchronized=false;
   g_tick_payload_size=0;
   g_tick_budget=0;
   ArrayFree(g_tick_page);
   ArrayFree(g_tick_payload);
   ArrayFree(g_prices);
   g_price_count=0;
   g_tick_rejected=0;
   g_footprint_level_count=0;
   g_footprint_emit_bar=-1;
   g_footprint_bar_levels=0;
   g_footprint_bar_count=0;
   g_footprint_bar_index=0;
   g_footprint_trades=0;
   ArrayFree(g_footprint_levels);
   ArrayFree(g_footprint_keys);
   ArrayFree(g_footprint_bars);
   g_footprint_real_volume=false;
   g_footprint_last_basis=false;
   g_footprint_has_carry=false;
   g_footprint_answer_has_carry=false;
   g_footprint_carry_price=0.0;
   g_footprint_answer_price=0.0;
   g_footprint_carry_key=0;
   g_footprint_carry_side="";
   g_footprint_answer_side="";
  }

void CloseConnection()
  {
   CancelTickHistory();
   if(g_socket!=INVALID_HANDLE)
     {
      SocketClose(g_socket);
      g_socket=INVALID_HANDLE;
     }
   g_state=BRIDGE_DISCONNECTED;
   g_rx_size=0;
   ArrayFree(g_rx);
   // The negotiated state belongs to the session that just ended; the next
   // handshake negotiates its own.
   g_session_id="";
   g_max_frame_bytes=BRIDGE_MAX_FRAME;
   g_max_ticks_per_page=BRIDGE_DEFAULT_MAX_TICKS_PER_PAGE;
   g_price_counts_enabled=false;
   g_footprint_counts_enabled=false;
  }

void DisconnectAndRetry(const string reason)
  {
   if(reason!="") PrintFormat("BetterChartsHistoryReader disconnected: %s",reason);
   CloseConnection();
   ScheduleReconnect();
  }

// The envelope every frame shares, up to the payload: protocol version, type,
// the message id built from `id_prefix` and the session this connection is bound
// to. The host binds it to the live EA session, so every answer carries that id.
string SessionEnvelopePrefix(const string type,const string id_prefix)
  {
   return StringFormat("{\"v\":1,\"type\":\"%s\",\"id\":\"%s%s\",\"session_id\":\"%s\",\"sent_at_ms\":%I64u,\"payload\":",type,id_prefix,IntegerToString((long)++g_message_id),JsonEscape(g_session_id),(ulong)TimeGMT()*1000);
  }

// One complete frame: the shared envelope prefix around the caller's payload.
string SessionEnvelope(const string type,const string id_prefix,const string payload)
  {
   return SessionEnvelopePrefix(type,id_prefix)+payload+"}";
  }

void SendProtocolError(const string code,const string message)
  {
   const string payload=StringFormat("{\"code\":\"%s\",\"message\":\"%s\",\"retryable\":false}",JsonEscape(code),JsonEscape(message));
   SendFrame(SessionEnvelope("error","ea-",payload));
  }

// A correlated failure of one request: the frame carries the request's own id,
// so the host fails that request and keeps the EA session.
void SendRequestError(const string request_id,const string code,const string reason,const string send_failure_reason)
  {
   const string payload=StringFormat("{\"code\":\"%s\",\"message\":\"%s\",\"retryable\":false}",JsonEscape(code),JsonEscape(reason));
   const string error=StringFormat("{\"v\":1,\"type\":\"error\",\"id\":\"%s\",\"session_id\":\"%s\",\"sent_at_ms\":%I64u,\"payload\":%s}",JsonEscape(request_id),JsonEscape(g_session_id),(ulong)TimeGMT()*1000,payload);
   if(!SendFrame(error)) DisconnectAndRetry(send_failure_reason);
  }

void SendCorrelatedHistoryError(const string request_id,const string reason)
  {
   PrintFormat("BetterChartsHistoryReader history request failed: id=%s reason=%s",request_id,reason);
   SendRequestError(request_id,"INTERNAL_ERROR",reason,"history page error send failed");
  }

// The handshake names the terminal, account and broker the EA session is bound
// to, computed exactly as the EA's own hello computes them, so the host binds
// this connection to that session and refuses one of another terminal.
bool SendHistoryHello()
  {
   g_message_id++;
   const string terminal_id=JsonEscape(TerminalInfoString(TERMINAL_DATA_PATH));
   const string terminal_build=IntegerToString(TerminalInfoInteger(TERMINAL_BUILD));
   const string account_login=IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN));
   const string broker_server=JsonEscape(AccountInfoString(ACCOUNT_SERVER));
   g_identity_login=account_login;
   g_identity_server=AccountInfoString(ACCOUNT_SERVER);
   const string hello=StringFormat("{\"v\":%d,\"type\":\"history_hello\",\"id\":\"ea-%I64u\",\"session_id\":null,\"sent_at_ms\":%I64u,\"payload\":{\"token\":\"%s\",\"terminal_id\":\"%s\",\"terminal_build\":%s,\"account_login\":\"%s\",\"broker_server\":\"%s\",\"history_reader_version\":\"%s\",\"transfer_limits\":{\"max_frame_bytes\":%u,\"max_ticks_per_page\":%u},\"tick_price_counts\":true,\"tick_footprint_counts\":true,\"other_symbol_series\":true}}",BRIDGE_PROTOCOL_VERSION,g_message_id,(ulong)TimeGMT()*1000,JsonEscape(InpBridgeToken),terminal_id,terminal_build,account_login,broker_server,BRIDGE_HISTORY_READER_VERSION,InpBridgeMaxFrameMiB*1048576,InpBridgeMaxTicksPerPage);
   return SendFrame(hello);
  }

// The service has no chart, so its heartbeat reports liveness only: no market
// session and no broker offset, which name the chart's symbol and the EA's own
// clock observation.
bool SendHeartbeat()
  {
   g_message_id++;
   g_heartbeat_sequence++;
   const bool terminal_connected=(TerminalInfoInteger(TERMINAL_CONNECTED)!=0);
   const string account_login=IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN));
   const bool account_connected=(terminal_connected && account_login!="0" && account_login!="");
   const string broker_server=JsonEscape(AccountInfoString(ACCOUNT_SERVER));
   const string heartbeat=StringFormat("{\"v\":1,\"type\":\"heartbeat\",\"id\":\"ea-%I64u\",\"session_id\":\"%s\",\"sent_at_ms\":%I64u,\"payload\":{\"sequence\":%I64u,\"terminal_connected\":%s,\"account_connected\":%s,\"broker_server\":\"%s\"}}",g_message_id,JsonEscape(g_session_id),(ulong)TimeGMT()*1000,g_heartbeat_sequence,(terminal_connected?"true":"false"),(account_connected?"true":"false"),broker_server);
   return SendFrame(heartbeat);
  }

// A blocking history read is the service's own silence, which the host tolerates while it awaits the answer, so the idle clock restarts only from when the service can listen again.
void ResumeAfterBlockingRead()
  {
   const ulong now=GetTickCount64();
   g_last_rx_ms=now;
   // A heartbeat the blocking read made overdue goes out before the idle check.
   if(g_state!=BRIDGE_READY || now-g_last_heartbeat_ms<BRIDGE_HEARTBEAT_MS) return;
   if(!SendHeartbeat())
     {
      DisconnectAndRetry("heartbeat send failed");
      return;
     }
   g_last_heartbeat_ms=now;
  }

void TryConnect()
  {
   const ulong now=GetTickCount64();
   if(now<g_next_connect_ms) return;
   g_state=BRIDGE_CONNECTING;
   ResetLastError();
   g_socket=SocketCreate(SOCKET_DEFAULT);
   if(g_socket==INVALID_HANDLE)
     {
      DisconnectAndRetry(StringFormat("socket create failed (error=%d)",GetLastError()));
      return;
     }
   ResetLastError();
   if(!SocketConnect(g_socket,InpBridgeHost,(uint)InpBridgePort,BRIDGE_CONNECT_TIMEOUT))
     {
      DisconnectAndRetry(StringFormat("connect failed (error=%d)",GetLastError()));
      return;
     }
   g_connected_ms=GetTickCount64();
   g_last_rx_ms=g_connected_ms;
   g_last_heartbeat_ms=g_connected_ms;
   if(!SendHistoryHello())
     {
      DisconnectAndRetry("history hello send failed");
      return;
     }
   g_state=BRIDGE_HELLO_SENT;
  }

// A changed login or server makes the bound session stale: the host binds a
// history connection to one account, so the handshake is sent again.
bool DisconnectIfAccountIdentityChanged()
  {
   if(IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN))==g_identity_login &&
      AccountInfoString(ACCOUNT_SERVER)==g_identity_server) return false;
   DisconnectAndRetry("account identity changed");
   return true;
  }

// The host refuses a handshake with an `error` frame and closes. Its message is
// printed once per distinct refusal, and a refusal a second reconnect cannot
// cure waits the longest backoff before the next attempt.
bool IsPermanentRefusal(const string code)
  {
   return (code=="UNSUPPORTED_VERSION" || code=="AUTH_FAILED" || code=="INVALID_MESSAGE");
  }

void HandleRefusal(const string json)
  {
   const string code=JsonStringField(json,"code");
   const string message=JsonStringField(json,"message");
   const string refusal=code+": "+message;
   if(refusal!=g_last_refusal)
     {
      g_last_refusal=refusal;
      PrintFormat("BetterChartsHistoryReader refused by the app: %s",refusal);
     }
   if(g_state==BRIDGE_HELLO_SENT && IsPermanentRefusal(code))
     {
      g_backoff_index=BRIDGE_BACKOFF_MAX_INDEX;
      DisconnectAndRetry("");
      return;
     }
   DisconnectAndRetry("peer protocol error");
  }

//--- Bar history --------------------------------------------------------

// The terminal's SERIES_SYNCHRONIZED flag: a page is usable only once the series
// is synchronized, so a series MT5 is still building is waited for, never
// answered with the stale bars it cached.
bool SeriesIsSynchronized(const string symbol,const ENUM_TIMEFRAMES timeframe)
  {
   long synchronized_flag=0;
   return (SeriesInfoInteger(symbol,timeframe,SERIES_SYNCHRONIZED,synchronized_flag) && synchronized_flag!=0);
  }

// One bar page, read straight from MT5 instead of through the reader indicator:
// a service has its own thread, so the wait blocks this program only. A series
// still synchronizing is "not ready yet", never empty history, and the wait ends
// at the deadline.
bool ReadBars(const string symbol,const ENUM_TIMEFRAMES timeframe,const long bars,const long before_ms,MqlRates &rates[],int &copied,const ulong deadline_ms)
  {
   const ulong deadline=GetTickCount64()+deadline_ms;
   while(!IsStopped())
     {
      const bool synchronized=SeriesIsSynchronized(symbol,timeframe);
      copied=0;
      bool ready=false;
      // The error of this turn's bar read, logged when an initial window runs out.
      int read_error=0;
      if(before_ms>0)
        {
         // A page holds the bars strictly older than its anchor. iBarShift
         // answers the bar opening at the anchor, which the page leaves out, or
         // else the nearest older bar, which is the page's newest.
         ResetLastError();
         const int shift=iBarShift(symbol,timeframe,(datetime)(before_ms/1000),false);
         if(shift<0)
           {
            // Without a synchronized, non-empty series there is nothing to place
            // the anchor against yet; with one, the anchor precedes the first bar.
            ready=(synchronized && Bars(symbol,timeframe)>0);
           }
         else
           {
            const long shift_open_ms=(long)iTime(symbol,timeframe,shift)*1000;
            const bool anchor_held=(shift_open_ms>=before_ms);
            const int newest_shift=(anchor_held ? shift+1 : shift);
            ArraySetAsSeries(rates,false);
            ResetLastError();
            const int result=CopyRates(symbol,timeframe,newest_shift,(int)bars,rates);
            ArraySetAsSeries(rates,false);
            if(result>=0 && shift_open_ms>0)
              {
               copied=result;
               // A full page behind a bar the terminal holds is valid whatever
               // the flag says; without that bar, newer ones may still be
               // missing, so the series has to be synchronized.
               ready=(synchronized || (anchor_held && copied==(int)bars));
              }
           }
        }
      else
        {
         ArraySetAsSeries(rates,false);
         ResetLastError();
         const int result=CopyRates(symbol,timeframe,0,(int)bars,rates);
         read_error=GetLastError();
         ArraySetAsSeries(rates,false);
         if(result>0)
           {
            copied=result;
            // A window of one bar is asked for by a chart that draws ticks; one
            // bar holds no gap, so MT5's stored bar serves whatever the flag says.
            ready=(synchronized || bars==1);
           }
        }
      if(ready) return true;
      if(GetTickCount64()>=deadline)
        {
         // Only an initial window logs its deadline: a page ends in its own correlated error.
         if(before_ms<=0)
           {
            PrintFormat("BetterChartsHistoryReader initial window deadline: symbol=%s tf=%s copied=%d synchronized=%s error=%d",symbol,EnumToString(timeframe),copied,(synchronized ? "true" : "false"),read_error);
           }
         return false;
        }
      Sleep(BRIDGE_HISTORY_READ_RETRY_MS);
     }
   return false;
  }

string CandleJson(const MqlRates &bar,const int digits)
  {
   return StringFormat("{\"time_ms\":%I64d,\"open\":\"%s\",\"high\":\"%s\",\"low\":\"%s\",\"close\":\"%s\",\"tick_volume\":%I64u,\"spread\":%d,\"real_volume\":%I64u}",
                       (long)bar.time*1000,DoubleToString(bar.open,digits),DoubleToString(bar.high,digits),DoubleToString(bar.low,digits),DoubleToString(bar.close,digits),bar.tick_volume,bar.spread,bar.real_volume);
  }

// The comma-separated candle objects of one snapshot payload.
string BuildCandlesJson(const MqlRates &rates[],const int copied,const int digits)
  {
   string candles="";
   if(copied>0) StringReserve(candles,copied*140);
   for(int i=0;i<copied;i++)
     {
      if(i>0) candles+=",";
      candles+=CandleJson(rates[i],digits);
     }
   return candles;
  }

// One history snapshot frame. A page echoes its `before_ms` anchor; a window
// answer omits the field, so it is never read as a page.
bool SendHistorySnapshotFrame(const string request_id,const string symbol,const string timeframe_name,const MqlRates &rates[],const int copied,const long bars,const bool has_anchor,const long before_ms)
  {
   const bool complete=(copied==(int)bars);
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   string snapshot=SessionEnvelopePrefix("history_snapshot","ea-history-")+
                   StringFormat("{\"request_id\":\"%s\",\"symbol\":\"%s\",\"timeframe\":\"%s\",\"complete\":%s,",JsonEscape(request_id),JsonEscape(symbol),JsonEscape(timeframe_name),(complete?"true":"false"));
   if(has_anchor) snapshot+=StringFormat("\"before_ms\":%I64d,",before_ms);
   snapshot+="\"candles\":[";
   snapshot+=BuildCandlesJson(rates,copied,digits);
   snapshot+="]}}";
   const ulong send_started_ms=GetTickCount64();
   const bool sent=SendFrame(snapshot);
   if(sent)
      PrintFormat("BetterChartsHistoryReader history page delivered: source=bars id=%s symbol=%s tf=%s bars=%d before_ms=%I64d complete=%s %s",request_id,symbol,timeframe_name,copied,before_ms,(complete ? "yes" : "no"),PageTimings(send_started_ms));
   return sent;
  }

// One page of candles strictly older than `before_ms`, for any supported
// timeframe of any symbol the terminal has. A page that never becomes readable
// ends with its own correlated error; every other page ends with its snapshot,
// empty when the terminal cannot serve it, so a wrong answer never looks like a
// page the host can page on. The request's wait_ms is the page's read deadline,
// so zero tries once, starts the build, and reports the error at once.
void HandleHistoryPageRequest(const string request_id,const string symbol,const string timeframe_name,const ENUM_TIMEFRAMES timeframe,const long bars,const long before_ms,const long wait_ms)
  {
   MqlRates rates[];
   int copied=0;
   if(timeframe!=PERIOD_CURRENT && bars>=1 && bars<=BRIDGE_HISTORY_BARS_MAX && before_ms>0 && EnsureSymbol(symbol))
     {
      if(!ReadBars(symbol,timeframe,bars,before_ms,rates,copied,(ulong)wait_ms))
        {
         SendCorrelatedHistoryError(request_id,"history page synchronization timed out");
         return;
        }
     }
   StopReadClock();
   SendHistorySnapshotFrame(request_id,symbol,timeframe_name,rates,copied,bars,true,before_ms);
  }

// The newest `bars` candles with no anchor. The host sends the chart's window
// here; its deadline is the app's initial history deadline.
void HandleHistoryWindowRequest(const string request_id,const string symbol,const string timeframe_name,const ENUM_TIMEFRAMES timeframe,const long bars)
  {
   if(bars<1 || bars>BRIDGE_HISTORY_BARS_MAX)
     {
      SendProtocolError("INVALID_MESSAGE","unsupported history request");
      return;
     }
   // A symbol this terminal does not have fails just this request: the error
   // carries the request id, so the host clears it and keeps the session.
   if(!EnsureSymbol(symbol))
     {
      SendCorrelatedHistoryError(request_id,"symbol not available");
      return;
     }
   MqlRates rates[];
   int copied=0;
   if(!ReadBars(symbol,timeframe,bars,0,rates,copied,BRIDGE_INITIAL_HISTORY_SYNC_TIMEOUT_MS))
     {
      SendCorrelatedHistoryError(request_id,"history synchronization timed out");
      return;
     }
   StopReadClock();
   SendHistorySnapshotFrame(request_id,symbol,timeframe_name,rates,copied,bars,false,0);
  }

//--- Tick history -------------------------------------------------------

// A page that does not fit the negotiated frame budget is the one tick failure
// the host reports apart from a read that failed.
string TickFailureCode(const string reason)
  {
   return (StringFind(reason,"frame")>=0 ? "FRAME_TOO_LARGE" : "INTERNAL_ERROR");
  }

void FailTickHistory(const string reason)
  {
   const string request_id=g_tick_request;
   CancelTickHistory();
   PrintFormat("BetterChartsHistoryReader tick request failed: id=%s reason=%s",request_id,reason);
   SendRequestError(request_id,TickFailureCode(reason),reason,"tick history error send failed");
  }

string TickJsonFields(const MqlTick &tick,const int digits)
  {
   return StringFormat("\"time_ms\":%I64d,\"bid\":\"%s\",\"ask\":\"%s\",\"last\":\"%s\",\"volume\":%I64u,\"volume_real\":\"%s\",\"flags\":%u",
                       tick.time_msc,DoubleToString(tick.bid,digits),DoubleToString(tick.ask,digits),DoubleToString(tick.last,digits),tick.volume,DoubleToString(tick.volume_real,8),(uint)tick.flags);
  }

string TickJson(const MqlTick &tick,const int digits)
  {
   return "{"+TickJsonFields(tick,digits)+"}";
  }

// The accepted prefix of one read page, shared by both summary modes: at most
// `max_ticks` records before `to_ms`, and an incomplete page drops its final
// millisecond, which the next request reads again from `through_ms`.
void AcceptTickPagePrefix()
  {
   const int copied=ArraySize(g_tick_page);
   g_tick_accepted=(int)MathMin(copied,g_tick_max);
   while(g_tick_accepted>0 && g_tick_page[g_tick_accepted-1].time_msc>=g_tick_to) g_tick_accepted--;
   g_tick_through=g_tick_to;
   if(g_tick_complete) return;
   g_tick_through=(g_tick_accepted>0 ? g_tick_page[g_tick_accepted-1].time_msc : g_tick_from);
   while(g_tick_accepted>0 && g_tick_page[g_tick_accepted-1].time_msc>=g_tick_through) g_tick_accepted--;
   if(g_tick_accepted==0) g_tick_through=g_tick_from;
  }

bool GrowTickPayload(const int required)
  {
   if(required<0 || required>(int)g_max_frame_bytes) return false;
   const int current=ArraySize(g_tick_payload);
   if(required<=current) return true;
   // Geometric growth bounds total copied bytes, including high-cardinality
   // summaries. Fixed-size growth repeatedly copies an ever larger prefix.
   const long target=MathMax((long)required,MathMax((long)65536,(long)current*2));
   const int capacity=(int)MathMin((long)g_max_frame_bytes,target);
   return ArrayResize(g_tick_payload,capacity)==capacity;
  }

// Appends one already-serialized JSON fragment to the tick-history frame
// buffer, shared by the summary modes.
bool AppendTickPayload(const string entry)
  {
   uchar bytes[];
   if(!Utf8Bytes(entry,bytes)) return false;
   const int size=ArraySize(bytes);
   if(size>(int)g_max_frame_bytes-g_tick_payload_size) return false;
   if(!GrowTickPayload(g_tick_payload_size+size)) return false;
   ArrayCopy(g_tick_payload,bytes,g_tick_payload_size,0,size);
   g_tick_payload_size+=size;
   return true;
  }

// Grows the tick payload for `bytes` more record bytes and the envelope suffix a
// raw page writes straight into the buffer after its records.
bool ReserveRecordBytes(const int bytes)
  {
   if(bytes<0 || bytes>(int)g_max_frame_bytes-g_tick_payload_size-BRIDGE_TICK_SUFFIX_BYTES) return false;
   return GrowTickPayload(g_tick_payload_size+bytes+BRIDGE_TICK_SUFFIX_BYTES);
  }

// Appends ASCII text straight into the tick payload, one byte per character;
// only ASCII text reaches this writer.
bool AppendAsciiText(const string text)
  {
   const int length=StringLen(text);
   if(!ReserveRecordBytes(length)) return false;
   for(int index=0;index<length;index++) g_tick_payload[g_tick_payload_size++]=(uchar)StringGetCharacter(text,index);
   return true;
  }

// Appends the decimal digits of an unsigned value, with no sign.
bool AppendUnsignedDigits(const ulong value)
  {
   uchar digit_bytes[20];
   int count=0;
   ulong rest=value;
   do
     {
      digit_bytes[count++]=(uchar)('0'+rest%10);
      rest/=10;
     }
   while(rest>0);
   if(!ReserveRecordBytes(count)) return false;
   for(int index=count-1;index>=0;index--) g_tick_payload[g_tick_payload_size++]=digit_bytes[index];
   return true;
  }

// Appends the digits of `value` right-aligned in exactly `digits` columns, so a
// scaled fraction keeps its leading zeros.
bool AppendFixedDigits(const ulong value,const int digits)
  {
   uchar digit_bytes[BRIDGE_FAST_DECIMAL_MAX_DIGITS];
   ulong rest=value;
   for(int index=digits-1;index>=0;index--)
     {
      digit_bytes[index]=(uchar)('0'+rest%10);
      rest/=10;
     }
   if(!ReserveRecordBytes(digits)) return false;
   for(int index=0;index<digits;index++) g_tick_payload[g_tick_payload_size++]=digit_bytes[index];
   return true;
  }

// Whether `value` lands on the decimal grid of `digits` places; `grid_value` is
// then its scaled integer, the value DoubleToString rounds it to.
bool FastDecimalGridValue(const double value,const int digits,const double scale,ulong &grid_value)
  {
   DoubleBits bits;
   bits.value=value;
   if(digits<0 || digits>BRIDGE_FAST_DECIMAL_MAX_DIGITS || !MathIsValidNumber(value) || bits.bits<0) return false;
   const double scaled=value*scale;
   if(scaled>=BRIDGE_FAST_DECIMAL_MAX_SCALED || MathAbs(scaled-MathRound(scaled))>BRIDGE_DECIMAL_GRID_TOLERANCE) return false;
   grid_value=(ulong)MathRound(scaled);
   return true;
  }

// A decimal takes the fast path only on the digit grid, where DoubleToString
// rounds to the same digits; every other value takes DoubleToString itself.
bool AppendDecimalText(const double value,const int digits,const double scale,const ulong unit)
  {
   ulong grid_value=0;
   if(!FastDecimalGridValue(value,digits,scale,grid_value)) return AppendAsciiText(DoubleToString(value,digits));
   if(!AppendUnsignedDigits(grid_value/unit)) return false;
   if(digits==0) return true;
   return AppendAsciiText(".") && AppendFixedDigits(grid_value%unit,digits);
  }

// Powers of ten built by repeated multiplication, so the small integer powers a
// symbol's digits need stay exact.
void TenPowers(const int digits,double &scale,ulong &unit)
  {
   scale=1.0;
   unit=1;
   for(int digit=0;digit<digits;digit++)
     {
      scale*=10.0;
      unit*=10;
     }
  }

TickRecordScales TickScalesFor(const int price_digits)
  {
   TickRecordScales scales;
   scales.price_digits=price_digits;
   TenPowers(price_digits,scales.price_scale,scales.price_unit);
   TenPowers(BRIDGE_VOLUME_REAL_DIGITS,scales.volume_scale,scales.volume_unit);
   return scales;
  }

// A millisecond timestamp; a negative one keeps the sign %I64d prints.
bool AppendTickTime(const long time_msc)
  {
   if(time_msc<0) return AppendAsciiText(StringFormat("%I64d",time_msc));
   return AppendUnsignedDigits((ulong)time_msc);
  }

// The raw tick record straight into the payload: the bytes TickJson writes,
// without its per-tick string, StringFormat calls or UTF-8 copy.
bool AppendFastTickRecord(const MqlTick &tick,const TickRecordScales &scales)
  {
   return AppendAsciiText("{\"time_ms\":") &&
          AppendTickTime(tick.time_msc) &&
          AppendAsciiText(",\"bid\":\"") &&
          AppendDecimalText(tick.bid,scales.price_digits,scales.price_scale,scales.price_unit) &&
          AppendAsciiText("\",\"ask\":\"") &&
          AppendDecimalText(tick.ask,scales.price_digits,scales.price_scale,scales.price_unit) &&
          AppendAsciiText("\",\"last\":\"") &&
          AppendDecimalText(tick.last,scales.price_digits,scales.price_scale,scales.price_unit) &&
          AppendAsciiText("\",\"volume\":") &&
          AppendUnsignedDigits(tick.volume) &&
          AppendAsciiText(",\"volume_real\":\"") &&
          AppendDecimalText(tick.volume_real,BRIDGE_VOLUME_REAL_DIGITS,scales.volume_scale,scales.volume_unit) &&
          AppendAsciiText("\",\"flags\":") &&
          AppendUnsignedDigits((ulong)tick.flags) &&
          AppendAsciiText("}");
  }

bool AppendTextTickRecord(const MqlTick &tick,const int digits)
  {
   if(!AppendTickPayload(TickJson(tick,digits))) return false;
   // The page writes its envelope suffix straight into the buffer after the
   // records, so the buffer keeps room for it.
   return GrowTickPayload(g_tick_payload_size+BRIDGE_TICK_SUFFIX_BYTES);
  }

// Copies out the record bytes appended since `start` and rolls the payload back
// to it, so the page can compare the two tick writers before trusting either.
void TakeRecordSlice(const int start,uchar &record_bytes[])
  {
   const int size=g_tick_payload_size-start;
   ArrayResize(record_bytes,size);
   if(size>0) ArrayCopy(record_bytes,g_tick_payload,0,start,size);
   g_tick_payload_size=start;
  }

// The page proves the fast tick writer against the text writer on its first
// record before using it: a fast writer that disagrees prints both spellings,
// so a wrong fast path is visible and the page takes the text path.
bool FastTickEncodingMatches(const MqlTick &tick,const TickRecordScales &scales)
  {
   const int start=g_tick_payload_size;
   const bool fast_written=AppendFastTickRecord(tick,scales);
   uchar fast_bytes[];
   TakeRecordSlice(start,fast_bytes);
   const bool text_written=AppendTextTickRecord(tick,scales.price_digits);
   uchar text_bytes[];
   TakeRecordSlice(start,text_bytes);
   if(!fast_written || !text_written) return false;
   const int fast_size=ArraySize(fast_bytes);
   const int text_size=ArraySize(text_bytes);
   bool identical=(fast_size==text_size);
   for(int index=0;identical && index<fast_size;index++) identical=(fast_bytes[index]==text_bytes[index]);
   if(identical) return true;
   PrintFormat("BetterChartsHistoryReader fast tick encoding mismatch: fast=%s slow=%s",CharArrayToString(fast_bytes,0,fast_size),CharArrayToString(text_bytes,0,text_size));
   return false;
  }

// The ticks of a read that lie inside the range: the copy starts at `from_ms`, so
// every tick at or after the range end is a suffix of it.
int TickRangePrefix(const MqlTick &ticks[],const int copied,const long to_ms)
  {
   int count=copied;
   while(count>0 && ticks[count-1].time_msc>=to_ms) count--;
   return count;
  }

// Tells the bridge EA that MT5 serves this symbol's recent ticks. A read whose last
// tick read is older than the recent window proves nothing about them, and neither
// does a read that found none. Every such read marks again, because the bridge EA
// drops the marks when the broker link is lost.
void MarkTicksReady(const MqlTick &ticks[],const int copied)
  {
   if(copied<=0) return;
   const long last_quote_ms=SymbolInfoInteger(g_tick_symbol,SYMBOL_TIME_MSC);
   if(last_quote_ms<=0) return;
   if(ticks[copied-1].time_msc+BRIDGE_RECENT_TICKS_MS<last_quote_ms) return;
   const string mark=BRIDGE_TICKS_READY_PREFIX+g_tick_symbol;
   GlobalVariableTemp(mark);
   GlobalVariableSet(mark,1.0);
  }

// One tick page, read with CopyTicks from `from_ms` and one tick past the page
// bound, so a page costs at most max_ticks+1 ticks however many ticks the range
// holds. A symbol MT5 is still synchronizing, or a failed read, is retried until
// the deadline; the answer is then the correlated error the EA sends for a read
// it could not finish.
bool ReadTickPage()
  {
   const ulong deadline=GetTickCount64()+BRIDGE_HISTORY_READ_DEADLINE_MS;
   const ulong first_ms=(ulong)MathMax(g_tick_from,(long)BRIDGE_TICK_READ_FLOOR_MS);
   MqlTick ticks[];
   int copied=-1;
   while(!IsStopped())
     {
      if(SymbolIsSynchronized(g_tick_symbol))
        {
         ResetLastError();
         copied=CopyTicks(g_tick_symbol,ticks,COPY_TICKS_ALL,first_ms,(uint)(g_tick_max+1));
         const int read_error=GetLastError();
         if(copied>=0)
           {
            // MT5 returns the ticks it has so far with ERR_HISTORY_TIMEOUT when its
            // own synchronization wait ran out, so only a no-error read is proof.
            g_tick_synchronized=(read_error==0);
            break;
           }
        }
      if(GetTickCount64()>=deadline) break;
      Sleep(BRIDGE_HISTORY_READ_RETRY_MS);
     }
   if(copied<0)
     {
      FailTickHistory("tick history synchronization timed out");
      return false;
     }
   MarkTicksReady(ticks,copied);
   // The read asked for one tick past the page bound, so the in-range prefix
   // covers the whole range exactly when it did not fill that bound: fewer ticks
   // mean the range, or the history behind it, ended there.
   const int in_range=TickRangePrefix(ticks,copied,g_tick_to);
   g_tick_complete=(in_range<=(int)g_tick_max);
   const int used=(int)MathMin((long)in_range,g_tick_max);
   if(ArrayResize(ticks,used)!=used)
     {
      FailTickHistory("tick buffer allocation failed");
      return false;
     }
   if(!ArraySwap(g_tick_page,ticks))
     {
      FailTickHistory("tick buffer allocation failed");
      return false;
     }
   return true;
  }

bool PrepareRawTickPayload()
  {
   const int digits=(int)SymbolInfoInteger(g_tick_symbol,SYMBOL_DIGITS);
   const string tick_size=DoubleToString(SymbolInfoDouble(g_tick_symbol,SYMBOL_TRADE_TICK_SIZE),digits);
   const string header=SessionEnvelopePrefix("tick_history_snapshot","ea-ticks-")+
                       StringFormat("{\"request_id\":\"%s\",\"symbol\":\"%s\",\"from_ms\":%I64d,\"to_ms\":%I64d,\"tick_size\":\"%s\",\"synchronized\":%s,\"ticks\":[",JsonEscape(g_tick_request),JsonEscape(g_tick_symbol),g_tick_from,g_tick_to,tick_size,(g_tick_synchronized ? "true" : "false"));
   uchar header_bytes[];
   if(!Utf8Bytes(header,header_bytes)) { FailTickHistory("invalid tick history envelope"); return false; }
   // Reserve the larger false-complete suffix; true is one byte shorter.
   g_tick_budget=(int)g_max_frame_bytes-ArraySize(header_bytes)-BRIDGE_TICK_SUFFIX_BYTES;
   if(g_tick_budget<0) { FailTickHistory("tick history envelope exceeds frame limit"); return false; }
   g_tick_payload_size=ArraySize(header_bytes);
   const int reserve=(int)MathMin((long)g_max_frame_bytes,g_tick_payload_size+g_tick_max*160+BRIDGE_TICK_SUFFIX_BYTES);
   if(ArrayResize(g_tick_payload,reserve)!=reserve) { FailTickHistory("tick buffer allocation failed"); return false; }
   ArrayCopy(g_tick_payload,header_bytes,0,0,g_tick_payload_size);
   return true;
  }

void SendRawTickPage()
  {
   const TickRecordScales scales=TickScalesFor((int)SymbolInfoInteger(g_tick_symbol,SYMBOL_DIGITS));
   const int copied=ArraySize(g_tick_page);
   // The first in-range record proves the fast writer against the text writer
   // once for the page; a page with no in-range tick has nothing to encode.
   const bool fast_encoding=(copied>0 && g_tick_page[0].time_msc<g_tick_to && FastTickEncodingMatches(g_tick_page[0],scales));
   int emitted=0, bytes_used=0;
   for(int index=0;index<copied && emitted<(int)g_tick_max;index++)
     {
      if(g_tick_page[index].time_msc>=g_tick_to) break;
      const int record_start=g_tick_payload_size;
      const bool record_written=(emitted==0 || AppendAsciiText(",")) &&
                                 (fast_encoding ? AppendFastTickRecord(g_tick_page[index],scales) :
                                                  AppendTextTickRecord(g_tick_page[index],scales.price_digits));
      const int bytes=g_tick_payload_size-record_start;
      if(!record_written || bytes>g_tick_budget-bytes_used)
        {
         g_tick_payload_size=record_start;
         if(emitted==0) { FailTickHistory("tick record exceeds frame budget"); return; }
         g_tick_complete=false;
         break;
        }
      bytes_used+=bytes;
      emitted++;
     }
   const string suffix=(g_tick_complete ? "],\"complete\":true}}" : "],\"complete\":false}}");
   uchar suffix_bytes[];
   if(!Utf8Bytes(suffix,suffix_bytes)) { FailTickHistory("invalid tick envelope suffix"); return; }
   ArrayCopy(g_tick_payload,suffix_bytes,g_tick_payload_size,0,ArraySize(suffix_bytes));
   g_tick_payload_size+=ArraySize(suffix_bytes);
   const int payload_size=g_tick_payload_size;
   const ulong send_started_ms=GetTickCount64();
   if(!SendPayloadBytes(g_tick_payload,g_tick_payload_size)) { DisconnectAndRetry("tick history snapshot send failed"); return; }
   PrintFormat("BetterChartsHistoryReader tick page delivered: source=ticks mode=raw records=%d bytes=%d complete=%s synchronized=%s %s",emitted,payload_size,(g_tick_complete ? "yes" : "no"),(g_tick_synchronized ? "yes" : "no"),PageTimings(send_started_ms));
   CancelTickHistory();
  }

// Buckets by the integer tick-of-precision (value*10^digits) instead of a
// formatted string; the price is formatted once per distinct bucket on output.
bool AddPriceCount(CHashMap<long,int> &price_index,const double value,const double scale,const uint total,const uint bid,const uint ask,const bool bid_seen)
  {
   const long price=(long)MathRound(value*scale);
   int index=0;
   if(!price_index.TryGetValue(price,index))
     {
      index=g_price_count;
      if(index>=ArraySize(g_prices) || !price_index.Add(price,index)) return false;
      g_prices[index].price=value;
      g_prices[index].total=0;
      g_prices[index].bid=0;
      g_prices[index].ask=0;
      g_prices[index].bid_seen=false;
      g_price_count++;
     }
   g_prices[index].total+=total;
   g_prices[index].bid+=bid;
   g_prices[index].ask+=ask;
   g_prices[index].bid_seen=(g_prices[index].bid_seen || bid_seen);
   return true;
  }

// Exact price counts of one page. An unusually broad price set that does not fit
// the frame budget is answered as the raw page of the same read, never sampled.
void SendPriceTickPage()
  {
   AcceptTickPagePrefix();
   if(ArrayResize(g_prices,g_tick_accepted*2)!=g_tick_accepted*2)
     { FailTickHistory("price counter allocation failed"); return; }
   // A page-local index: CHashMap::Clear keeps its buckets at peak size, so the index
   // is released with the page instead.
   CHashMap<long,int> price_index;
   g_tick_rejected=0;
   const int digits=(int)SymbolInfoInteger(g_tick_symbol,SYMBOL_DIGITS);
   const double scale=MathPow(10.0,digits);
   for(int index=0;index<g_tick_accepted;index++)
     {
      const double bid=g_tick_page[index].bid,ask=g_tick_page[index].ask;
      const double low=MathMin(bid,ask),high=MathMax(bid,ask);
      if(index==0) { g_tick_min_quote=low; g_tick_max_quote=high; }
      else { g_tick_min_quote=MathMin(g_tick_min_quote,low); g_tick_max_quote=MathMax(g_tick_max_quote,high); }
      const bool valid=(bid>0 && ask>0);
      const bool bid_changed=((g_tick_page[index].flags&TICK_FLAG_BID)!=0);
      const bool ask_changed=((g_tick_page[index].flags&TICK_FLAG_ASK)!=0);
      if(!valid) g_tick_rejected++;
      if(!AddPriceCount(price_index,bid,scale,(valid && (bid_changed || ask_changed) ? 1 : 0),(valid && bid_changed ? 1 : 0),0,true) ||
         (valid && ask_changed && !AddPriceCount(price_index,ask,scale,0,0,1,false)))
        { FailTickHistory("price counter allocation failed"); return; }
     }
   const string tick_size=DoubleToString(SymbolInfoDouble(g_tick_symbol,SYMBOL_TRADE_TICK_SIZE),digits);
   const string header=SessionEnvelopePrefix("tick_price_history_snapshot","ea-ticks-")+
                       StringFormat("{\"request_id\":\"%s\",\"symbol\":\"%s\",\"from_ms\":%I64d,\"to_ms\":%I64d,\"tick_size\":\"%s\",\"prices\":[",JsonEscape(g_tick_request),JsonEscape(g_tick_symbol),g_tick_from,g_tick_to,tick_size);
   if(!AppendTickPayload(header)) { FailTickHistory("price envelope exceeds frame limit"); return; }
   for(int index=0;index<g_price_count;index++)
     {
      const string entry=StringFormat("%s{\"price\":\"%s\",\"total\":%u,\"bid\":%u,\"ask\":%u,\"bid_seen\":%s}",(index>0 ? "," : ""),DoubleToString(g_prices[index].price,digits),g_prices[index].total,g_prices[index].bid,g_prices[index].ask,(g_prices[index].bid_seen ? "true" : "false"));
      // An unusually broad price set can exceed the frame budget. Reuse the
      // already-read page through the raw path without sampling or another read.
      if(StringLen(entry)+512>(int)g_max_frame_bytes-g_tick_payload_size || !AppendTickPayload(entry))
        {
         g_tick_aggregate=false;
         price_index.Clear();
         ArrayFree(g_prices);
         g_price_count=0;
         if(PrepareRawTickPayload()) SendRawTickPage();
         return;
        }
     }
   const string low=(g_tick_accepted>0 ? "\""+DoubleToString(g_tick_min_quote,digits)+"\"" : "null");
   const string high=(g_tick_accepted>0 ? "\""+DoubleToString(g_tick_max_quote,digits)+"\"" : "null");
   const string suffix=StringFormat("],\"complete\":%s,\"through_ms\":%I64d,\"loaded_ticks\":%d,\"rejected_ticks\":%u,\"min_quote\":%s,\"max_quote\":%s}}",(g_tick_complete ? "true" : "false"),g_tick_through,g_tick_accepted,g_tick_rejected,low,high);
   if(!AppendTickPayload(suffix)) { FailTickHistory("price envelope exceeds frame limit"); return; }
   const int payload_size=g_tick_payload_size;
   const ulong send_started_ms=GetTickCount64();
   if(!SendPayloadBytes(g_tick_payload,g_tick_payload_size)) { DisconnectAndRetry("tick price snapshot send failed"); return; }
   PrintFormat("BetterChartsHistoryReader tick page delivered: source=ticks mode=prices records=%d prices=%d bytes=%d complete=%s %s",g_tick_accepted,g_price_count,payload_size,(g_tick_complete ? "yes" : "no"),PageTimings(send_started_ms));
   CancelTickHistory();
  }

//--- Footprint counts: per-price buy/sell totals of the counted trades -----

double FootprintPositivePrice(const double value)
  { return (MathIsValidNumber(value) && value>0.0 ? value : 0.0); }

// Whether a record reports a last trade; a last-built feed counts only these.
bool ReportsLastTrade(const MqlTick &tick)
  { return ((tick.flags&(TICK_FLAG_LAST|TICK_FLAG_BUY|TICK_FLAG_SELL))!=0 || tick.volume!=0); }

// The weight of a counted trade, or zero when the tick is no trade of the basis.
double FootprintTradeWeight(const MqlTick &tick)
  {
   if(g_footprint_last_basis && !ReportsLastTrade(tick)) return 0.0;
   if(g_footprint_real_volume)
     {
      if(tick.volume_real>0.0) return tick.volume_real;
      return (tick.volume!=0 ? (double)tick.volume : 0.0);
     }
   return ((g_footprint_last_basis || tick.volume!=0 || (tick.flags&TICK_FLAG_BID)!=0) ? 1.0 : 0.0);
  }

// Where a counted trade trades: a last-built symbol's last, else the bid of a
// bid-built one, which stands in the last when the feed quotes no bid.
double FootprintTradePrice(const MqlTick &tick,bool &priced)
  {
   const double last=FootprintPositivePrice(tick.last);
   if(g_footprint_last_basis) { priced=(last>0.0); return last; }
   const double bid=FootprintPositivePrice(tick.bid);
   priced=(bid>0.0 || last>0.0);
   return (bid>0.0 ? bid : last);
  }

// A bar open restarts the tick rule with no carry; the answer keeps the carry
// of the last counted trade, so the next page continues the rule from there.
void RestartFootprintTickRule()
  {
   g_footprint_has_carry=false;
   g_footprint_carry_price=0.0;
   g_footprint_carry_key=0;
   g_footprint_carry_side="";
  }

// The counted ticks arrive in time order, so the bar index only moves forward:
// a tick at or after a named open belongs to that bar, and the tick rule starts
// there with no carry.
void AdvanceFootprintBar(const long time_msc)
  {
   while(g_footprint_bar_index+1<g_footprint_bar_count &&
         g_footprint_bars[g_footprint_bar_index+1].open_ms<=time_msc)
     {
      g_footprint_bar_index++;
      RestartFootprintTickRule();
     }
  }

// The level key packs the bar index above the price key, so one hash index holds
// every bar's levels and one sort orders them bar by bar.
long FootprintLevelKey(const long price_key)
  { return ((long)g_footprint_bar_index<<BRIDGE_FOOTPRINT_LEVEL_BAR_SHIFT)+price_key; }

// The tick rule against the carry: up is a buy, down a sell, the carry's own
// price keeps its side, and a page with no carry buys. Prices compare by their
// decimal key, so equal spellings of one value stay equal.
string FootprintTickRuleSide(const long key)
  {
   if(!g_footprint_has_carry) return "buy";
   if(key>g_footprint_carry_key) return "buy";
   if(key<g_footprint_carry_key) return "sell";
   return g_footprint_carry_side;
  }

// The side of a counted trade: exactly one of its own flags, else the quote rule
// against its own mid, else the tick rule against the carry. A last within half a
// point of the mid — a mid rounded to the price's digits — names no side.
string FootprintTradeSide(const MqlTick &tick,const long key,const double scale)
  {
   const bool buy_flag=((tick.flags&TICK_FLAG_BUY)!=0);
   const bool sell_flag=((tick.flags&TICK_FLAG_SELL)!=0);
   if(buy_flag && !sell_flag) return "buy";
   if(sell_flag && !buy_flag) return "sell";
   const double last=FootprintPositivePrice(tick.last);
   const double bid=FootprintPositivePrice(tick.bid);
   const double ask=FootprintPositivePrice(tick.ask);
   if(last>0.0 && bid>0.0 && ask>0.0)
     {
      const long last_key=(long)MathRound(last*scale);
      const long mid_key=(long)MathRound((bid+ask)/2.0*scale);
      if(last_key-mid_key>BRIDGE_FOOTPRINT_HALF_POINT) return "buy";
      if(mid_key-last_key>BRIDGE_FOOTPRINT_HALF_POINT) return "sell";
     }
   return FootprintTickRuleSide(key);
  }

// Adds one trade's weight to its price's level, creating the level when the
// price is first seen; `key` is the traded price in tenths of a digit.
bool AddFootprintWeight(CHashMap<long,int> &footprint_index,const double price,const long key,const double weight,const bool is_buy)
  {
   int index=0;
   if(!footprint_index.TryGetValue(key,index))
     {
      index=g_footprint_level_count;
      if(index>=ArraySize(g_footprint_levels) || !footprint_index.Add(key,index)) return false;
      g_footprint_levels[index].price=price;
      g_footprint_levels[index].buy=0.0;
      g_footprint_levels[index].sell=0.0;
      g_footprint_keys[index]=key;
      g_footprint_level_count++;
     }
   if(is_buy) g_footprint_levels[index].buy+=weight;
   else g_footprint_levels[index].sell+=weight;
   return true;
  }

// A level's volume: whole trades in tick-count mode, the reported lots with
// real volume.
string FootprintVolumeText(const double volume)
  {
   if(g_footprint_real_volume) return DoubleToString(volume,8);
   return StringFormat("%.0f",volume);
  }

string FootprintCarryJson(const int price_digits)
  {
   if(!g_footprint_answer_has_carry) return "null";
   return StringFormat("{\"price\":\"%s\",\"side\":\"%s\"}",DoubleToString(g_footprint_answer_price,price_digits),g_footprint_answer_side);
  }

// The answer orders its levels by bar and price, which the packed level key
// makes one ascending sort. ArraySort needs a plain numeric array, so the keys
// are sorted and the hash index maps each back to its level.
void SortFootprintLevels()
  {
   ArrayResize(g_footprint_keys,g_footprint_level_count);
   ArraySort(g_footprint_keys);
  }

// Counts one accepted tick into the page: its traded price, its side and its
// weight; a tick that is no trade, or trades nowhere, adds nothing. Every
// counted trade becomes the carry the answer returns. `failure` names why a
// trade could not be counted.
bool CountFootprintTick(CHashMap<long,int> &footprint_index,const int index,const double scale,string &failure)
  {
   failure="";
   AdvanceFootprintBar(g_tick_page[index].time_msc);
   const double weight=FootprintTradeWeight(g_tick_page[index]);
   if(weight<=0.0) return true;
   bool priced=false;
   const double price=FootprintTradePrice(g_tick_page[index],priced);
   if(!priced) return true;
   const long price_key=(long)MathRound(price*scale);
   // A price key that reached the bar stride would alias another bar's level.
   if(price_key<=0 || price_key>=BRIDGE_FOOTPRINT_LEVEL_STRIDE)
     {
      failure="footprint price key out of range";
      return false;
     }
   const string side=FootprintTradeSide(g_tick_page[index],price_key,scale);
   if(!AddFootprintWeight(footprint_index,price,FootprintLevelKey(price_key),weight,side=="buy"))
     {
      failure="footprint level allocation failed";
      return false;
     }
   g_footprint_trades++;
   if(g_footprint_bar_count>0) g_footprint_bars[g_footprint_bar_index].trades++;
   g_footprint_has_carry=true;
   g_footprint_carry_price=price;
   g_footprint_carry_key=price_key;
   g_footprint_carry_side=side;
   g_footprint_answer_has_carry=true;
   g_footprint_answer_price=price;
   g_footprint_answer_side=side;
   return true;
  }

// Appends one JSON fragment of the footprint answer unless the frame budget
// cannot hold it; an answer that does not fit fails rather than being sampled.
bool AppendFootprintFragment(const string fragment)
  {
   if(StringLen(fragment)+512>(int)g_max_frame_bytes-g_tick_payload_size) return false;
   return AppendTickPayload(fragment);
  }

// One level of the answer; `first` suppresses the separating comma.
bool AppendFootprintLevel(const int index,const bool first,const int price_digits)
  {
   const string entry=StringFormat("%s{\"price\":\"%s\",\"buy\":\"%s\",\"sell\":\"%s\"}",(first ? "" : ","),DoubleToString(g_footprint_levels[index].price,price_digits),FootprintVolumeText(g_footprint_levels[index].buy),FootprintVolumeText(g_footprint_levels[index].sell));
   return AppendFootprintFragment(entry);
  }

// One bar of a multi-bar answer: its own open, its counted trades and the level
// list that follows, which the caller closes.
bool AppendFootprintBar(const int bar)
  {
   const string entry=StringFormat("%s{\"open_ms\":%I64d,\"trade_ticks\":%d,\"levels\":[",(g_footprint_emit_bar>=0 ? "," : ""),g_footprint_bars[bar].open_ms,g_footprint_bars[bar].trades);
   return AppendFootprintFragment(entry);
  }

// Counts the accepted ticks into per-price buy/sell totals and streams the
// levels out. A request that named bar opens keeps the top-level levels empty
// and answers one level list per bar, ascending by open; a bar that counted no
// trade carries no level and is left out.
void SendFootprintTickPage()
  {
   AcceptTickPagePrefix();
   const int capacity=g_tick_accepted;
   if(ArrayResize(g_footprint_levels,capacity)!=capacity || ArrayResize(g_footprint_keys,capacity)!=capacity)
     { FailTickHistory("footprint level allocation failed"); return; }
   // A page-local index: CHashMap::Clear keeps its buckets at peak size, so the index
   // is released with the page instead.
   CHashMap<long,int> footprint_index;
   g_footprint_level_count=0;
   g_footprint_trades=0;
   for(int bar=0;bar<g_footprint_bar_count;bar++) g_footprint_bars[bar].trades=0;
   g_footprint_bar_index=0;
   g_footprint_emit_bar=-1;
   g_footprint_bar_levels=0;
   const int digits=(int)SymbolInfoInteger(g_tick_symbol,SYMBOL_DIGITS);
   const double scale=MathPow(10.0,digits+1);
   // The request's carry arrives as decimal text; its key is where the tick rule
   // compares it against this page's prices.
   if(g_footprint_has_carry) g_footprint_carry_key=(long)MathRound(g_footprint_carry_price*scale);
   for(int index=0;index<g_tick_accepted;index++)
     {
      string failure="";
      if(!CountFootprintTick(footprint_index,index,scale,failure)) { FailTickHistory(failure); return; }
     }
   SortFootprintLevels();
   const string tick_size=DoubleToString(SymbolInfoDouble(g_tick_symbol,SYMBOL_TRADE_TICK_SIZE),digits);
   const string prefix=SessionEnvelopePrefix("tick_footprint_history_snapshot","ea-ticks-")+
                       StringFormat("{\"request_id\":\"%s\",\"symbol\":\"%s\",\"from_ms\":%I64d,\"to_ms\":%I64d,\"tick_size\":\"%s\",\"complete\":%s,\"through_ms\":%I64d,\"loaded_ticks\":%d,\"trade_ticks\":%d,\"carry\":%s",JsonEscape(g_tick_request),JsonEscape(g_tick_symbol),g_tick_from,g_tick_to,tick_size,(g_tick_complete ? "true" : "false"),g_tick_through,g_tick_accepted,g_footprint_trades,FootprintCarryJson(digits+1));
   const string header=prefix+(g_footprint_bar_count>0 ? ",\"levels\":[],\"bars\":[" : ",\"levels\":[");
   if(!AppendTickPayload(header)) { FailTickHistory("footprint envelope exceeds frame limit"); return; }
   for(int slot=0;slot<g_footprint_level_count;slot++)
     {
      if(g_footprint_bar_count>0)
        {
         const int bar=(int)(g_footprint_keys[slot]>>BRIDGE_FOOTPRINT_LEVEL_BAR_SHIFT);
         // The sorted keys are bar by bar, so a new bar closes the previous one.
         if(bar!=g_footprint_emit_bar)
           {
            if(g_footprint_emit_bar>=0 && !AppendFootprintFragment("]}"))
              { FailTickHistory("footprint bars exceed frame limit"); return; }
            if(!AppendFootprintBar(bar)) { FailTickHistory("footprint bars exceed frame limit"); return; }
            g_footprint_emit_bar=bar;
            g_footprint_bar_levels=0;
           }
        }
      int level=0;
      if(!footprint_index.TryGetValue(g_footprint_keys[slot],level))
        { FailTickHistory("footprint level index lost"); return; }
      if(!AppendFootprintLevel(level,g_footprint_bar_levels==0,digits+1))
        { FailTickHistory("footprint levels exceed frame limit"); return; }
      g_footprint_bar_levels++;
     }
   if(g_footprint_emit_bar>=0 && !AppendFootprintFragment("]}"))
     { FailTickHistory("footprint bars exceed frame limit"); return; }
   if(!AppendTickPayload("]}}")) { FailTickHistory("footprint envelope exceeds frame limit"); return; }
   const int payload_size=g_tick_payload_size;
   const ulong send_started_ms=GetTickCount64();
   if(!SendPayloadBytes(g_tick_payload,g_tick_payload_size)) { DisconnectAndRetry("tick footprint snapshot send failed"); return; }
   PrintFormat("BetterChartsHistoryReader tick page delivered: source=ticks mode=footprint records=%d trades=%d levels=%d bytes=%d complete=%s %s",g_tick_accepted,g_footprint_trades,g_footprint_level_count,payload_size,(g_tick_complete ? "yes" : "no"),PageTimings(send_started_ms));
   CancelTickHistory();
  }

// The request's optional tick-rule carry: the price and side of the last
// counted trade before this page. A carry whose price is not a positive number
// or whose side is neither buy nor sell rejects the request rather than guessing
// a side.
bool ParseFootprintCarry(const string json,bool &has_carry,double &price,string &side)
  {
   has_carry=false;
   price=0.0;
   side="";
   const string price_text=JsonStringField(json,"price");
   const string side_text=JsonStringField(json,"side");
   // The carry's price and side are the request's only fields of those names,
   // and a request without a carry carries neither.
   if(price_text=="" && side_text=="") return true;
   if(!ParsePositiveDecimal(price_text,price)) return false;
   if(side_text!="buy" && side_text!="sell") return false;
   has_carry=true;
   side=side_text;
   return true;
  }

// The request's optional bar split: `bar_opens` names the strictly ascending
// opens inside the range and `first_open_ms`, required with them, the open of
// the bar the range starts in. A violation rejects the request instead of
// guessing a bar boundary; without `bar_opens` the page counts one bar.
bool ParseFootprintBars(const string json,const long from_ms,const long to_ms,long &opens[],int &count,long &first_open_ms)
  {
   count=0;
   first_open_ms=from_ms;
   if(!ParseJsonIntegerArray(json,"bar_opens",opens,BRIDGE_FOOTPRINT_MAX_BARS,count)) return false;
   if(count==0) return true;
   first_open_ms=JsonIntegerField(json,"first_open_ms",-1);
   if(first_open_ms<0 || first_open_ms>from_ms) return false;
   for(int i=0;i<count;i++)
     {
      if(opens[i]<=from_ms || opens[i]>=to_ms) return false;
      if(i>0 && opens[i]<=opens[i-1]) return false;
     }
   return true;
  }

// Installs the request's bars after the queue reset cleared the page, so every
// bar starts counting its own trades at zero.
bool InstallFootprintBars(const long &opens[],const int count,const long first_open_ms)
  {
   if(count<=0) return true;
   const int bars=count+1;
   if(ArrayResize(g_footprint_bars,bars)!=bars) return false;
   g_footprint_bars[0].open_ms=first_open_ms;
   g_footprint_bars[0].trades=0;
   for(int i=0;i<count;i++)
     {
      g_footprint_bars[i+1].open_ms=opens[i];
      g_footprint_bars[i+1].trades=0;
     }
   g_footprint_bar_count=bars;
   return true;
  }

// Accepts one tick history request into this program's single tick slot. The
// page is read and answered right after, on the service's own thread.
bool QueueTickHistory(const string request_id,const string symbol,const long from_ms,const long to_ms,const long max_ticks,const bool price_counts=false)
  {
   if((price_counts && !g_price_counts_enabled) || !EnsureSymbol(symbol) || from_ms<0 || to_ms<=from_ms || max_ticks<1 || max_ticks>(long)g_max_ticks_per_page)
     {
      SendProtocolError("INVALID_MESSAGE","unsupported tick history request");
      return false;
     }
   CancelTickHistory();
   g_tick_request=request_id;
   g_tick_aggregate=price_counts;
   g_tick_symbol=symbol;
   g_tick_from=from_ms;
   g_tick_to=to_ms;
   g_tick_max=max_ticks;
   Print("BetterChartsHistoryReader tick history queued");
   return true;
  }

// A footprint page counts the same read into per-price buy/sell totals. It
// shares the one tick slot with the other modes, so no mode inherits another's
// state. A request may name a run of bars, which the page counts and answers one
// level list each.
bool QueueFootprintHistory(const string request_id,const string symbol,const long from_ms,const long to_ms,const long max_ticks,const string json)
  {
   if(!g_footprint_counts_enabled)
     {
      SendProtocolError("INVALID_MESSAGE","unsupported tick history request");
      return false;
     }
   bool has_carry=false;
   double carry_price=0.0;
   string carry_side="";
   long bar_opens[];
   int bar_count=0;
   long first_open_ms=0;
   if(!ParseFootprintCarry(json,has_carry,carry_price,carry_side) ||
      !ParseFootprintBars(json,from_ms,to_ms,bar_opens,bar_count,first_open_ms))
     {
      SendProtocolError("INVALID_MESSAGE","unsupported tick history request");
      return false;
     }
   // Queueing clears the previous request; this request's carry and bars are
   // installed after that reset.
   if(!QueueTickHistory(request_id,symbol,from_ms,to_ms,max_ticks,false)) return false;
   g_tick_footprint=true;
   g_footprint_real_volume=JsonBooleanIsTrue(json,"real_volume");
   g_footprint_last_basis=(JsonStringField(json,"price_basis")=="last");
   g_footprint_has_carry=has_carry;
   g_footprint_carry_price=carry_price;
   g_footprint_carry_side=carry_side;
   // The answer reports the request's carry until a counted trade replaces it.
   g_footprint_answer_has_carry=has_carry;
   g_footprint_answer_price=carry_price;
   g_footprint_answer_side=carry_side;
   if(!InstallFootprintBars(bar_opens,bar_count,first_open_ms))
     {
      FailTickHistory("footprint bar allocation failed");
      return false;
     }
   return true;
  }

// One tick request answered in one pass: the service has its own thread, so no
// work slice and no prefetch are needed.
void ServeTickHistoryPage()
  {
   if(!ReadTickPage()) return;
   StopReadClock();
   if(g_tick_aggregate) { SendPriceTickPage(); return; }
   if(g_tick_footprint) { SendFootprintTickPage(); return; }
   if(PrepareRawTickPayload()) SendRawTickPage();
  }

//--- Frame dispatch and the service loop ---------------------------------

void HandleFrame(const string json)
  {
   const string type=ControlType(json);
   if(type=="history_hello_ack")
     {
      const string session_id=JsonStringField(json,"session_id");
      if(session_id=="")
        {
         DisconnectAndRetry("history_hello_ack has no session_id");
         return;
        }
      const long frame_bytes=JsonIntegerField(json,"max_frame_bytes",BRIDGE_MAX_FRAME);
      const long page_ticks=JsonIntegerField(json,"max_ticks_per_page",BRIDGE_DEFAULT_MAX_TICKS_PER_PAGE);
      if(frame_bytes<1024 || frame_bytes>(long)InpBridgeMaxFrameMiB*1048576 ||
         page_ticks<1 || page_ticks>(long)InpBridgeMaxTicksPerPage)
        {
         DisconnectAndRetry("invalid negotiated transfer limits");
         return;
        }
      g_max_frame_bytes=(uint)frame_bytes;
      g_max_ticks_per_page=(uint)page_ticks;
      g_price_counts_enabled=JsonBooleanIsTrue(json,"tick_price_counts");
      g_footprint_counts_enabled=JsonBooleanIsTrue(json,"tick_footprint_counts");
      // The service holds no chart symbol of its own, so the negotiated
      // `other_symbol_series` needs no gate here: every symbol it is asked for is
      // served the same way.
      g_session_id=session_id;
      g_state=BRIDGE_READY;
      g_backoff_index=0;
      Print("BetterChartsHistoryReader handshake acknowledged");
     }
   else if(type=="heartbeat_ack") g_last_rx_ms=GetTickCount64();
   else if(type=="history_request")
     {
      StartPageClock();
      const string request_id=JsonStringField(json,"id");
      const string symbol=JsonStringField(json,"symbol");
      const string timeframe=JsonStringField(json,"timeframe");
      const long bars=JsonIntegerField(json,"bars",0);
      const long before_ms=JsonIntegerField(json,"before_ms",-1);
      ENUM_TIMEFRAMES requested_timeframe=PERIOD_CURRENT;
      if(before_ms>0)
        {
         // Lazy loading: this reads older candles only.
         long wait_ms=0;
         if(!ParseHistoryWaitMs(json,wait_ms))
           {
            SendProtocolError("INVALID_MESSAGE","unsupported history request");
           }
         else
           {
            ParseTimeframe(timeframe,requested_timeframe);
            HandleHistoryPageRequest(request_id,symbol,timeframe,requested_timeframe,bars,before_ms,wait_ms);
           }
        }
      else if(!ParseTimeframe(timeframe,requested_timeframe)) SendProtocolError("INVALID_MESSAGE","unsupported timeframe");
      else HandleHistoryWindowRequest(request_id,symbol,timeframe,requested_timeframe,bars);
     }
   else if(type=="tick_history_request")
     {
      StartPageClock();
      const string request_id=JsonStringField(json,"id");
      const string symbol=JsonStringField(json,"symbol");
      const long from_ms=JsonIntegerField(json,"from_ms",-1);
      const long to_ms=JsonIntegerField(json,"to_ms",-1);
      const long max_ticks=JsonIntegerField(json,"max_ticks",0);
      // `footprint_counts` selects the per-price buy/sell answer; a request
      // without it keeps the raw or the price-count page.
      const bool queued=(JsonBooleanIsTrue(json,"footprint_counts") ?
                         QueueFootprintHistory(request_id,symbol,from_ms,to_ms,max_ticks,json) :
                         QueueTickHistory(request_id,symbol,from_ms,to_ms,max_ticks,JsonBooleanIsTrue(json,"price_counts")));
      if(queued) ServeTickHistoryPage();
     }
   else if(type=="error") HandleRefusal(json);
   // The single place a served request finishes: a history or tick request may
   // have blocked for the whole read deadline, so its idle clock and its overdue
   // heartbeat resume here, never before the read.
   if(type=="history_request" || type=="tick_history_request") ResumeAfterBlockingRead();
   else g_last_rx_ms=GetTickCount64();
  }

void ReadAvailable()
  {
   uchar chunk[];
   ArrayResize(chunk,BRIDGE_READ_CHUNK);
   for(int pass=0;pass<8;pass++)
     {
      const uint available=SocketIsReadable(g_socket);
      if(available==0) break;
      uint read_length=available;
      if(read_length>BRIDGE_READ_CHUNK) read_length=BRIDGE_READ_CHUNK;
      const int n=SocketRead(g_socket,chunk,read_length,50);
      if(n==0) break;
      if(n<0) { DisconnectAndRetry("socket read failed"); return; }
      if(!AppendReceived(chunk,n)) { DisconnectAndRetry("receive buffer limit exceeded"); return; }
      g_last_rx_ms=GetTickCount64();
     }
   while(g_state!=BRIDGE_DISCONNECTED)
     {
      string json;
      if(!TakeFrame(json))
        {
         if(g_rx_size>=4 && FrameLength()==0) DisconnectAndRetry("zero-length frame");
         else if(g_rx_size>=4 && FrameLength()>g_max_frame_bytes) DisconnectAndRetry("frame length exceeds limit");
         break;
        }
      HandleFrame(json);
     }
  }

bool TransferLimitsValid()
  {
   return (InpBridgeMaxFrameMiB>=1 && InpBridgeMaxFrameMiB<=2047 &&
           InpBridgeMaxTicksPerPage>=1 && InpBridgeMaxTicksPerPage<=262144);
  }

// One timer turn: read the socket, check the clocks and heartbeat. A blocking
// history or tick read runs on this EA's own thread, so the bridge EA on its
// chart keeps running.
void RunLoopTurn()
  {
   if(g_state==BRIDGE_DISCONNECTED)
     {
      TryConnect();
      if(g_state==BRIDGE_DISCONNECTED) return;
     }
   if(!SocketIsConnected(g_socket))
     {
      DisconnectAndRetry("socket is no longer connected");
      return;
     }
   ReadAvailable();
   if(g_state==BRIDGE_DISCONNECTED) return;
   if(g_state==BRIDGE_READY && DisconnectIfAccountIdentityChanged()) return;
   const ulong now=GetTickCount64();
   if(g_state==BRIDGE_HELLO_SENT && now-g_connected_ms>BRIDGE_HANDSHAKE_TIMEOUT_MS)
     {
      DisconnectAndRetry("handshake timeout");
      return;
     }
   if(now-g_last_rx_ms>BRIDGE_IDLE_TIMEOUT_MS)
     {
      DisconnectAndRetry("heartbeat timeout");
      return;
     }
   // Sent while the service is not inside a blocking read, which is what keeps
   // the connection alive between requests.
   if(g_state==BRIDGE_READY && now-g_last_heartbeat_ms>=BRIDGE_HEARTBEAT_MS)
     {
      if(!SendHeartbeat())
        {
         DisconnectAndRetry("heartbeat send failed");
         return;
        }
      g_last_heartbeat_ms=now;
     }
  }

// Whether our experts opened this chart and the user added nothing to it since.
bool OwnChartIsEmpty()
  {
   if(!GlobalVariableCheck(BRIDGE_OWN_CHART_PREFIX+IntegerToString(ChartID()))) return false;
   if(ChartGetInteger(0,CHART_WINDOWS_TOTAL)!=1 || ChartIndicatorsTotal(0,0)!=0) return false;
   return ObjectsTotal(0)==0;
  }

// Closes a chart our experts opened together with its mark, so no mark outlives its chart.
void CloseOwnChart(const long chart)
  {
   GlobalVariableDel(BRIDGE_OWN_CHART_PREFIX+IntegerToString(chart));
   ChartClose(chart);
  }

// Stops this copy. MT5 would keep its chart in the profile as an empty one, so a chart
// our experts opened is closed with it; a chart the user opened or uses stays.
void LeaveChart()
  {
   ExpertRemove();
   if(!OwnChartIsEmpty()) return;
   CloseOwnChart(ChartID());
  }

// The mark a copy on `chart` keeps in the terminal: a temporary global variable, so
// it vanishes when the terminal closes.
string AliveMark(const long chart)
  {
   return BRIDGE_READER_ALIVE_PREFIX+IntegerToString(chart);
  }

// Creates the copy's own mark as a temporary variable, so it never outlives the
// terminal, and stamps it with `now`.
void RefreshAliveMark(const ulong now)
  {
   const string mark=AliveMark(ChartID());
   GlobalVariableTemp(mark);
   GlobalVariableSet(mark,(double)now);
  }

// MT5 runs one reader per chart, so of two copies the newer chart keeps the
// history connection and the older copy stops: the highest chart id never gives
// way, so two copies can never both leave. The copies are found by the marks they
// refresh every second, never by asking another chart: a chart function on another
// chart waits for that chart's queue, and never returns when the chart is closing.
bool GiveWayToNewerCopy(const ulong now)
  {
   const long own_chart=ChartID();
   long newer=-1;
   for(int index=0;index<GlobalVariablesTotal();index++)
     {
      const string name=GlobalVariableName(index);
      if(StringFind(name,BRIDGE_READER_ALIVE_PREFIX)!=0) continue;
      const long chart=StringToInteger(StringSubstr(name,StringLen(BRIDGE_READER_ALIVE_PREFIX)));
      if(chart<=own_chart) continue;
      double alive_ms=0;
      if(!GlobalVariableGet(name,alive_ms)) continue;
      // A copy that stopped refreshing its mark is stuck in a read or gone.
      if(now>(ulong)alive_ms+BRIDGE_READER_ALIVE_MAX_AGE_MS) continue;
      newer=chart;
     }
   if(newer<0) return false;
   PrintFormat("BetterChartsHistoryReader on chart %I64d gives way to the newer copy on chart %I64d",own_chart,newer);
   LeaveChart();
   return true;
  }

int OnInit()
  {
   if(!TransferLimitsValid())
     {
      Print("BetterChartsHistoryReader: invalid transfer limit inputs");
      return INIT_PARAMETERS_INCORRECT;
     }
   PrintFormat("BetterChartsHistoryReader %s: host=%s port=%u",BRIDGE_HISTORY_READER_VERSION,InpBridgeHost,InpBridgePort);
   g_next_connect_ms=0;
   // MT5 drops a variable unused for four weeks, so refresh the mark of a chart our experts opened.
   if(GlobalVariableCheck(BRIDGE_OWN_CHART_PREFIX+IntegerToString(ChartID())))
      GlobalVariableSet(BRIDGE_OWN_CHART_PREFIX+IntegerToString(ChartID()),1.0);
   if(!EventSetMillisecondTimer(BRIDGE_IDLE_MS))
     {
      Print("BetterChartsHistoryReader: timer unavailable");
      return INIT_FAILED;
     }
   return INIT_SUCCEEDED;
  }

void OnTimer()
  {
   const ulong now=GetTickCount64();
   if(now-g_last_duplicate_check_ms>=BRIDGE_DUPLICATE_CHECK_MS)
     {
      g_last_duplicate_check_ms=now;
      RefreshAliveMark(now);
      if(GiveWayToNewerCopy(now)) return;
     }
   RunLoopTurn();
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   CloseConnection();
   // The chart is the user's from the moment the EA leaves it, so its mark goes.
   if(reason==REASON_REMOVE || reason==REASON_CHARTCLOSE) GlobalVariableDel(BRIDGE_OWN_CHART_PREFIX+IntegerToString(ChartID()));
   // A stopped copy serves nobody, so no other copy may give way to it.
   GlobalVariableDel(AliveMark(ChartID()));
   Print("BetterChartsHistoryReader stopped");
  }
//+------------------------------------------------------------------+
