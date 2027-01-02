//+------------------------------------------------------------------+
//| BetterChartsBridge.mq5                                           |
//| MT5 bridge: market data and guarded trading commands.   |
//+------------------------------------------------------------------+
#property strict
#define BRIDGE_EXPERT_VERSION "1.032"
#property version BRIDGE_EXPERT_VERSION
#property description "Better Charts MT5 bridge: market data and trading commands."

#include <Trade\Trade.mqh>
#include <Generic\HashMap.mqh>

input string InpBridgeHost  = "127.0.0.1";
input ushort InpBridgePort  = 8765;
input string InpBridgeToken = "";
input uint InpBridgeMaxFrameMiB = 8;
input uint InpBridgeMaxTicksPerPage = 262144;
input bool InpBridgeTimingLog = false;

#define BRIDGE_PROTOCOL_VERSION 1
#define BRIDGE_MAX_FRAME        1048576
#define BRIDGE_READ_CHUNK       4096
#define BRIDGE_SEND_CHUNK       65536
// Keep command ingress responsive even when the chart symbol is quiet. MT5
// delivers real-time millisecond timers no faster than roughly 10-16 ms, so
// 20 ms avoids asking Wine for an unattainable cadence while cutting the old
// worst-case polling delay from 100 ms to about 20 ms.
#define BRIDGE_TIMER_MS         20
// Symbol-search work per timer turn. It must leave room in each turn for the
// heartbeat, quotes and order commands, which run every turn.
#define BRIDGE_TICK_WORK_SLICE_MS 12
// The most one timer turn spends on the feeds of the charts beside the active
// one, so a queued order command never waits for all of them.
#define BRIDGE_FEED_WORK_SLICE_MS 12
// The watchlist's round period and the most one timer turn spends on it, so the
// list never delays an order command or the active chart.
#define BRIDGE_WATCH_POLL_MS 250
#define BRIDGE_WATCH_WORK_SLICE_MS 4
// MarketSessionOpen walks the broker's session table, so a watched symbol asks
// it at most this often.
#define BRIDGE_WATCH_SESSION_MS 2000
// The characters one watch_quotes frame may spend on entries; the negotiated
// half-frame bound may tighten it.
#define BRIDGE_WATCH_FRAME_CHARS 65536
// The timing log prints one line per period of this length.
#define BRIDGE_TIMING_PERIOD_MS 10000
// The charts the app may follow at once.
#define BRIDGE_MAX_CHART_FEEDS  8
#define BRIDGE_BAR_FALLBACK_MS  1000
#define BRIDGE_ACCOUNT_POLL_MS  500
#define BRIDGE_PORTFOLIO_POLL_MS 250
#define BRIDGE_CONNECT_TIMEOUT  500
#define BRIDGE_HEARTBEAT_MS     2000
#define BRIDGE_HANDSHAKE_TIMEOUT_MS 3000
#define BRIDGE_IDLE_TIMEOUT_MS  6000
// MT5 never saves the chart a [StartUp] configuration opens, so an EA started
// there moves to an ordinary chart; the app deletes the template (with the token).
#define BRIDGE_HANDOFF_TEMPLATE "BetterChartsBridgeHandoff"
// A second copy would steal the bridge session, so look for one every second.
#define BRIDGE_DUPLICATE_CHECK_MS 1000
// The app acks only the version it installs, so an accepted copy marks its chart
// with a temporary global variable that tells a stale copy it does not run there.
#define BRIDGE_EXPERT_NAME_PREFIX "BetterChartsBridge"
#define BRIDGE_ACCEPTED_PREFIX    "BetterChartsBridge.accepted."
// The history reader marks a symbol whose recent ticks it has read with a temporary
// global variable of this prefix; the name is shared with BetterChartsHistoryReader.
#define BRIDGE_TICKS_READY_PREFIX "BetterChartsTicksReady."
// Marks a chart our experts opened, so a copy leaving it may close it; a global
// variable survives a restart, like the chart, and the name is shared with
// BetterChartsHistoryReader.
#define BRIDGE_OWN_CHART_PREFIX "BetterChartsOwnChart."
// MT5 runs one EA per chart and a [StartUp] configuration starts only this one, so the bridge opens the reader itself.
#define BRIDGE_HISTORY_READER_NAME "BetterChartsHistoryReader"
// The bridge's own chart template (in MQL5\Files, without .tpl), rewritten to start the reader.
#define BRIDGE_READER_TEMPLATE "BetterChartsHistoryReaderStart"
// A bound on the template read, so a damaged file cannot exhaust memory.
#define BRIDGE_READER_TEMPLATE_MAX_BYTES 1048576
// How long an opened chart may take to show the history reader.
#define BRIDGE_READER_ATTACH_TIMEOUT_MS 15000
// Wait after a failed open, so a refusing terminal is not flooded with charts.
#define BRIDGE_READER_RETRY_MS 60000
// The reader only answers requests, so the period of its own chart is arbitrary.
#define BRIDGE_READER_CHART_PERIOD PERIOD_H1

enum BridgeState { BRIDGE_DISCONNECTED=0, BRIDGE_CONNECTING=1, BRIDGE_HELLO_SENT=2, BRIDGE_READY=3 };
int g_socket=INVALID_HANDLE;
CTrade g_trade;
BridgeState g_state=BRIDGE_DISCONNECTED;
uchar g_rx[];
uint g_rx_size=0;
ulong g_next_connect_ms=0, g_connected_ms=0, g_last_rx_ms=0, g_last_heartbeat_ms=0;
ulong g_last_account_poll_ms=0, g_last_portfolio_poll_ms=0;
int g_backoff_index=0;
bool g_warned_oversize=false;
bool g_handoff_pending=false;
ulong g_last_duplicate_check_ms=0;
// Set once the app acknowledged this copy; it means "the app accepts this
// version", not "holds the session now", so a disconnect keeps it.
bool g_accepted=false;
// The chart the bridge opened for the reader, and the clocks of its attach
// window and of the wait after a failed open (0 = no chart, 0 = no wait).
long g_reader_chart=0;
ulong g_reader_opened_ms=0;
ulong g_reader_retry_after_ms=0;
ulong g_message_id=0;
ulong g_heartbeat_sequence=0;
uint g_max_frame_bytes=BRIDGE_MAX_FRAME;
uint g_max_ticks_per_page=5000;
// Negotiated per session in hello_ack; a partial close is refused unless true.
bool g_partial_close_enabled=false;
// Negotiated per session in hello_ack; no live tick stream is pushed unless true.
bool g_tick_stream_enabled=false;
// Negotiated per session in hello_ack; no watchlist prices are pushed unless true.
bool g_watch_quotes_enabled=false;
ulong g_trade_sequence=0;
string g_session_id="";
// One followed chart symbol's live quote and the millisecond its next
// tick_stream frame starts at (0 = not anchored yet), which the host matches
// against its own live windows. Quotes and ticks go out once per symbol,
// however many charts follow it.
struct SymbolFeed
  {
   string  symbol;
   bool    have_last_quote;
   MqlTick last_quote;
   long    tick_stream_from_ms;
   ulong   last_bar_poll_ms;
  };
// One followed chart's bars: the symbol and timeframe of that chart and the
// newest bar already sent, so bars go out once per symbol and timeframe.
struct BarFeed
  {
   string          symbol;
   string          timeframe_name;
   ENUM_TIMEFRAMES timeframe;
   bool            have_last_bar;
   MqlRates        last_bar;
  };
SymbolFeed g_symbol_feeds[];
BarFeed g_bar_feeds[];
// The symbol orders are placed on and the heartbeat's market_session.
string g_active_symbol="";
// Where the next turn's round over the feeds beside the active one starts, so
// every followed symbol gets its turn.
int g_next_symbol_feed=0;
string g_identity_login="";
string g_identity_server="";
// The trading permission the app was last told, by the hello or a
// trading_permission frame.
bool g_reported_trading_enabled=false;
// The terminal lost its broker connection since the hello.
bool g_broker_link_dropped=false;
// The broker link state the ready-tick marks were last cleared for.
bool g_ready_ticks_link_up=false;
string g_last_account_payload="";
bool g_have_account_snapshot=false;
string g_last_portfolio_payload="";
bool g_have_portfolio_snapshot=false;

#define BRIDGE_COMMAND_QUEUE_MAX      32
#define BRIDGE_COMMAND_REGISTRY_MAX   512
#define BRIDGE_COMMAND_ACK_TIMEOUT_MS 10000
// Keep the legacy filename so renaming the EA preserves command recovery.
#define BRIDGE_COMMAND_JOURNAL        "TradeCanvasBridge.commands.log"

// Last known durable state of one trading command (idempotency registry).
struct BridgeCommandRecord
  {
   string command_id;
   string payload_hash;
   string status;
   long   at_update;
   long   retcode;
   long   last_error;
   string broker_order_id;
   string deal_id;
   string position_id;
   string filled_volume;
   string message;
   long   updated_at_ms;
  };

// One validated inbound execution request waiting in the sequential queue.
struct BridgeCommandRequest
  {
   string kind;
   string command_id;
   string payload_hash;
   string draft_id;
   string account_login;
   string broker_server;
   string symbol;
   string side;
   string order_kind;
   string volume;
   string entry;
   string stop_loss;
   string take_profit;
   // bridge-v1 additive extension: absent fields mean gtc / no limit_price.
   string time_in_force;
   string limit_price;
   string target_kind;
   string target_id;
   string price;
   string position_id;
   string order_id;
  };

BridgeCommandRecord g_commands[];
BridgeCommandRequest g_queue[BRIDGE_COMMAND_QUEUE_MAX];
int g_queue_count=0;
bool g_inflight=false;
string g_inflight_id="";
ulong g_inflight_since_ms=0;
string g_watch_id="";
string g_watch_kind="";
string g_watch_symbol="";
ulong g_watch_order=0;
ulong g_watch_position=0;
double g_watch_volume=0.0;
double g_watch_filled=0.0;

// Totals of the current timing-log period; every duration is in microseconds.
struct BridgeTimingPeriod
  {
   ulong turns;
   ulong turn_total_us;
   ulong turn_longest_us;
   ulong turn_gap_longest_us;
   ulong commands;
   ulong command_wait_total_us;
   ulong command_wait_longest_us;
  };
BridgeTimingPeriod g_timing_period={};
ulong g_timing_period_started_us=0;
ulong g_timing_turn_started_us=0;
ulong g_timing_previous_turn_started_us=0;
// Whether a previous turn has started, so the first turn has no gap.
bool g_timing_have_previous_turn=false;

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
   if(g_backoff_index<4) g_backoff_index++;
   g_next_connect_ms=GetTickCount64()+(ulong)seconds*1000;
  }

void CloseConnection()
  {
   ResetChartFeeds();
   ResetWatchedSymbols();
   ClearPendingSymbolSearch();
   ClearPendingSymbolInfo();
   if(g_socket!=INVALID_HANDLE)
     {
      SocketClose(g_socket);
      g_socket=INVALID_HANDLE;
     }
   g_state=BRIDGE_DISCONNECTED;
   g_rx_size=0;
   ArrayFree(g_rx);
  }

void DisconnectAndRetry(const string reason)
  {
   if(reason!="") PrintFormat("BetterChartsBridge disconnected: %s",reason);
   CloseConnection();
   ScheduleReconnect();
  }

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
   // Most escaped values (symbols, ids, versions, timeframes) hold nothing a
   // JSON string must escape, so the common case returns the input untouched
   // instead of rebuilding it one character at a time.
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
      Print("BetterChartsBridge rejected zero-length frame");
      return false;
     }
   if(length>g_max_frame_bytes)
     {
      if(!g_warned_oversize) Print("BetterChartsBridge rejected oversized frame");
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

string ControlType(const string json)
  {
   // Same allowlist as before: `"type":"<name>"` with or without a space after
   // the colon.
   static string types[]=
     {
      "hello_ack","heartbeat_ack","history_request","tick_history_request","chart_feed_request","chart_feeds_request",
      "watch_quotes_request","symbol_search_request","symbol_info_request","risk_quote_request",
      "order_check_request","reconcile_request","order_submit_request",
      "order_modify_request","order_close_request","order_cancel_request","error"
     };
   for(int i=0;i<ArraySize(types);i++)
     {
      if(StringFind(json,"\"type\":\""+types[i]+"\"")>=0 || StringFind(json,"\"type\": \""+types[i]+"\"")>=0) return types[i];
     }
   return "";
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

// MT5's standard periods, shared by parsing and capability advertisement.
ENUM_TIMEFRAMES g_supported_timeframes[]={
   PERIOD_M1,PERIOD_M2,PERIOD_M3,PERIOD_M4,PERIOD_M5,PERIOD_M6,
   PERIOD_M10,PERIOD_M12,PERIOD_M15,PERIOD_M20,PERIOD_M30,
   PERIOD_H1,PERIOD_H2,PERIOD_H3,PERIOD_H4,PERIOD_H6,PERIOD_H8,PERIOD_H12,
   PERIOD_D1,PERIOD_W1,PERIOD_MN1
};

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

string SupportedTimeframesJson()
  {
   string result="[";
   for(int i=0;i<ArraySize(g_supported_timeframes);i++)
     {
      if(i>0) result+=",";
      result+="\""+StringSubstr(EnumToString(g_supported_timeframes[i]),7)+"\"";
     }
   return result+"]";
  }

// Advertise the same permission snapshot used when accepting and dispatching orders.
bool TradingEnabled()
  {
   return TerminalInfoInteger(TERMINAL_CONNECTED)!=0 &&
          TerminalInfoInteger(TERMINAL_TRADE_ALLOWED)!=0 &&
          MQLInfoInteger(MQL_TRADE_ALLOWED)!=0 &&
          AccountInfoInteger(ACCOUNT_LOGIN)!=0 &&
          AccountInfoInteger(ACCOUNT_TRADE_ALLOWED)!=0 &&
          AccountInfoInteger(ACCOUNT_TRADE_EXPERT)!=0;
  }

// One weekday row of `SymbolInfoSessionTrade`, checked against `offset`
// seconds from that row's midnight. Rows may cross midnight: the terminal
// shifts `to` into the next day (e.g. 22:00-03:00 => to = 97200), and the
// defensive `end<=start` branch tolerates a terminal that omits the shift.
bool SessionRowOpen(const string symbol,const ENUM_DAY_OF_WEEK day,const ulong offset)
  {
   datetime from=0,to=0;
   for(uint index=0;index<16;index++)
     {
      if(!SymbolInfoSessionTrade(symbol,day,index,from,to)) break;
      const ulong start=(ulong)from;
      ulong end=(ulong)to;
      if(end<=start) end+=86400;
      if(offset>=start && offset<end) return true;
     }
   return false;
  }

// Broker trade-session check for one symbol at the current server time. The
// current weekday is checked with the elapsed seconds since midnight; the
// previous weekday is checked with a day added, so an overnight session that
// started before midnight still counts. `SYMBOL_TRADE_MODE_DISABLED` closes
// the symbol outright (holidays/unscheduled closures). Uses TimeTradeServer()
// — TimeCurrent() is the last quote time and stops advancing when closed.
bool MarketSessionOpen(const string symbol)
  {
   if(symbol=="" || SymbolInfoInteger(symbol,SYMBOL_EXIST)==0) return false;
   if(SymbolInfoInteger(symbol,SYMBOL_TRADE_MODE)==SYMBOL_TRADE_MODE_DISABLED) return false;
   MqlDateTime parts;
   const datetime server_time=TimeTradeServer();
   if(!TimeToStruct(server_time,parts)) return false;
   const ulong since_midnight=(ulong)server_time%86400;
   const ENUM_DAY_OF_WEEK today=(ENUM_DAY_OF_WEEK)parts.day_of_week;
   if(SessionRowOpen(symbol,today,since_midnight)) return true;
   const ENUM_DAY_OF_WEEK previous=(ENUM_DAY_OF_WEEK)((parts.day_of_week+6)%7);
   return SessionRowOpen(symbol,previous,since_midnight+86400);
  }

// Heartbeat `market_session` fragment for one symbol; `null` until a symbol is
// selected, so Rust fails closed instead of trusting no data.
string MarketSessionJson(const string symbol)
  {
   if(symbol=="") return "null";
   const long trade_mode=SymbolInfoInteger(symbol,SYMBOL_TRADE_MODE);
   const bool is_open=(trade_mode!=SYMBOL_TRADE_MODE_DISABLED && MarketSessionOpen(symbol));
   return StringFormat("{\"symbol\":\"%s\",\"is_open\":%s,\"trade_mode\":%I64d,\"server_time_ms\":%I64d}",
                       JsonEscape(symbol),(is_open?"true":"false"),trade_mode,(long)TimeTradeServer()*1000);
  }

// Heartbeat `market_sessions`: one market_session entry per followed symbol, in
// the order the feeds are followed, so the app can name every chart's session.
string MarketSessionsJson()
  {
   string sessions="[";
   for(int i=0;i<ArraySize(g_symbol_feeds);i++)
     {
      if(i>0) sessions+=",";
      sessions+=MarketSessionJson(g_symbol_feeds[i].symbol);
     }
   return sessions+"]";
  }

// Heartbeat `broker_utc_offset_minutes`: the server's UTC offset from
// TimeTradeServer()-TimeGMT(), rounded to the nearest 15 minutes (the two
// clocks are read a moment apart); `null` outside -14h..+14h so an unusable
// clock is unknown, never a wrong zone. Sent per heartbeat because DST moves it.
string BrokerUtcOffsetJson()
  {
   const long difference_seconds=(long)TimeTradeServer()-(long)TimeGMT();
   const long offset_minutes=(long)MathRound((double)difference_seconds/900.0)*15;
   if(offset_minutes<-840 || offset_minutes>840) return "null";
   return IntegerToString(offset_minutes);
  }

// JSON encoding for optional text: an empty string means "not reported", so it
// travels as JSON null.
string NullableJsonString(const string value)
  {
   return(value=="" ? "null" : "\""+JsonEscape(value)+"\"");
  }

bool SendHello()
  {
   g_message_id++;
   const string terminal_id=JsonEscape(TerminalInfoString(TERMINAL_DATA_PATH));
   const string terminal_build=IntegerToString(TerminalInfoInteger(TERMINAL_BUILD));
   const string account_login=IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN));
   const string broker_server=JsonEscape(AccountInfoString(ACCOUNT_SERVER));
   g_identity_login=account_login;
   g_identity_server=AccountInfoString(ACCOUNT_SERVER);
   // Rust reads trading_enabled from the hello first; remembered so a later
   // change is reported against what the app was told.
   g_reported_trading_enabled=TradingEnabled();
   g_broker_link_dropped=(TerminalInfoInteger(TERMINAL_CONNECTED)==0);
   string hello=StringFormat("{\"v\":%d,\"type\":\"hello\",\"id\":\"ea-%I64u\",\"session_id\":null,\"sent_at_ms\":%I64u,\"payload\":{\"token\":\"%s\",\"terminal_id\":\"%s\",\"terminal_build\":%s,\"account_login\":\"%s\",\"broker_server\":\"%s\",\"chart_symbol\":\"%s\",\"expert_version\":\"%s\",\"partial_close\":true,\"tick_stream\":true,\"chart_feeds\":true,\"watch_quotes\":true,\"supported_timeframes\":%s,\"trading_enabled\":%s,\"transfer_limits\":{\"max_frame_bytes\":%u,\"max_ticks_per_page\":%u}}}",BRIDGE_PROTOCOL_VERSION,g_message_id,(ulong)TimeGMT()*1000,JsonEscape(InpBridgeToken),terminal_id,terminal_build,account_login,broker_server,JsonEscape(_Symbol),BRIDGE_EXPERT_VERSION,SupportedTimeframesJson(),(g_reported_trading_enabled ? "true" : "false"),InpBridgeMaxFrameMiB*1048576,InpBridgeMaxTicksPerPage);
   return SendFrame(hello);
  }

// Quoted decimal string, or JSON null when the value is not a usable number
// (invalid, or negative where a negative is impossible). Unknown is never 0.
string AmountJsonOrNull(const double value,const bool allow_negative,const int digits)
  {
   if(!MathIsValidNumber(value) || (!allow_negative && value<0.0)) return "null";
   return "\""+DoubleToString(value,digits)+"\"";
  }

// Margin the order adds once filled, in the account currency. Always priced
// with the market-equivalent type (ORDER_TYPE_BUY/SELL, never the pending
// type) at the price the order fills at; the order is priced alone, so open
// positions (hedging offsets, netting) are ignored. null when MT5 cannot
// compute it.
string MarginAtFillJson(const bool is_buy,const string symbol,const double volume,const double fill_price,const int digits)
  {
   double margin=0.0;
   if(!OrderCalcMargin((is_buy ? ORDER_TYPE_BUY : ORDER_TYPE_SELL),symbol,volume,fill_price,margin)) return "null";
   return AmountJsonOrNull(margin,false,digits);
  }

// Broker company (ACCOUNT_COMPANY) or account name (ACCOUNT_NAME) for display:
// trimmed and capped at 128 characters so the app's bound always holds, an
// empty text reports null.
string AccountTextJson(const ENUM_ACCOUNT_INFO_STRING property)
  {
   string text=AccountInfoString(property);
   StringTrimLeft(text);
   StringTrimRight(text);
   if(StringLen(text)>128)
     {
      text=StringSubstr(text,0,128);
      StringTrimRight(text);
     }
   if(text=="") return "null";
   return "\""+JsonEscape(text)+"\"";
  }

// Decimal digits of the account currency: the broker's value when it is usable,
// else 2, shared by every amount field of a snapshot payload.
int AccountAmountDigits()
  {
   const int currency_digits=(int)AccountInfoInteger(ACCOUNT_CURRENCY_DIGITS);
   return (currency_digits>=0 && currency_digits<=8 ? currency_digits : 2);
  }

string AccountPayload()
  {
   const int amount_digits=AccountAmountDigits();
   const double margin=AccountInfoDouble(ACCOUNT_MARGIN);
   double margin_level=(margin>0.0 ? AccountInfoDouble(ACCOUNT_MARGIN_LEVEL) : 0.0);
   if(!MathIsValidNumber(margin_level)) margin_level=0.0;
   // Account trade mode (demo/contest/real): raw ENUM_ACCOUNT_TRADE_MODE
   // value plus its name; an unrecognized value reports "unknown".
   const long trade_mode=AccountInfoInteger(ACCOUNT_TRADE_MODE);
   string trade_mode_name="unknown";
   if(trade_mode==ACCOUNT_TRADE_MODE_DEMO) trade_mode_name="demo";
   else if(trade_mode==ACCOUNT_TRADE_MODE_CONTEST) trade_mode_name="contest";
   else if(trade_mode==ACCOUNT_TRADE_MODE_REAL) trade_mode_name="real";
   // Margin-call / stop-out levels (ACCOUNT_MARGIN_SO_CALL / ACCOUNT_MARGIN_SO_SO)
   // are percentages or deposit-currency amounts depending on
   // ACCOUNT_MARGIN_SO_MODE. An unrecognized mode reports null for all four
   // fields so the levels are never shown with a guessed unit.
   const long levels_mode=AccountInfoInteger(ACCOUNT_MARGIN_SO_MODE);
   string levels_unit="unknown";
   int levels_digits=amount_digits;
   if(levels_mode==ACCOUNT_STOPOUT_MODE_PERCENT) { levels_unit="percent"; levels_digits=4; }
   else if(levels_mode==ACCOUNT_STOPOUT_MODE_MONEY) levels_unit="money";
   const bool levels_known=(levels_unit!="unknown");
   const string margin_call_level=(levels_known ? AmountJsonOrNull(AccountInfoDouble(ACCOUNT_MARGIN_SO_CALL),false,levels_digits) : "null");
   const string stop_out_level=(levels_known ? AmountJsonOrNull(AccountInfoDouble(ACCOUNT_MARGIN_SO_SO),false,levels_digits) : "null");
   const string levels_mode_json=(levels_known ? IntegerToString(levels_mode) : "null");
   return StringFormat("{\"account_login\":\"%s\",\"broker_server\":\"%s\",\"currency\":\"%s\",\"currency_digits\":%d,\"balance\":\"%s\",\"equity\":\"%s\",\"margin\":\"%s\",\"free_margin\":\"%s\",\"margin_level\":\"%s\",\"leverage\":%d,\"margin_mode\":%d,\"trade_allowed\":%s,\"expert_allowed\":%s,\"account_trade_mode\":%I64d,\"account_trade_mode_name\":\"%s\",\"margin_call_level\":%s,\"stop_out_level\":%s,\"margin_levels_mode\":%s,\"margin_levels_unit\":\"%s\",\"account_company\":%s,\"account_name\":%s}",
                       JsonEscape(IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN))),JsonEscape(AccountInfoString(ACCOUNT_SERVER)),JsonEscape(AccountInfoString(ACCOUNT_CURRENCY)),amount_digits,
                       DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE),amount_digits),DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY),amount_digits),DoubleToString(margin,amount_digits),DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN_FREE),amount_digits),DoubleToString(margin_level,4),
                       AccountInfoInteger(ACCOUNT_LEVERAGE),AccountInfoInteger(ACCOUNT_MARGIN_MODE),(AccountInfoInteger(ACCOUNT_TRADE_ALLOWED)!=0?"true":"false"),(AccountInfoInteger(ACCOUNT_TRADE_EXPERT)!=0?"true":"false"),trade_mode,trade_mode_name,
                       margin_call_level,stop_out_level,levels_mode_json,levels_unit,AccountTextJson(ACCOUNT_COMPANY),AccountTextJson(ACCOUNT_NAME));
  }

// True when the terminal now reports a different login/server than the one the
// session was bound to at hello; every account-stamped frame is gated on this.
bool AccountIdentityChanged()
  {
   const string current_login=IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN));
   const string current_server=AccountInfoString(ACCOUNT_SERVER);
   return (g_identity_login!="" && current_login!=g_identity_login) ||
          (g_identity_server!="" && current_server!=g_identity_server);
  }

// True when `login` and `server` name the account this terminal is connected to;
// every account-stamped request is gated on it, so a stale app cannot act on a
// different account.
bool MatchesConnectedAccount(const string login,const string server)
  {
   return (login==IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) &&
           server==AccountInfoString(ACCOUNT_SERVER));
  }

// Reconnects when the account identity changed; returns true when it did, so
// the caller must stop emitting for this timer turn.
bool DisconnectIfAccountIdentityChanged()
  {
   if(!AccountIdentityChanged()) return false;
   DisconnectAndRetry("account identity changed");
   return true;
  }

// A mid-session permission change travels over the open connection, so the chart
// keeps its bars instead of reloading. A broker link the terminal lost still
// reconnects, because that reload refills the bars the chart missed meanwhile.
bool ReportTradingPermissionChange()
  {
   const bool trading_enabled=TradingEnabled();
   if(TerminalInfoInteger(TERMINAL_CONNECTED)==0) g_broker_link_dropped=true;
   if(trading_enabled==g_reported_trading_enabled) return false;
   if(g_broker_link_dropped)
     {
      DisconnectAndRetry("trading permission changed");
      return true;
     }
   if(!SendTradingPermission(trading_enabled))
     {
      DisconnectAndRetry("trading permission send failed");
      return true;
     }
   g_reported_trading_enabled=trading_enabled;
   return false;
  }

// The envelope every frame shares, up to the payload: protocol version, type,
// the message id built from `id_prefix`, the negotiated session and the send
// clock. `id_override` reuses an id the payload already carries.
string SessionEnvelopePrefix(const string type,const string id_prefix,const string id_override="")
  {
   const string message_id=(id_override!="" ? id_override : IntegerToString((long)++g_message_id));
   return StringFormat("{\"v\":1,\"type\":\"%s\",\"id\":\"%s%s\",\"session_id\":\"%s\",\"sent_at_ms\":%I64u,\"payload\":",type,id_prefix,message_id,JsonEscape(g_session_id),(ulong)TimeGMT()*1000);
  }

// One complete frame: the shared envelope prefix around the caller's payload.
string SessionEnvelope(const string type,const string id_prefix,const string payload,const string id_override="")
  {
   return SessionEnvelopePrefix(type,id_prefix,id_override)+payload+"}";
  }

// The permission the terminal grants now, stamped with the account it belongs
// to so the host matches the frame to the session it holds.
bool SendTradingPermission(const bool trading_enabled)
  {
   const string payload=StringFormat("{\"trading_enabled\":%s,\"account_login\":\"%s\",\"broker_server\":\"%s\"}",
                                     (trading_enabled ? "true" : "false"),
                                     JsonEscape(IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN))),
                                     JsonEscape(AccountInfoString(ACCOUNT_SERVER)));
   return SendFrame(SessionEnvelope("trading_permission","ea-trading-permission-",payload));
  }

bool PollAccountSnapshot()
  {
   if(g_state!=BRIDGE_READY) return true;
   if(DisconnectIfAccountIdentityChanged()) return false;
   const string payload=AccountPayload();
   if(g_have_account_snapshot && payload==g_last_account_payload) return true;
   const string snapshot=SessionEnvelope("account_snapshot","ea-account-",payload);
   if(!SendFrame(snapshot))
     {
      DisconnectAndRetry("account snapshot send failed");
      return false;
     }
   g_last_account_payload=payload;
   g_have_account_snapshot=true;
   return true;
  }

string NullablePrice(const double value,const int digits)
  { return (value==0.0 ? "null" : "\""+DoubleToString(value,digits)+"\""); }

// Actual position/order volume and entry avoid tiny reference-tick rounding.
// This is a read-only estimate in the account currency, excluding fees/swap.
string ExitProfitJson(const string symbol,const ENUM_ORDER_TYPE side,const double volume,const double entry,const double exit_price)
  {
   double profit=0.0;
   if(volume<=0.0 || entry<=0.0 || exit_price<=0.0 ||
      !OrderCalcProfit(side,symbol,volume,entry,exit_price,profit) || !MathIsValidNumber(profit)) return "null";
   return "\""+DoubleToString(profit,8)+"\"";
  }

// Lets the UI offer only splits the broker accepts; null when the symbol rule
// cannot be read, so the app treats partial close as unavailable.
string SymbolVolumeLimitJson(const string symbol,const ENUM_SYMBOL_INFO_DOUBLE property)
  {
   double limit=0.0;
   if(!SymbolInfoDouble(symbol,property,limit) || !MathIsValidNumber(limit) || limit<=0.0) return "null";
   return "\""+DoubleToString(limit,8)+"\"";
  }

string PositionJson()
  {
   const string symbol=PositionGetString(POSITION_SYMBOL);
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const long position_id=PositionGetInteger(POSITION_IDENTIFIER);
   const long ticket=PositionGetInteger(POSITION_TICKET);
   const long type=PositionGetInteger(POSITION_TYPE);
   const int amount_digits=AccountAmountDigits();
   const string metadata=StringFormat("{\"position_id\":\"%I64d\",\"ticket\":\"%I64d\",\"symbol\":\"%s\",\"side\":\"%s\",\"volume\":\"%s\",\"price_open\":\"%s\",\"price_current\":\"%s\",\"stop_loss\":%s,\"take_profit\":%s,\"profit\":\"%s\",\"swap\":\"%s\",\"time_ms\":%I64d,\"magic\":\"%I64d\"}",position_id,ticket,JsonEscape(symbol),(type==POSITION_TYPE_BUY?"buy":"sell"),DoubleToString(PositionGetDouble(POSITION_VOLUME),8),DoubleToString(PositionGetDouble(POSITION_PRICE_OPEN),digits),DoubleToString(PositionGetDouble(POSITION_PRICE_CURRENT),digits),NullablePrice(PositionGetDouble(POSITION_SL),digits),NullablePrice(PositionGetDouble(POSITION_TP),digits),DoubleToString(PositionGetDouble(POSITION_PROFIT),amount_digits),DoubleToString(PositionGetDouble(POSITION_SWAP),amount_digits),PositionGetInteger(POSITION_TIME_MSC),PositionGetInteger(POSITION_MAGIC));
   const ENUM_ORDER_TYPE side=(type==POSITION_TYPE_BUY ? ORDER_TYPE_BUY : ORDER_TYPE_SELL);
   const double volume=PositionGetDouble(POSITION_VOLUME);
   const double entry=PositionGetDouble(POSITION_PRICE_OPEN);
   return StringSubstr(metadata,0,StringLen(metadata)-1)+",\"stop_loss_profit\":"+
          ExitProfitJson(symbol,side,volume,entry,PositionGetDouble(POSITION_SL))+",\"take_profit_profit\":"+
          ExitProfitJson(symbol,side,volume,entry,PositionGetDouble(POSITION_TP))+",\"volume_min\":"+
          SymbolVolumeLimitJson(symbol,SYMBOL_VOLUME_MIN)+",\"volume_step\":"+
          SymbolVolumeLimitJson(symbol,SYMBOL_VOLUME_STEP)+"}";
  }

string OrderTypeName(const long type)
  {
   if(type==ORDER_TYPE_BUY_LIMIT) return "buy_limit";
   if(type==ORDER_TYPE_SELL_LIMIT) return "sell_limit";
   if(type==ORDER_TYPE_BUY_STOP) return "buy_stop";
   if(type==ORDER_TYPE_SELL_STOP) return "sell_stop";
   if(type==ORDER_TYPE_BUY_STOP_LIMIT) return "buy_stop_limit";
   if(type==ORDER_TYPE_SELL_STOP_LIMIT) return "sell_stop_limit";
   if(type==ORDER_TYPE_BUY) return "buy";
   if(type==ORDER_TYPE_SELL) return "sell";
   return "unknown";
  }

bool IsPendingOrderType(const long type)
  {
   return type==ORDER_TYPE_BUY_LIMIT || type==ORDER_TYPE_SELL_LIMIT ||
          type==ORDER_TYPE_BUY_STOP || type==ORDER_TYPE_SELL_STOP ||
          type==ORDER_TYPE_BUY_STOP_LIMIT || type==ORDER_TYPE_SELL_STOP_LIMIT;
  }

string OrderStateName(const long state)
  {
   if(state==ORDER_STATE_STARTED) return "started";
   if(state==ORDER_STATE_PLACED) return "placed";
   if(state==ORDER_STATE_CANCELED) return "canceled";
   if(state==ORDER_STATE_PARTIAL) return "partial";
   if(state==ORDER_STATE_FILLED) return "filled";
   if(state==ORDER_STATE_REJECTED) return "rejected";
   if(state==ORDER_STATE_EXPIRED) return "expired";
   return "unknown";
  }

string OrderJson()
  {
   const string symbol=OrderGetString(ORDER_SYMBOL);
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const long expiration=OrderGetInteger(ORDER_TIME_EXPIRATION);
   const string metadata=StringFormat("{\"order_id\":\"%I64d\",\"symbol\":\"%s\",\"order_type\":\"%s\",\"state\":\"%s\",\"volume_initial\":\"%s\",\"volume_current\":\"%s\",\"price_open\":\"%s\",\"price_current\":\"%s\",\"stop_loss\":%s,\"take_profit\":%s,\"time_setup_ms\":%I64d,\"expiration_ms\":%s,\"magic\":\"%I64d\"}",OrderGetInteger(ORDER_TICKET),JsonEscape(symbol),OrderTypeName(OrderGetInteger(ORDER_TYPE)),OrderStateName(OrderGetInteger(ORDER_STATE)),DoubleToString(OrderGetDouble(ORDER_VOLUME_INITIAL),8),DoubleToString(OrderGetDouble(ORDER_VOLUME_CURRENT),8),DoubleToString(OrderGetDouble(ORDER_PRICE_OPEN),digits),DoubleToString(OrderGetDouble(ORDER_PRICE_CURRENT),digits),NullablePrice(OrderGetDouble(ORDER_SL),digits),NullablePrice(OrderGetDouble(ORDER_TP),digits),OrderGetInteger(ORDER_TIME_SETUP_MSC),(expiration==0?"null":IntegerToString(expiration*1000)),OrderGetInteger(ORDER_MAGIC));
   const ENUM_ORDER_TYPE side=(StringFind(OrderTypeName(OrderGetInteger(ORDER_TYPE)),"buy_")==0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL);
   const double volume=OrderGetDouble(ORDER_VOLUME_CURRENT);
   const long order_type=OrderGetInteger(ORDER_TYPE);
   const double entry=(order_type==ORDER_TYPE_BUY_STOP_LIMIT || order_type==ORDER_TYPE_SELL_STOP_LIMIT ?
                       OrderGetDouble(ORDER_PRICE_STOPLIMIT) : OrderGetDouble(ORDER_PRICE_OPEN));
   return StringSubstr(metadata,0,StringLen(metadata)-1)+",\"stop_loss_profit\":"+
          ExitProfitJson(symbol,side,volume,entry,OrderGetDouble(ORDER_SL))+",\"take_profit_profit\":"+
          ExitProfitJson(symbol,side,volume,entry,OrderGetDouble(ORDER_TP))+"}";
  }

// The JSON array of the open positions, at most 500; `total_out` receives how
// many the terminal holds, which a snapshot reports `complete` from.
string ActivePositionsJson(int &total_out)
  {
   string positions_json="[";
   int emitted=0;
   total_out=PositionsTotal();
   for(int i=0;i<total_out && emitted<500;i++)
     {
      if(PositionGetTicket(i)==0) continue;
      if(emitted>0) positions_json+=",";
      positions_json+=PositionJson();
      emitted++;
     }
   return positions_json+"]";
  }

// The JSON array of the pending orders, at most 500, with the same total in
// `total_out`. Rust accepts only the six pending order types represented here.
string PendingOrdersJson(int &total_out)
  {
   string orders_json="[";
   int emitted=0;
   total_out=OrdersTotal();
   for(int i=0;i<total_out && emitted<500;i++)
     {
      if(OrderGetTicket(i)==0) continue;
      if(!IsPendingOrderType(OrderGetInteger(ORDER_TYPE))) continue;
      if(emitted>0) orders_json+=",";
      orders_json+=OrderJson();
      emitted++;
     }
   return orders_json+"]";
  }

bool PollPortfolioSnapshot()
  {
   if(g_state!=BRIDGE_READY || !g_have_account_snapshot) return true;
   if(DisconnectIfAccountIdentityChanged()) return false;
   const string account_login=JsonEscape(IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)));
   int position_total=0;
   int order_total=0;
   const string positions_json=ActivePositionsJson(position_total);
   const string orders_json=PendingOrdersJson(order_total);
   const string stable_body="{\"account_login\":\""+account_login+"\",\"positions\":"+positions_json+",\"orders\":"+orders_json+"}";
   if(g_have_portfolio_snapshot && stable_body==g_last_portfolio_payload) return true;
   const string payload="{\"account_login\":\""+account_login+"\",\"captured_at_ms\":"+IntegerToString((long)TimeGMT()*1000)+",\"positions\":"+positions_json+",\"orders\":"+orders_json+"}";
   const string snapshot=SessionEnvelope("portfolio_snapshot","ea-portfolio-",payload);
   if(!SendFrame(snapshot)) return false;
   g_last_portfolio_payload=stable_body;
   g_have_portfolio_snapshot=true;
   return true;
  }

// Publishes both snapshots and restarts their poll clocks, so a broker change or
// the handshake is visible in this turn instead of at the next deadline.
bool RefreshAccountAndPortfolioSnapshots()
  {
   if(!PollAccountSnapshot()) return false;
   if(!PollPortfolioSnapshot()) return false;
   const ulong now=GetTickCount64();
   g_last_account_poll_ms=now;
   g_last_portfolio_poll_ms=now;
   return true;
  }

string HistoryDealTypeName(const long type)
  {
   if(type==DEAL_TYPE_BUY) return "buy";
   if(type==DEAL_TYPE_SELL) return "sell";
   if(type==DEAL_TYPE_BALANCE) return "balance";
   if(type==DEAL_TYPE_CREDIT) return "credit";
   if(type==DEAL_TYPE_CHARGE) return "charge";
   if(type==DEAL_TYPE_CORRECTION) return "correction";
   if(type==DEAL_TYPE_BONUS) return "bonus";
   if(type==DEAL_TYPE_COMMISSION) return "commission";
   if(type==DEAL_TYPE_COMMISSION_DAILY) return "commission_daily";
   if(type==DEAL_TYPE_COMMISSION_MONTHLY) return "commission_monthly";
   if(type==DEAL_TYPE_COMMISSION_AGENT_DAILY) return "commission_agent_daily";
   if(type==DEAL_TYPE_COMMISSION_AGENT_MONTHLY) return "commission_agent_monthly";
   if(type==DEAL_TYPE_INTEREST) return "interest";
   if(type==DEAL_TYPE_BUY_CANCELED) return "buy_canceled";
   if(type==DEAL_TYPE_SELL_CANCELED) return "sell_canceled";
   if(type==15) return "dividend";
   if(type==16) return "dividend_franked";
   if(type==17) return "tax";
   return "unknown";
  }

string HistoryDealEntryName(const long entry)
  {
   if(entry==DEAL_ENTRY_IN) return "in";
   if(entry==DEAL_ENTRY_OUT) return "out";
   if(entry==DEAL_ENTRY_INOUT) return "inout";
   if(entry==DEAL_ENTRY_OUT_BY) return "out_by";
   return "unknown";
  }

string OptionalIdJson(const long value)
  { return (value==0?"null":"\""+IntegerToString(value)+"\""); }

string OptionalTextJson(const string value)
  {
   string copy=value;
   StringTrimLeft(copy);
   StringTrimRight(copy);
   if(StringLen(copy)>256) { copy=StringSubstr(copy,0,256); StringTrimLeft(copy); StringTrimRight(copy); }
   return (copy==""?"null":"\""+JsonEscape(copy)+"\"");
  }

bool ReconcileOrderEligible(const ulong ticket,const long history_from_ms,const long history_to_ms)
  {
   if(ticket==0) return false;
   const string symbol=HistoryOrderGetString(ticket,ORDER_SYMBOL);
   const long setup=HistoryOrderGetInteger(ticket,ORDER_TIME_SETUP_MSC);
   const long done=HistoryOrderGetInteger(ticket,ORDER_TIME_DONE_MSC);
   return symbol!="" && done>=setup && done>=history_from_ms && done<=history_to_ms &&
          HistoryOrderGetDouble(ticket,ORDER_VOLUME_INITIAL)>0.0 && HistoryOrderGetDouble(ticket,ORDER_PRICE_OPEN)>0.0;
  }

string HistoryOrderJson(const ulong ticket)
  {
   const string symbol=HistoryOrderGetString(ticket,ORDER_SYMBOL);
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const long setup=HistoryOrderGetInteger(ticket,ORDER_TIME_SETUP_MSC);
   const long done=HistoryOrderGetInteger(ticket,ORDER_TIME_DONE_MSC);
   return StringFormat("{\"order_id\":\"%I64u\",\"position_id\":%s,\"time_setup_ms\":%I64d,\"time_done_ms\":%I64d,\"symbol\":\"%s\",\"magic\":\"%I64d\",\"order_type\":\"%s\",\"state\":\"%s\",\"volume_initial\":\"%s\",\"volume_current\":\"%s\",\"price_open\":\"%s\",\"price_current\":\"%s\",\"stop_loss\":%s,\"take_profit\":%s,\"comment\":%s}",ticket,OptionalIdJson(HistoryOrderGetInteger(ticket,ORDER_POSITION_ID)),setup,done,JsonEscape(symbol),HistoryOrderGetInteger(ticket,ORDER_MAGIC),OrderTypeName(HistoryOrderGetInteger(ticket,ORDER_TYPE)),OrderStateName(HistoryOrderGetInteger(ticket,ORDER_STATE)),DoubleToString(HistoryOrderGetDouble(ticket,ORDER_VOLUME_INITIAL),8),DoubleToString(HistoryOrderGetDouble(ticket,ORDER_VOLUME_CURRENT),8),DoubleToString(HistoryOrderGetDouble(ticket,ORDER_PRICE_OPEN),digits),DoubleToString(HistoryOrderGetDouble(ticket,ORDER_PRICE_CURRENT),digits),NullablePrice(HistoryOrderGetDouble(ticket,ORDER_SL),digits),NullablePrice(HistoryOrderGetDouble(ticket,ORDER_TP),digits),OptionalTextJson(HistoryOrderGetString(ticket,ORDER_COMMENT)));
  }

bool ReconcileDealEligible(const ulong ticket,const long history_from_ms,const long history_to_ms)
  {
   if(ticket==0) return false;
   const string symbol=HistoryDealGetString(ticket,DEAL_SYMBOL);
   const long order_id=HistoryDealGetInteger(ticket,DEAL_ORDER);
   const long time_ms=HistoryDealGetInteger(ticket,DEAL_TIME_MSC);
   return symbol!="" && order_id>0 && time_ms>=history_from_ms && time_ms<=history_to_ms &&
          HistoryDealGetDouble(ticket,DEAL_VOLUME)>0.0 && HistoryDealGetDouble(ticket,DEAL_PRICE)>0.0;
  }

string HistoryDealJson(const ulong ticket)
  {
   const string symbol=HistoryDealGetString(ticket,DEAL_SYMBOL);
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const int amount_digits=AccountAmountDigits();
   return StringFormat("{\"deal_id\":\"%I64u\",\"order_id\":\"%I64d\",\"position_id\":%s,\"time_ms\":%I64d,\"symbol\":\"%s\",\"magic\":\"%I64d\",\"deal_type\":\"%s\",\"entry\":\"%s\",\"volume\":\"%s\",\"price\":\"%s\",\"profit\":\"%s\",\"commission\":\"%s\",\"swap\":\"%s\",\"fee\":\"%s\",\"comment\":%s}",ticket,HistoryDealGetInteger(ticket,DEAL_ORDER),OptionalIdJson(HistoryDealGetInteger(ticket,DEAL_POSITION_ID)),HistoryDealGetInteger(ticket,DEAL_TIME_MSC),JsonEscape(symbol),HistoryDealGetInteger(ticket,DEAL_MAGIC),HistoryDealTypeName(HistoryDealGetInteger(ticket,DEAL_TYPE)),HistoryDealEntryName(HistoryDealGetInteger(ticket,DEAL_ENTRY)),DoubleToString(HistoryDealGetDouble(ticket,DEAL_VOLUME),8),DoubleToString(HistoryDealGetDouble(ticket,DEAL_PRICE),digits),DoubleToString(HistoryDealGetDouble(ticket,DEAL_PROFIT),amount_digits),DoubleToString(HistoryDealGetDouble(ticket,DEAL_COMMISSION),amount_digits),DoubleToString(HistoryDealGetDouble(ticket,DEAL_SWAP),amount_digits),DoubleToString(HistoryDealGetDouble(ticket,DEAL_FEE),amount_digits),OptionalTextJson(HistoryDealGetString(ticket,DEAL_COMMENT)));
  }

void SendReconcileError(const string request_id,const string code,const string message)
  {
   const string payload=StringFormat("{\"request_id\":\"%s\",\"code\":\"%s\",\"message\":\"%s\"}",JsonEscape(request_id),JsonEscape(code),JsonEscape(message));
   if(!SendFrame(SessionEnvelope("reconcile_error","ea-reconcile-error-",payload))) DisconnectAndRetry("reconcile error send failed");
  }

// A deal can be booked after the last quote and inside the second that the
// whole-second clocks (TimeCurrent, TimeTradeServer) have already floored, so a
// window ending exactly "now" would drop the newest deal while still reporting
// a complete snapshot. The window therefore reaches this far past the clock;
// captured_at_ms stays the real clock reading.
#define BRIDGE_HISTORY_WINDOW_LOOKAHEAD_MS 60000

// Latest server time the terminal knows: the estimated trade-server time can
// lag a fresh quote and the last quote time can lag the trade server.
long ServerNowMs()
  {
   const datetime trade_server=TimeTradeServer();
   const datetime last_quote=TimeCurrent();
   return (long)(trade_server>last_quote ? trade_server : last_quote)*1000;
  }

bool SendReconcileSnapshot(const string request_id,const string account_login,const string broker_server,const long history_from_ms,const long max_orders,const long max_deals)
  {
   if(request_id=="" || StringLen(request_id)>128 || account_login=="" || StringLen(account_login)>128 || broker_server=="" || StringLen(broker_server)>128 || history_from_ms<0 || max_orders<1 || max_orders>1000 || max_deals<1 || max_deals>1000)
     { SendReconcileError(request_id,"INVALID_MESSAGE","invalid reconcile request"); return false; }
   if(!MatchesConnectedAccount(account_login,broker_server))
     { SendReconcileError(request_id,"ACCOUNT_MISMATCH","request account does not match the connected MT5 account"); return false; }
   if(TerminalInfoInteger(TERMINAL_CONNECTED)==0 || account_login=="0")
     { SendReconcileError(request_id,"ACCOUNT_UNAVAILABLE","MT5 account is not connected"); return false; }
   const ulong sequence_before=g_trade_sequence;
   const datetime from_time=(datetime)(history_from_ms/1000);
   const long window_server_now_ms=ServerNowMs();
   const long history_to_ms=window_server_now_ms+BRIDGE_HISTORY_WINDOW_LOOKAHEAD_MS;
   if(history_from_ms>window_server_now_ms)
     { SendReconcileError(request_id,"INVALID_MESSAGE","history start is in the future"); return false; }
   if(!HistorySelect(from_time,(datetime)(history_to_ms/1000)))
     { SendReconcileError(request_id,"HISTORY_SELECT_FAILED","MT5 could not select account history"); return false; }

   const int all_orders=HistoryOrdersTotal();
   const int all_deals=HistoryDealsTotal();
   bool history_items_readable=true;
   string history_orders="[";
   int eligible_orders=0;
   for(int i=0;i<all_orders;i++)
     {
      // MT5 enumerates selected history chronologically; reverse iteration emits newest first.
      const ulong ticket=HistoryOrderGetTicket(all_orders-1-i);
      if(ticket==0) { history_items_readable=false; continue; }
      if(!ReconcileOrderEligible(ticket,history_from_ms,history_to_ms)) continue;
      if(eligible_orders>=(int)max_orders) { eligible_orders++; continue; }
      eligible_orders++;
      if(history_orders!="[") history_orders+=",";
      history_orders+=HistoryOrderJson(ticket);
     }
   if(eligible_orders>max_orders) history_items_readable=false;
   history_orders+="]";
   string history_deals="[";
   int eligible_deals=0;
   for(int i=0;i<all_deals;i++)
     {
      const ulong ticket=HistoryDealGetTicket(all_deals-1-i);
      if(ticket==0) { history_items_readable=false; continue; }
      if(!ReconcileDealEligible(ticket,history_from_ms,history_to_ms)) continue;
      if(eligible_deals>=(int)max_deals) { eligible_deals++; continue; }
      eligible_deals++;
      if(history_deals!="[") history_deals+=",";
      history_deals+=HistoryDealJson(ticket);
     }
   if(eligible_deals>max_deals) history_items_readable=false;
   history_deals+="]";

   // Match the established portfolio schema for current positions and pending orders.
   int position_total=0;
   int order_total=0;
   const string positions=ActivePositionsJson(position_total);
   const string active_orders=PendingOrdersJson(order_total);

   const ulong sequence_after=g_trade_sequence;
   long captured_at_ms=ServerNowMs();
   if(captured_at_ms<window_server_now_ms) captured_at_ms=window_server_now_ms;
   const bool complete=(sequence_before==sequence_after && history_items_readable && position_total<=500 && order_total<=500);
   const ulong snapshot_message_id=++g_message_id;
   const string payload=StringFormat("{\"request_id\":\"%s\",\"account_login\":\"%s\",\"broker_server\":\"%s\",\"snapshot_id\":\"ea-reconcile-%I64u\",\"history_from_ms\":%I64d,\"history_to_ms\":%I64d,\"sequence_before\":%I64u,\"sequence_after\":%I64u,\"complete\":%s,\"captured_at_ms\":%I64d,\"positions\":%s,\"active_orders\":%s,\"history_orders\":%s,\"history_deals\":%s}",JsonEscape(request_id),JsonEscape(account_login),JsonEscape(broker_server),snapshot_message_id,history_from_ms,history_to_ms,sequence_before,sequence_after,(complete?"true":"false"),captured_at_ms,positions,active_orders,history_orders,history_deals);
   const string response=SessionEnvelope("reconcile_snapshot","ea-reconcile-",payload,IntegerToString((long)snapshot_message_id));
   if(!SendFrame(response)) { SendReconcileError(request_id,"FRAME_TOO_LARGE","reconcile snapshot exceeds frame limit"); return false; }
   return true;
  }

bool EnsureSymbol(const string symbol)
  {
   if(symbol=="" || SymbolInfoInteger(symbol,SYMBOL_EXIST)==0) return false;
   return SymbolSelect(symbol,true);
  }

// SL/TP level on a modify: strictly "<digits>[.<digits>]" but explicitly
// accepting 0 — the "remove this level" sentinel (MT5 clears a stop when
// PositionModify/OrderModify receives price 0).
bool ParseLevelDecimal(const string text,double &value)
  {
   if(text=="") return false;
   bool has_digit=false;
   int dots=0;
   for(int i=0;i<StringLen(text);i++)
     {
      const ushort c=StringGetCharacter(text,i);
      if(c>='0' && c<='9') { has_digit=true; continue; }
      if(c==46) { dots++; if(dots>1) return false; continue; }
      return false;
     }
   if(!has_digit) return false;
   value=StringToDouble(text);
   return MathIsValidNumber(value) && value>=0.0;
  }

// Volume and entry prices: the same grammar, strictly positive.
bool ParsePositiveDecimal(const string text,double &value)
  {
   return (ParseLevelDecimal(text,value) && value>0.0);
  }

double TickFloor(const double value,const double tick_size,const int digits)
  { return NormalizeDouble(MathFloor(value/tick_size+1e-9)*tick_size,digits); }

double TickCeil(const double value,const double tick_size,const int digits)
  { return NormalizeDouble(MathCeil(value/tick_size-1e-9)*tick_size,digits); }

bool ValidRiskGeometry(const string side,const double entry,const bool has_stop,const double stop_loss,const bool has_take_profit,const double take_profit)
  {
   // Each leg applies only when that level is present (stop_loss is optional
   // on the order paths; the risk preview always passes has_stop=true).
   if(side=="buy") return (!has_stop || stop_loss<entry) && (!has_take_profit || take_profit>entry);
   if(side=="sell") return (!has_stop || stop_loss>entry) && (!has_take_profit || take_profit<entry);
   return false;
  }

// Market exits use fresh quote sides. Pending exits belong to the eventual
// opening price; for Stop Limit that is the resting limit, not the trigger.
bool ValidOrderStopDistances(const string symbol,const string side,const string order_kind,const double geometry_entry,const bool has_stop,const double stop_loss,const bool has_take,const double take_profit,const MqlTick &tick,string &failure)
  {
   const bool is_buy=(side=="buy");
   const bool market=(order_kind=="market");
   const double sl_reference=(market ? (is_buy ? tick.bid : tick.ask) : geometry_entry);
   const double tp_reference=(market ? (is_buy ? tick.ask : tick.bid) : geometry_entry);
   const double point_size=SymbolInfoDouble(symbol,SYMBOL_POINT);
   const double tick_size=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE);
   const long stops_level=SymbolInfoInteger(symbol,SYMBOL_TRADE_STOPS_LEVEL);
   const double minimum=MathMax(stops_level*point_size,20.0*tick_size);
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const double sl_distance=(is_buy ? sl_reference-stop_loss : stop_loss-sl_reference);
   const double tp_distance=(is_buy ? take_profit-tp_reference : tp_reference-take_profit);
   const bool sl_valid=(is_buy ? stop_loss<sl_reference-minimum : stop_loss>sl_reference+minimum);
   const bool tp_valid=(is_buy ? take_profit>tp_reference+minimum : take_profit<tp_reference-minimum);
   if(has_stop && !sl_valid)
     { failure=StringFormat("stop_loss too close: distance %s, required >= %s (20 ticks margin)",DoubleToString(sl_distance,digits),DoubleToString(minimum,digits)); return false; }
   if(has_take && !tp_valid)
     { failure=StringFormat("take_profit too close: distance %s, required >= %s (20 ticks margin)",DoubleToString(tp_distance,digits),DoubleToString(minimum,digits)); return false; }
   return true;
  }

void SendRiskQuoteError(const string draft_id,const string code,const string message)
  {
   const string payload=StringFormat("{\"draft_id\":\"%s\",\"code\":\"%s\",\"message\":\"%s\"}",JsonEscape(draft_id),JsonEscape(code),JsonEscape(message));
   SendFrame(SessionEnvelope("risk_quote_error","ea-risk-error-",payload));
  }

bool SendRiskQuote(const string draft_id,const string symbol,const string side,const string entry_text,const string stop_text,const string take_text)
  {
   if(g_state!=BRIDGE_READY || !EnsureSymbol(symbol) || (side!="buy" && side!="sell"))
     { SendRiskQuoteError(draft_id,"INVALID_MESSAGE","invalid risk quote request"); return false; }
   double entry,stop_loss,take_profit=0.0;
   const bool has_take_profit=(take_text!="");
   if(!ParsePositiveDecimal(entry_text,entry) || !ParsePositiveDecimal(stop_text,stop_loss) || (has_take_profit && !ParsePositiveDecimal(take_text,take_profit)))
     { SendRiskQuoteError(draft_id,"INVALID_MESSAGE","risk quote prices must be positive decimals"); return false; }
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const int tick_digits=(digits>0 ? digits : 8);
   const double tick_size=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE);
   const double volume_min=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MIN);
   const double volume_max=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MAX);
   const double volume_step=SymbolInfoDouble(symbol,SYMBOL_VOLUME_STEP);
   if(tick_size<=0.0 || volume_min<=0.0 || volume_max<volume_min || volume_step<=0.0)
     { SendRiskQuoteError(draft_id,"INTERNAL_ERROR","invalid symbol trading metadata"); return false; }
   if(side=="buy")
     { entry=TickFloor(entry,tick_size,digits); stop_loss=TickFloor(stop_loss,tick_size,digits); if(has_take_profit) take_profit=TickCeil(take_profit,tick_size,digits); }
   else
     { entry=TickCeil(entry,tick_size,digits); stop_loss=TickCeil(stop_loss,tick_size,digits); if(has_take_profit) take_profit=TickFloor(take_profit,tick_size,digits); }
   if(!ValidRiskGeometry(side,entry,true,stop_loss,has_take_profit,take_profit))
     { SendRiskQuoteError(draft_id,"INVALID_MESSAGE","prices have invalid side geometry after tick normalization"); return false; }
   const double cap=MathMin(1.0,volume_max);
   if(cap<volume_min)
     { SendRiskQuoteError(draft_id,"INVALID_MESSAGE","no reference volume is available"); return false; }
   const long steps=(long)MathFloor((cap-volume_min)/volume_step+1e-9);
   const double reference_volume=NormalizeDouble(volume_min+(double)steps*volume_step,8);
   if(reference_volume<volume_min || reference_volume>volume_max)
     { SendRiskQuoteError(draft_id,"INTERNAL_ERROR","reference volume normalization failed"); return false; }
   const ENUM_ORDER_TYPE order_type=(side=="buy" ? ORDER_TYPE_BUY : ORDER_TYPE_SELL);
   double margin_at_reference=0.0;
   if(!OrderCalcMargin(order_type,symbol,reference_volume,entry,margin_at_reference) || !MathIsValidNumber(margin_at_reference) || margin_at_reference<0.0)
     { SendRiskQuoteError(draft_id,"INTERNAL_ERROR","OrderCalcMargin failed for entry"); return false; }
   double stop_profit=0.0;
   if(!OrderCalcProfit(order_type,symbol,reference_volume,entry,stop_loss,stop_profit))
     { SendRiskQuoteError(draft_id,"INTERNAL_ERROR","OrderCalcProfit failed for stop loss"); return false; }
   if(stop_profit>=0.0)
     { SendRiskQuoteError(draft_id,"INTERNAL_ERROR","stop loss did not produce a loss"); return false; }
   const double loss_at_reference=(stop_profit<0.0 ? MathAbs(stop_profit) : 0.0);
   double reward_at_reference=0.0;
   if(has_take_profit && !OrderCalcProfit(order_type,symbol,reference_volume,entry,take_profit,reward_at_reference))
     { SendRiskQuoteError(draft_id,"INTERNAL_ERROR","OrderCalcProfit failed for take profit"); return false; }
   if(reward_at_reference<0.0) reward_at_reference=0.0;
   const string reward_json=(has_take_profit ? "\""+DoubleToString(reward_at_reference,8)+"\"" : "null");
   const string payload=StringFormat("{\"draft_id\":\"%s\",\"symbol\":\"%s\",\"side\":\"%s\",\"entry\":\"%s\",\"stop_loss\":\"%s\",\"take_profit\":%s,\"reference_volume\":\"%s\",\"loss_at_reference\":\"%s\",\"reward_at_reference\":%s,\"margin_at_reference\":\"%s\",\"currency\":\"%s\",\"tick_size\":\"%s\",\"volume_min\":\"%s\",\"volume_max\":\"%s\",\"volume_step\":\"%s\",\"quoted_at_ms\":%I64u}",JsonEscape(draft_id),JsonEscape(symbol),side,DoubleToString(entry,digits),DoubleToString(stop_loss,digits),(has_take_profit?"\""+DoubleToString(take_profit,digits)+"\"":"null"),DoubleToString(reference_volume,8),DoubleToString(loss_at_reference,8),reward_json,DoubleToString(margin_at_reference,8),JsonEscape(AccountInfoString(ACCOUNT_CURRENCY)),DoubleToString(tick_size,tick_digits),DoubleToString(volume_min,8),DoubleToString(volume_max,8),DoubleToString(volume_step,8),(ulong)TimeGMT()*1000);
   if(!SendFrame(SessionEnvelope("risk_quote_result","ea-risk-",payload))) { SendRiskQuoteError(draft_id,"FRAME_TOO_LARGE","risk quote exceeds frame limit"); return false; }
   return true;
  }

void SendOrderCheckError(const string draft_id,const string code,const string message)
  {
   const string payload=StringFormat("{\"draft_id\":\"%s\",\"code\":\"%s\",\"message\":\"%s\"}",JsonEscape(draft_id),JsonEscape(code),JsonEscape(message));
   SendFrame(SessionEnvelope("order_check_error","ea-order-check-error-",payload));
  }

bool IsGridValue(const double value,const double minimum,const double maximum,const double step)
  {
   if(value<minimum-1e-9 || value>maximum+1e-9 || step<=0.0) return false;
   const double steps=(value-minimum)/step;
   return MathAbs(steps-MathRound(steps))<=1e-7;
  }

bool IsTickPrice(const double value,const double tick_size)
  {
   if(value<=0.0 || tick_size<=0.0) return false;
   const double ticks=value/tick_size;
   return MathAbs(ticks-MathRound(ticks))<=1e-7;
  }

//--- time-in-force / stop-limit helpers (bridge-v1 additive extension) -------

bool IsValidTimeInForce(const string tif)
  {
   return(tif=="" || tif=="gtc" || tif=="day" || tif=="ioc" || tif=="fok");
  }

// Pending orders: `day` maps to ORDER_TIME_DAY; gtc/ioc/fok and an absent
// field map to ORDER_TIME_GTC (protocol TIF mapping table).
ENUM_ORDER_TYPE_TIME PendingExpiration(const string tif)
  {
   if(tif=="day") return(ORDER_TIME_DAY);
   return(ORDER_TIME_GTC);
  }

// Market filling resolution with the documented fallback chains (bridge-v1).
// Absent/gtc/day keep today's FOK -> IOC -> RETURN chain unchanged; requested
// ioc: IOC -> RETURN -> FOK; requested fok: FOK -> IOC -> RETURN. RETURN is
// only admissible outside SYMBOL_TRADE_EXECUTION_MARKET. Returns false when
// the symbol exposes no admissible mode; `note` describes a fallback.
bool ResolveMarketFilling(const string symbol,const string tif,const long execution,ENUM_ORDER_TYPE_FILLING &filling,string &note)
  {
   const long mask=(long)SymbolInfoInteger(symbol,SYMBOL_FILLING_MODE);
   const bool allow_fok=((mask&SYMBOL_FILLING_FOK)!=0);
   const bool allow_ioc=((mask&SYMBOL_FILLING_IOC)!=0);
   const bool allow_return=(execution!=SYMBOL_TRADE_EXECUTION_MARKET);
   note="";
   if(tif=="ioc")
     {
      if(allow_ioc) { filling=ORDER_FILLING_IOC; return(true); }
      if(allow_return) { filling=ORDER_FILLING_RETURN; note="IOC unavailable; using RETURN"; return(true); }
      if(allow_fok) { filling=ORDER_FILLING_FOK; note="IOC unavailable; using FOK"; return(true); }
      return(false);
     }
   if(tif=="fok")
     {
      if(allow_fok) { filling=ORDER_FILLING_FOK; return(true); }
      if(allow_ioc) { filling=ORDER_FILLING_IOC; note="FOK unavailable; using IOC"; return(true); }
      if(allow_return) { filling=ORDER_FILLING_RETURN; note="FOK unavailable; using RETURN"; return(true); }
      return(false);
     }
   if(allow_fok) { filling=ORDER_FILLING_FOK; return(true); }
   if(allow_ioc) { filling=ORDER_FILLING_IOC; return(true); }
   if(allow_return) { filling=ORDER_FILLING_RETURN; return(true); }
   return(false);
  }

// Pending filling resolution (limit/stop/stop_limit): absent/gtc/day keep
// today's ORDER_FILLING_RETURN; a requested IOC/FOK is honored when
// SYMBOL_FILLING_MODE allows it, else falls back IOC -> RETURN and
// FOK -> IOC -> RETURN. RETURN is today's unconditional pending mode, so it
// always resolves for pending orders.
bool ResolvePendingFilling(const string symbol,const string tif,ENUM_ORDER_TYPE_FILLING &filling,string &note)
  {
   const long mask=(long)SymbolInfoInteger(symbol,SYMBOL_FILLING_MODE);
   note="";
   if(tif=="ioc")
     {
      if((mask&SYMBOL_FILLING_IOC)!=0) { filling=ORDER_FILLING_IOC; return(true); }
      filling=ORDER_FILLING_RETURN; note="IOC unavailable; using RETURN"; return(true);
     }
   if(tif=="fok")
     {
      if((mask&SYMBOL_FILLING_FOK)!=0) { filling=ORDER_FILLING_FOK; return(true); }
      if((mask&SYMBOL_FILLING_IOC)!=0) { filling=ORDER_FILLING_IOC; note="FOK unavailable; using IOC"; return(true); }
      filling=ORDER_FILLING_RETURN; note="FOK unavailable; using RETURN"; return(true);
     }
   filling=ORDER_FILLING_RETURN;
   return(true);
  }

// The order preflight shared by the read-only check and the dispatch path:
// symbol metadata, volume grid, tick alignment, a live quote, entry-side and
// stop geometry, then the exact MqlTradeRequest both paths send. It never sends
// anything to the broker. `error_code` is the order_check wire code of the
// rejection; `error_message` is the same sentence the dispatch preflight
// reports as its failure reason. The caller passes a zeroed `request`.
bool BuildOrderTradeRequest(const string symbol,const string side,const string order_kind,const string volume_text,const string entry_text,const string stop_text,const string take_text,const string time_in_force,const string limit_price_text,MqlTradeRequest &request,double &check_price,double &volume_out,double &limit_price_out,int &digits_out,string &error_code,string &error_message,string &filling_note)
  {
   error_code="";
   error_message="";
   filling_note="";
   check_price=0.0;
   volume_out=0.0;
   limit_price_out=0.0;
   digits_out=0;
   if(!EnsureSymbol(symbol) || !HasValidSymbolMetadata(symbol) || (side!="buy" && side!="sell") || (order_kind!="market" && order_kind!="limit" && order_kind!="stop" && order_kind!="stop_limit"))
     { error_code="INVALID_MESSAGE"; error_message="invalid symbol, side, or order kind"; return false; }
   if(!IsValidTimeInForce(time_in_force))
     { error_code="INVALID_MESSAGE"; error_message="time_in_force must be gtc, day, ioc, or fok"; return false; }

   double volume=0.0,entry=0.0,stop_loss=0.0,take_profit=0.0;
   const bool has_stop=(stop_text!="");
   const bool has_take=(take_text!="");
   double limit_price=0.0;
   const bool has_limit_price=(limit_price_text!="");
   if(!ParsePositiveDecimal(volume_text,volume) || !ParsePositiveDecimal(entry_text,entry) || (has_stop && !ParsePositiveDecimal(stop_text,stop_loss)) || (has_take && !ParsePositiveDecimal(take_text,take_profit)))
     { error_code="INVALID_MESSAGE"; error_message="volume and supplied prices must be positive decimal values"; return false; }
   if(order_kind=="stop_limit" && !has_limit_price)
     { error_code="INVALID_MESSAGE"; error_message="stop_limit requires limit_price (resting limit price)"; return false; }
   if(has_limit_price && !ParsePositiveDecimal(limit_price_text,limit_price))
     { error_code="INVALID_MESSAGE"; error_message="limit_price must be a positive decimal value"; return false; }

   const double volume_min=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MIN);
   const double volume_max=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MAX);
   const double volume_step=SymbolInfoDouble(symbol,SYMBOL_VOLUME_STEP);
   const double tick_size=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE);
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   if(!IsGridValue(volume,volume_min,volume_max,volume_step))
     { error_code="INVALID_VOLUME"; error_message="volume must be on the symbol min/max/step grid"; return false; }
   // Tick-alignment of limit_price applies to stop_limit only (ignored for
   // the other kinds, matching Rust); the positive-decimal check above stays.
   if(!IsTickPrice(entry,tick_size) || (has_stop && !IsTickPrice(stop_loss,tick_size)) || (has_take && !IsTickPrice(take_profit,tick_size)) || (order_kind=="stop_limit" && !IsTickPrice(limit_price,tick_size)))
     { error_code="INVALID_PRICE"; error_message="prices must align with the symbol tick size"; return false; }

   MqlTick tick;
   if(!SymbolInfoTick(symbol,tick) || tick.bid<=0.0 || tick.ask<=0.0)
     { error_code="QUOTE_UNAVAILABLE"; error_message="live bid/ask quote is unavailable"; return false; }
   const bool is_buy=(side=="buy");
   // The prices were tick-aligned above; normalize to the symbol digits so the
   // request never carries stray float residue on the wire.
   check_price=(order_kind=="market" ? (is_buy ? tick.ask : tick.bid) : NormalizeDouble(entry,digits));
   if(order_kind=="limit" && (is_buy ? entry>=tick.ask : entry<=tick.bid))
     { error_code="INVALID_PRICE"; error_message="limit entry must be below ask for buy or above bid for sell"; return false; }
   if(order_kind=="stop" && (is_buy ? entry<=tick.ask : entry>=tick.bid))
     { error_code="INVALID_PRICE"; error_message="stop entry must be above ask for buy or below bid for sell"; return false; }
   if(order_kind=="stop_limit" && (is_buy ? entry<=tick.ask : entry>=tick.bid))
     { error_code="INVALID_PRICE"; error_message="stop_limit trigger must be above ask for buy or below bid for sell"; return false; }
   const double geometry_entry=(order_kind=="stop_limit" ? limit_price : check_price);
   if(!ValidRiskGeometry(side,geometry_entry,has_stop,stop_loss,has_take,take_profit))
     { error_code="INVALID_PRICE"; error_message="stop loss or take profit has invalid side geometry"; return false; }
   // The distance rule is the last check, so a violation never reaches
   // OrderSend on the dispatch path; its own reason is the failure message.
   if(!ValidOrderStopDistances(symbol,side,order_kind,geometry_entry,has_stop,stop_loss,has_take,take_profit,tick,error_message))
     { error_code="INVALID_PRICE"; return false; }

   request.symbol=symbol;
   request.volume=volume;
   request.price=check_price;
   // An absent stop loss sends sl=0.0 (MQL5: no stop loss attached).
   request.sl=(has_stop ? NormalizeDouble(stop_loss,digits) : 0.0);
   request.tp=(has_take ? NormalizeDouble(take_profit,digits) : 0.0);
   request.type_time=ORDER_TIME_GTC;
   if(order_kind=="market")
     {
      request.action=TRADE_ACTION_DEAL;
      request.type=(is_buy ? ORDER_TYPE_BUY : ORDER_TYPE_SELL);
      const long execution=(long)SymbolInfoInteger(symbol,SYMBOL_TRADE_EXEMODE);
      // Market execution fills at market: send price 0.0 so no stale fixed price
      // reaches the server — a fixed price on TRADE_ACTION_DEAL can make some
      // servers reject the attached stops (TRADE_RETCODE_INVALID_STOPS). This is
      // the suspected root cause of the observed 10016 rejection on a market
      // buy with stops far beyond stops_level. Request/execution modes keep the
      // normalized entry price assigned above.
      if(execution==SYMBOL_TRADE_EXECUTION_MARKET) request.price=0.0;
      if(!ResolveMarketFilling(symbol,time_in_force,execution,request.type_filling,filling_note))
        { error_code="UNSUPPORTED_FILLING"; error_message="symbol has no allowed market filling mode"; return false; }
     }
   else
     {
      request.action=TRADE_ACTION_PENDING;
      if(order_kind=="limit") request.type=(is_buy ? ORDER_TYPE_BUY_LIMIT : ORDER_TYPE_SELL_LIMIT);
      else if(order_kind=="stop") request.type=(is_buy ? ORDER_TYPE_BUY_STOP : ORDER_TYPE_SELL_STOP);
      else
        {
         request.type=(is_buy ? ORDER_TYPE_BUY_STOP_LIMIT : ORDER_TYPE_SELL_STOP_LIMIT);
         // MQL5 mapping (verified against CTrade::OrderOpen in this install's
         // standard library: its `limit_price` argument lands in
         // m_request.stoplimit): request.price carries the STOP trigger,
         // request.stoplimit the resting LIMIT price. Resting orders split
         // ORDER_PRICE_OPEN (trigger) / ORDER_PRICE_STOPLIMIT (limit).
         request.price=NormalizeDouble(entry,digits);
         request.stoplimit=NormalizeDouble(limit_price,digits);
        }
      request.type_time=PendingExpiration(time_in_force);
      if(!ResolvePendingFilling(symbol,time_in_force,request.type_filling,filling_note))
        { error_code="UNSUPPORTED_FILLING"; error_message="symbol has no allowed pending filling mode"; return false; }
     }
   volume_out=volume;
   limit_price_out=limit_price;
   digits_out=digits;
   return true;
  }

bool SendOrderCheck(const string draft_id,const string account_login,const string broker_server,const string symbol,const string side,const string order_kind,const string volume_text,const string entry_text,const string stop_text,const string take_text,const string time_in_force,const string limit_price_text)
  {
   // Bound untrusted strings before using them in symbol lookup or a response.
   if(StringLen(draft_id)>128 || StringLen(account_login)>32 || StringLen(broker_server)>128 || StringLen(symbol)>64 || StringLen(volume_text)>32 || StringLen(entry_text)>32 || StringLen(stop_text)>32 || StringLen(take_text)>32 || StringLen(side)>8 || StringLen(order_kind)>16 || StringLen(time_in_force)>8 || StringLen(limit_price_text)>32)
     { SendOrderCheckError(draft_id,"INVALID_MESSAGE","order check request contains an oversized field"); return false; }
   if(g_state!=BRIDGE_READY || !MatchesConnectedAccount(account_login,broker_server))
     { SendOrderCheckError(draft_id,"ACCOUNT_MISMATCH","request account does not match the connected MT5 account"); return false; }
   MqlTradeRequest request={};
   string error_code="";
   string error_message="";
   string filling_note="";
   double check_price=0.0;
   double volume=0.0;
   double limit_price=0.0;
   int digits=0;
   // Symbol metadata, volume grid, quote, entry and stop geometry, and the
   // request itself are shared with the dispatch preflight; only the wire error
   // codes and the OrderCheck result below are specific to this check.
   if(!BuildOrderTradeRequest(symbol,side,order_kind,volume_text,entry_text,stop_text,take_text,time_in_force,limit_price_text,request,check_price,volume,limit_price,digits,error_code,error_message,filling_note))
     { SendOrderCheckError(draft_id,error_code,error_message); return false; }

   const bool is_buy=(side=="buy");
   MqlTradeCheckResult checked={};
   ResetLastError();
   const bool check_passed=OrderCheck(request,checked);
   const int last_error=GetLastError();
   string comment_text=checked.comment;
   if(filling_note!="") comment_text=comment_text+" | "+filling_note;
   if(StringLen(comment_text)>256) comment_text=StringSubstr(comment_text,0,256);
   const int amount_digits=AccountAmountDigits();
   // Margin projection inputs, sampled right after OrderCheck. The fill price
   // is where the order ends up executing: the live side price for market,
   // the entry for limit/stop, and the resting limit price for stop_limit
   // (the stop only triggers a limit order placed at limit_price).
   const double fill_price=(order_kind=="stop_limit" ? limit_price : check_price);
   const string margin_at_fill_json=MarginAtFillJson(is_buy,symbol,volume,fill_price,amount_digits);
   const string account_margin_used_json=AmountJsonOrNull(AccountInfoDouble(ACCOUNT_MARGIN),false,amount_digits);
   const string account_free_margin_json=AmountJsonOrNull(AccountInfoDouble(ACCOUNT_MARGIN_FREE),true,amount_digits);
   // The check result's own equity/balance/margin_level are filled only when
   // MT5 evaluated the request (zero for e.g. retcode 10027), so the
   // projection uses the account's equity instead.
   const string account_equity_json=AmountJsonOrNull(AccountInfoDouble(ACCOUNT_EQUITY),true,amount_digits);
   const string payload=StringFormat("{\"draft_id\":\"%s\",\"account_login\":\"%s\",\"broker_server\":\"%s\",\"symbol\":\"%s\",\"side\":\"%s\",\"order_kind\":\"%s\",\"volume\":\"%s\",\"requested_entry\":\"%s\",\"check_price\":\"%s\",\"stop_loss\":%s,\"take_profit\":%s,\"check_passed\":%s,\"retcode\":%u,\"last_error\":%d,\"balance\":\"%s\",\"equity\":\"%s\",\"profit\":\"%s\",\"margin\":\"%s\",\"free_margin\":\"%s\",\"margin_level\":\"%s\",\"comment\":\"%s\",\"checked_at_ms\":%I64u,\"time_in_force\":%s,\"limit_price\":%s,\"margin_at_fill\":%s,\"account_margin_used\":%s,\"account_free_margin\":%s,\"account_equity\":%s}",JsonEscape(draft_id),JsonEscape(account_login),JsonEscape(broker_server),JsonEscape(symbol),side,order_kind,JsonEscape(volume_text),JsonEscape(entry_text),DoubleToString(check_price,digits),NullableJsonString(stop_text),NullableJsonString(take_text),(check_passed?"true":"false"),checked.retcode,last_error,DoubleToString(checked.balance,amount_digits),DoubleToString(checked.equity,amount_digits),DoubleToString(checked.profit,amount_digits),DoubleToString(checked.margin,amount_digits),DoubleToString(checked.margin_free,amount_digits),DoubleToString(checked.margin_level,4),JsonEscape(comment_text),(ulong)TimeGMT()*1000,NullableJsonString(time_in_force),NullableJsonString(limit_price_text),margin_at_fill_json,account_margin_used_json,account_free_margin_json,account_equity_json);
   if(!SendFrame(SessionEnvelope("order_check_result","ea-order-check-",payload))) { SendOrderCheckError(draft_id,"FRAME_TOO_LARGE","order check result exceeds frame limit"); return false; }
   return true;
  }

bool HasValidSymbolMetadata(const string symbol)
  {
   const double tick_size=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE);
   const double volume_min=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MIN);
   const double volume_max=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MAX);
   const double volume_step=SymbolInfoDouble(symbol,SYMBOL_VOLUME_STEP);
   const double point_size=SymbolInfoDouble(symbol,SYMBOL_POINT);
   const double contract_size=SymbolInfoDouble(symbol,SYMBOL_TRADE_CONTRACT_SIZE);
   return tick_size>0.0 && volume_step>0.0 && volume_min>0.0 && volume_max>=volume_min && point_size>0.0 && contract_size>0.0;
  }

// Read-only per-lot tick estimates; OrderCalcProfit returns deposit currency.
string AccountTickValuesJson(const string symbol,const double tick_size)
  {
   const string currency=JsonEscape(AccountInfoString(ACCOUNT_CURRENCY));
   MqlTick quote;
   const double minimum=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MIN);
   const double maximum=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MAX);
   const double step=SymbolInfoDouble(symbol,SYMBOL_VOLUME_STEP);
   const string unavailable=StringFormat("\"tick_value_profit\":null,\"tick_value_loss\":null,\"tick_value_currency\":\"%s\"",currency);
   if(minimum<=0.0 || maximum<minimum || step<=0.0 || tick_size<=0.0 || !SymbolInfoTick(symbol,quote)) return unavailable;
   const double cap=MathMax(minimum,MathMin(1.0,maximum));
   const double volume=minimum+MathFloor((cap-minimum)/step+1e-9)*step;
   const int digits=AccountAmountDigits();
   // A minimum-lot single tick may round to zero in the deposit currency.
   // Probe enough money for useful precision, then scale back to one lot/tick.
   const double threshold=100.0*MathPow(10.0,-digits);
   double ticks=1.0;
   for(int attempt=0;attempt<6;attempt++,ticks*=10.0)
     {
      const double distance=tick_size*ticks;
      if(quote.ask<=distance) break;
      double profit=0.0,loss=0.0;
      if(!OrderCalcProfit(ORDER_TYPE_BUY,symbol,volume,quote.ask,quote.ask+distance,profit) ||
         !OrderCalcProfit(ORDER_TYPE_BUY,symbol,volume,quote.ask,quote.ask-distance,loss) ||
         !MathIsValidNumber(profit) || !MathIsValidNumber(loss)) return unavailable;
      if(profit<threshold || -loss<threshold) continue;
      return StringFormat("\"tick_value_profit\":\"%s\",\"tick_value_loss\":\"%s\",\"tick_value_currency\":\"%s\"",
                          DoubleToString(profit/(volume*ticks),8),DoubleToString(-loss/(volume*ticks),8),currency);
     }
   return unavailable;
  }

// The JSON array of every `SymbolInfoSessionQuote` row of every weekday, in
// MT5's order: {"day":d,"from_s":f,"to_s":t}, where d is 0 for Sunday and f/t
// are seconds after that day's midnight (t passes 86400 for a row that runs
// past midnight). The host closes an N-tick bar wherever a quote session opens,
// so no bar spans a trading break; a symbol MT5 lists no hours for sends [].
string QuoteSessionsJson(const string symbol)
  {
   string sessions="[";
   int emitted=0;
   for(int day=0;day<=6;day++)
     {
      datetime from=0,to=0;
      // MT5 reports false once the index passes that weekday's last row.
      for(uint index=0;;index++)
        {
         if(!SymbolInfoSessionQuote(symbol,(ENUM_DAY_OF_WEEK)day,index,from,to)) break;
         if(emitted>0) sessions+=",";
         sessions+=StringFormat("{\"day\":%d,\"from_s\":%I64d,\"to_s\":%I64d}",day,(long)from,(long)to);
         emitted++;
        }
     }
   return sessions+"]";
  }

string SymbolMetadataJson(const string symbol)
  {
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const int tick_digits=(digits>0 ? digits : 8);
   const double tick_size=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE);
   const double volume_min=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MIN);
   const double volume_max=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MAX);
   const double volume_step=SymbolInfoDouble(symbol,SYMBOL_VOLUME_STEP);
   const double point_size=SymbolInfoDouble(symbol,SYMBOL_POINT);
   const double contract_size=SymbolInfoDouble(symbol,SYMBOL_TRADE_CONTRACT_SIZE);
   const string description=JsonEscape(SymbolInfoString(symbol,SYMBOL_DESCRIPTION));
   const string profit_currency=JsonEscape(SymbolInfoString(symbol,SYMBOL_CURRENCY_PROFIT));
   const string base_currency=NullableJsonString(SymbolInfoString(symbol,SYMBOL_CURRENCY_BASE));
   const string exchange=NullableJsonString(SymbolInfoString(symbol,SYMBOL_EXCHANGE));
   const string isin=NullableJsonString(SymbolInfoString(symbol,SYMBOL_ISIN));
   const string calc_mode=StringFormat("%I64d",(long)SymbolInfoInteger(symbol,SYMBOL_TRADE_CALC_MODE));
   const string sector=StringFormat("%I64d",SymbolInfoInteger(symbol,SYMBOL_SECTOR));
   const string chart_mode=StringFormat("%I64d",SymbolInfoInteger(symbol,SYMBOL_CHART_MODE));
   const string metadata=StringFormat("{\"symbol\":\"%s\",\"description\":\"%s\",\"digits\":%d,\"tick_size\":\"%s\",\"volume_min\":\"%s\",\"volume_max\":\"%s\",\"volume_step\":\"%s\",\"trade_mode\":%I64d,\"point_size\":\"%s\",\"contract_size\":\"%s\",\"stops_level\":%I64d,\"freeze_level\":%I64d,\"filling_mode\":%I64d,\"order_mode\":%I64d,\"expiration_mode\":%I64d,\"trade_execution\":%I64d}",JsonEscape(symbol),description,digits,DoubleToString(tick_size,tick_digits),DoubleToString(volume_min,8),DoubleToString(volume_max,8),DoubleToString(volume_step,8),SymbolInfoInteger(symbol,SYMBOL_TRADE_MODE),DoubleToString(point_size,tick_digits),DoubleToString(contract_size,8),SymbolInfoInteger(symbol,SYMBOL_TRADE_STOPS_LEVEL),SymbolInfoInteger(symbol,SYMBOL_TRADE_FREEZE_LEVEL),SymbolInfoInteger(symbol,SYMBOL_FILLING_MODE),SymbolInfoInteger(symbol,SYMBOL_ORDER_MODE),SymbolInfoInteger(symbol,SYMBOL_EXPIRATION_MODE),SymbolInfoInteger(symbol,SYMBOL_TRADE_EXEMODE));
   return StringSubstr(metadata,0,StringLen(metadata)-1)+","+AccountTickValuesJson(symbol,tick_size)+",\"currency_profit\":\""+profit_currency+"\",\"currency_base\":"+base_currency+",\"exchange\":"+exchange+",\"isin\":"+isin+",\"calc_mode\":"+calc_mode+",\"sector\":"+sector+",\"chart_mode\":"+chart_mode+",\"quote_sessions\":"+QuoteSessionsJson(symbol)+"}";
  }

struct PendingSymbolSearch { bool active; string needle; long limit; int cursor; int total; int found; string body; };
PendingSymbolSearch g_symbol_search;

void ClearPendingSymbolSearch()
  {
   g_symbol_search.active=false;
   g_symbol_search.needle="";
   g_symbol_search.body="";
  }

// Advances the parked scan by at most one work slice per timer turn, then sends
// the answer on the turn that finishes it.
void PollPendingSymbolSearch()
  {
   if(!g_symbol_search.active || g_state!=BRIDGE_READY) return;
   const ulong started=GetTickCount64();
   while(g_symbol_search.cursor<g_symbol_search.total && g_symbol_search.found<(int)g_symbol_search.limit)
     {
      if(GetTickCount64()-started>=BRIDGE_TICK_WORK_SLICE_MS) return;
      const int i=g_symbol_search.cursor++;
      const string symbol=SymbolName(i,false);
      // An empty needle matches every symbol, and a symbol name that already
      // answers the query needs neither the description nor a second
      // lowercased copy of it.
      bool matches=(g_symbol_search.needle=="");
      string symbol_lower=symbol;
      if(!matches)
        {
         StringToLower(symbol_lower);
         matches=(StringFind(symbol_lower,g_symbol_search.needle)>=0);
        }
      if(!matches)
        {
         const string description=SymbolInfoString(symbol,SYMBOL_DESCRIPTION);
         string description_lower=description;
         StringToLower(description_lower);
         matches=(StringFind(description_lower,g_symbol_search.needle)>=0);
        }
      if(!matches) continue;
      if(!HasValidSymbolMetadata(symbol)) continue;
      if(g_symbol_search.found>0) g_symbol_search.body+=",";
      g_symbol_search.body+=SymbolMetadataJson(symbol);
      g_symbol_search.found++;
     }
   const string result=g_symbol_search.body+"]}}";
   ClearPendingSymbolSearch();
   if(!SendFrame(result)) SendProtocolError("FRAME_TOO_LARGE","symbol search result exceeds frame limit");
  }

bool SendSymbolSearchResult(const string request_id,const string query,const long limit)
  {
   if(limit<1 || limit>50)
     {
      SendProtocolError("INVALID_MESSAGE","symbol search limit must be 1..50");
      return false;
     }
   // Only the request is taken here: the scan itself runs on the timer.
   string needle=query;
   StringToLower(needle);
   g_symbol_search.active=true;
   g_symbol_search.needle=needle;
   g_symbol_search.limit=limit;
   g_symbol_search.cursor=0;
   g_symbol_search.total=SymbolsTotal(false);
   g_symbol_search.found=0;
   g_symbol_search.body=SessionEnvelopePrefix("symbol_search_result","ea-symbols-")+
                        StringFormat("{\"request_id\":\"%s\",\"query\":\"%s\",\"symbols\":[",JsonEscape(request_id),JsonEscape(query));
   return true;
  }

// The symbol-info requests the terminal cannot describe yet: right after MT5
// starts, a symbol the broker lists may not be loaded yet. The app sends one per
// open chart, so each waits in the order it came until its symbol can be
// described; an answer to a request a chart gave up on is ignored there.
struct PendingSymbolInfo { string request_id; string symbol; };
PendingSymbolInfo g_symbol_info[];
// Two per followed chart: a request its chart gave up may still wait beside the
// successor that replaced it.
#define BRIDGE_PENDING_SYMBOL_INFO_MAX (BRIDGE_MAX_CHART_FEEDS*2)

void ClearPendingSymbolInfo()
  {
   ArrayResize(g_symbol_info,0);
  }

void RemovePendingSymbolInfo(const int index)
  {
   const int total=ArraySize(g_symbol_info);
   if(index<0 || index>=total) return;
   for(int i=index+1;i<total;i++) g_symbol_info[i-1]=g_symbol_info[i];
   ArrayResize(g_symbol_info,total-1);
  }

// Answers every waiting request whose symbol the terminal can describe now; the
// rest keep waiting in the order they came.
void PollPendingSymbolInfo()
  {
   if(g_state!=BRIDGE_READY) return;
   int index=0;
   while(index<ArraySize(g_symbol_info))
     {
      const string symbol=g_symbol_info[index].symbol;
      if(!EnsureSymbol(symbol) || !HasValidSymbolMetadata(symbol)) { index++; continue; }
      const string payload=StringFormat("{\"request_id\":\"%s\",\"symbol_info\":%s}",JsonEscape(g_symbol_info[index].request_id),SymbolMetadataJson(symbol));
      RemovePendingSymbolInfo(index);
      if(!SendFrame(SessionEnvelope("symbol_info_result","ea-symbol-info-",payload)))
        {
         SendProtocolError("FRAME_TOO_LARGE","symbol info result exceeds frame limit");
         return;
        }
     }
  }

void TakeSymbolInfoRequest(const string request_id,const string symbol)
  {
   if(symbol=="")
     {
      SendProtocolError("INVALID_MESSAGE","unsupported symbol info request");
      return;
     }
   const int total=ArraySize(g_symbol_info);
   // Past the bound the oldest waiting request goes, so a chart that stopped
   // waiting never delays the newest one.
   if(total>=BRIDGE_PENDING_SYMBOL_INFO_MAX) RemovePendingSymbolInfo(0);
   const int count=ArraySize(g_symbol_info);
   ArrayResize(g_symbol_info,count+1);
   g_symbol_info[count].request_id=request_id;
   g_symbol_info[count].symbol=symbol;
   PollPendingSymbolInfo();
  }

string CandleJson(const MqlRates &bar,const int digits)
  {
   return StringFormat("{\"time_ms\":%I64d,\"open\":\"%s\",\"high\":\"%s\",\"low\":\"%s\",\"close\":\"%s\",\"tick_volume\":%I64u,\"spread\":%d,\"real_volume\":%I64u}",
                       (long)bar.time*1000,DoubleToString(bar.open,digits),DoubleToString(bar.high,digits),DoubleToString(bar.low,digits),DoubleToString(bar.close,digits),bar.tick_volume,bar.spread,bar.real_volume);
  }

void SendProtocolError(const string code,const string message)
  {
   const string payload=StringFormat("{\"code\":\"%s\",\"message\":\"%s\",\"retryable\":false}",JsonEscape(code),JsonEscape(message));
   SendFrame(SessionEnvelope("error","ea-",payload));
  }

// A correlated failure of one market-data request: the frame carries the
// request's own id, so the app fails that request, not the session.
void SendCorrelatedError(const string request_id,const string reason,const string disconnect_reason)
  {
   const string payload=StringFormat("{\"code\":\"INTERNAL_ERROR\",\"message\":\"%s\",\"retryable\":false}",JsonEscape(reason));
   const string error=StringFormat("{\"v\":1,\"type\":\"error\",\"id\":\"%s\",\"session_id\":\"%s\",\"sent_at_ms\":%I64u,\"payload\":%s}",JsonEscape(request_id),JsonEscape(g_session_id),(ulong)TimeGMT()*1000,payload);
   if(!SendFrame(error)) DisconnectAndRetry(disconnect_reason);
  }

void SendCorrelatedHistoryError(const string request_id,const string reason)
  {
   PrintFormat("BetterChartsBridge history request failed: id=%s reason=%s",request_id,reason);
   SendCorrelatedError(request_id,reason,"history page error send failed");
  }

string TickJson(const MqlTick &tick,const int digits)
  {
   return "{"+TickJsonFields(tick,digits)+"}";
  }

string TickJsonFields(const MqlTick &tick,const int digits)
  {
   return StringFormat("\"time_ms\":%I64d,\"bid\":\"%s\",\"ask\":\"%s\",\"last\":\"%s\",\"volume\":%I64u,\"volume_real\":\"%s\",\"flags\":%u",
                       tick.time_msc,DoubleToString(tick.bid,digits),DoubleToString(tick.ask,digits),DoubleToString(tick.last,digits),tick.volume,DoubleToString(tick.volume_real,8),(uint)tick.flags);
  }

// Skips the JSON whitespace before the next token.
int JsonNextValueStart(const string json,int index)
  {
   while(index<StringLen(json) && StringGetCharacter(json,index)<=32) index++;
   return index;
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

//--- followed chart feeds ---------------------------------------------------

// Empties every followed feed, so a new session starts from no chart at all.
void ResetChartFeeds()
  {
   ArrayResize(g_symbol_feeds,0);
   ArrayResize(g_bar_feeds,0);
   g_active_symbol="";
   g_next_symbol_feed=0;
  }

int FindSymbolFeed(const string symbol)
  {
   const int total=ArraySize(g_symbol_feeds);
   for(int i=0;i<total;i++)
     {
      if(g_symbol_feeds[i].symbol==symbol) return i;
     }
   return -1;
  }

int FindBarFeed(const string symbol,const string timeframe_name)
  {
   const int total=ArraySize(g_bar_feeds);
   for(int i=0;i<total;i++)
     {
      if(g_bar_feeds[i].symbol==symbol && g_bar_feeds[i].timeframe_name==timeframe_name) return i;
     }
   return -1;
  }

// A symbol feed nothing has been sent for yet, so the first poll of the feed
// publishes its quote, its tick stream and its bars.
void AppendSymbolFeed(const string symbol)
  {
   const int total=ArraySize(g_symbol_feeds);
   if(total>=BRIDGE_MAX_CHART_FEEDS) return;
   MqlTick empty_quote={};
   ArrayResize(g_symbol_feeds,total+1);
   g_symbol_feeds[total].symbol=symbol;
   g_symbol_feeds[total].have_last_quote=false;
   g_symbol_feeds[total].last_quote=empty_quote;
   g_symbol_feeds[total].tick_stream_from_ms=0;
   g_symbol_feeds[total].last_bar_poll_ms=0;
  }

void RemoveSymbolFeed(const int index)
  {
   const int total=ArraySize(g_symbol_feeds);
   if(index<0 || index>=total) return;
   for(int i=index+1;i<total;i++) g_symbol_feeds[i-1]=g_symbol_feeds[i];
   ArrayResize(g_symbol_feeds,total-1);
  }

void AppendBarFeed(const string symbol,const string timeframe_name,const ENUM_TIMEFRAMES timeframe)
  {
   const int total=ArraySize(g_bar_feeds);
   if(total>=BRIDGE_MAX_CHART_FEEDS) return;
   MqlRates empty_bar={};
   ArrayResize(g_bar_feeds,total+1);
   g_bar_feeds[total].symbol=symbol;
   g_bar_feeds[total].timeframe_name=timeframe_name;
   g_bar_feeds[total].timeframe=timeframe;
   g_bar_feeds[total].have_last_bar=false;
   g_bar_feeds[total].last_bar=empty_bar;
  }

void RemoveBarFeed(const int index)
  {
   const int total=ArraySize(g_bar_feeds);
   if(index<0 || index>=total) return;
   for(int i=index+1;i<total;i++) g_bar_feeds[i-1]=g_bar_feeds[i];
   ArrayResize(g_bar_feeds,total-1);
  }

bool SymbolListed(const string &symbols[],const int count,const string symbol)
  {
   if(symbol=="") return false;
   for(int i=0;i<count;i++)
     {
      if(symbols[i]==symbol) return true;
     }
   return false;
  }

bool FeedListed(const string &symbols[],const string &timeframe_names[],const int count,const string symbol,const string timeframe_name)
  {
   for(int i=0;i<count;i++)
     {
      if(symbols[i]==symbol && timeframe_names[i]==timeframe_name) return true;
     }
   return false;
  }

// Drops every followed symbol the new list no longer names and adds the symbols
// it names that are not followed yet. A symbol in both lists keeps its feed, so
// its quote and its ticks are not sent again.
void SyncSymbolFeeds(const string &symbols[],const int count)
  {
   for(int i=ArraySize(g_symbol_feeds)-1;i>=0;i--)
     {
      if(SymbolListed(symbols,count,g_symbol_feeds[i].symbol)) continue;
      RemoveSymbolFeed(i);
     }
   for(int i=0;i<count;i++)
     {
      if(FindSymbolFeed(symbols[i])>=0) continue;
      AppendSymbolFeed(symbols[i]);
     }
  }

// The same for the bar feeds of the listed symbol and timeframe pairs: a pair in
// both lists keeps its feed, so the bar it already sent is not sent again.
void SyncBarFeeds(const string &symbols[],const string &timeframe_names[],const ENUM_TIMEFRAMES &periods[],const int count)
  {
   for(int i=ArraySize(g_bar_feeds)-1;i>=0;i--)
     {
      if(FeedListed(symbols,timeframe_names,count,g_bar_feeds[i].symbol,g_bar_feeds[i].timeframe_name)) continue;
      RemoveBarFeed(i);
     }
   for(int i=0;i<count;i++)
     {
      if(FindBarFeed(symbols[i],timeframe_names[i])>=0) continue;
      AppendBarFeed(symbols[i],timeframe_names[i],periods[i]);
     }
  }

bool SameBar(const MqlRates &a,const MqlRates &b)
  {
   return a.time==b.time && a.open==b.open && a.high==b.high && a.low==b.low && a.close==b.close &&
          a.tick_volume==b.tick_volume && a.spread==b.spread && a.real_volume==b.real_volume;
  }

bool SameTick(const MqlTick &a,const MqlTick &b)
  {
   return a.time==b.time && a.time_msc==b.time_msc && a.bid==b.bid && a.ask==b.ask && a.last==b.last &&
          a.volume==b.volume && a.volume_real==b.volume_real && a.flags==b.flags;
  }

bool PollCurrentQuote(const int index)
  {
   if(g_state!=BRIDGE_READY || index<0 || index>=ArraySize(g_symbol_feeds)) return false;
   const string symbol=g_symbol_feeds[index].symbol;
   MqlTick current;
   if(!SymbolInfoTick(symbol,current)) return false;
   if(g_symbol_feeds[index].have_last_quote && SameTick(current,g_symbol_feeds[index].last_quote)) return false;
   // The stream frame goes out before the quote: the host answers a live tick
   // read from the stream, so a quote certifying its own millisecond before the
   // ticks of that millisecond arrived would leave it a window it cannot fill.
   if(!PollTickStream(index,current))
     {
      DisconnectAndRetry("tick stream send failed");
      return false;
     }
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const string payload=StringFormat("{\"symbol\":\"%s\",%s}",JsonEscape(symbol),TickJsonFields(current,digits));
   const string quote=SessionEnvelope("quote_update","ea-quote-",payload);
   if(!SendFrame(quote)) return false;
   if(g_state!=BRIDGE_READY || index>=ArraySize(g_symbol_feeds)) return false;
   g_symbol_feeds[index].last_quote=current;
   g_symbol_feeds[index].have_last_quote=true;
   return true;
  }

//--- live tick stream: the followed symbols' ticks pushed as chained frames ---

// Forgets the millisecond the next frame of this symbol feed starts at, so the
// next frame anchors the stream at a later quote.
void ResetTickStream(const int index)
  {
   if(index<0 || index>=ArraySize(g_symbol_feeds)) return;
   g_symbol_feeds[index].tick_stream_from_ms=0;
  }

// Anchors the stream of one symbol feed at the quote the EA just read unless it
// already runs: a stream starts at the quote that opened it, and a different
// from_ms is what the host reads as a stream restarted elsewhere.
bool AnchorTickStream(const int index,const long time_msc)
  {
   if(index<0 || index>=ArraySize(g_symbol_feeds)) return false;
   if(g_symbol_feeds[index].tick_stream_from_ms>0) return true;
   ResetTickStream(index);
   if(time_msc<=0) return false;
   g_symbol_feeds[index].tick_stream_from_ms=time_msc;
   return true;
  }

// Forgets which symbols' ticks were read: after a lost broker link or an EA start
// MT5 may load them again, so the history reader must read them first.
void ForgetReadyTicks()
  { GlobalVariablesDeleteAll(BRIDGE_TICKS_READY_PREFIX); }

// Drops the marks once per change of the broker link. Both edges count: the history
// reader can finish a read and mark its symbol while the link is down.
void ForgetReadyTicksOnLinkChange()
  {
   const bool link_up=(TerminalInfoInteger(TERMINAL_CONNECTED)!=0);
   if(link_up==g_ready_ticks_link_up) return;
   g_ready_ticks_link_up=link_up;
   ForgetReadyTicks();
  }

// The payload of a tick_stream frame up to its tick records: the symbol, the
// window [from_ms,to_ms) the frame certifies and the symbol's tick size.
string TickStreamHeader(const string symbol,const long from_ms,const long to_ms,const string tick_size)
  {
   return StringFormat("{\"symbol\":\"%s\",\"from_ms\":%I64d,\"to_ms\":%I64d,\"tick_size\":\"%s\",\"ticks\":[",
                       JsonEscape(symbol),from_ms,to_ms,tick_size);
  }

// How many of the first `copied` ticks have a record that fits `budget` bytes,
// their separators included. A tick record holds numbers and punctuation only,
// so its characters are its UTF-8 bytes.
int TickStreamRecordsFit(const MqlTick &ticks[],const int copied,const int digits,const int budget)
  {
   int fit=0;
   int bytes=0;
   while(fit<copied)
     {
      const int cost=StringLen(TickJson(ticks[fit],digits))+(fit>0 ? 1 : 0);
      if(bytes+cost>budget) break;
      bytes+=cost;
      fit++;
     }
   return fit;
  }

// One chained tick_stream frame of one symbol feed's live window. Returns
// false only when the frame could not be sent, which ends the session (the
// caller disconnects); a window with nothing new to certify sends nothing and
// returns true.
bool PollTickStream(const int index,const MqlTick &quote)
  {
   if(!g_tick_stream_enabled || g_state!=BRIDGE_READY) return true;
   if(index<0 || index>=ArraySize(g_symbol_feeds)) return true;
   const string symbol=g_symbol_feeds[index].symbol;
   // OnTick can run before the timer sees a restored link.
   ForgetReadyTicksOnLinkChange();
   if(TerminalInfoInteger(TERMINAL_CONNECTED)==0 || !SymbolIsSynchronized(symbol) ||
      !GlobalVariableCheck(BRIDGE_TICKS_READY_PREFIX+symbol))
     {
      // CopyTicks can block the EA's timer, and with it every order command, for over
      // a minute while MT5 loads a symbol's ticks, even once the symbol reports itself
      // synchronized. The history reader takes that wait on its own thread; until it
      // has, the stream restarts at a later quote and the host reads the uncovered
      // window from the reader.
      ResetTickStream(index);
      return true;
     }
   if(!AnchorTickStream(index,quote.time_msc)) return true;
   const long from_ms=g_symbol_feeds[index].tick_stream_from_ms;
   MqlTick ticks[];
   const int copied=CopyTicks(symbol,ticks,(uint)COPY_TICKS_ALL,(ulong)from_ms,g_max_ticks_per_page);
   // A failed or empty read leaves the anchor where it is: the next turn reads
   // the same window again, and no frame certifies a window it does not hold.
   if(copied<=0) return true;
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const string tick_size=DoubleToString(SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE),digits);
   // The frame's bytes that are not its records, measured at their widest, so no
   // record can push the frame past the negotiated limit: the envelope this turn
   // will send (measured with the id after the current one, which is the id
   // SessionEnvelope takes next, without consuming it) and the payload's own
   // text, whose to_ms is at most one past the newest tick the read holds.
   const long widest_to_ms=ticks[copied-1].time_msc+1;
   const string envelope=SessionEnvelope("tick_stream","ea-stream-","",IntegerToString((long)(g_message_id+1)));
   const string payload_text=TickStreamHeader(symbol,from_ms,widest_to_ms,tick_size)+"]}";
   uchar envelope_bytes[],payload_text_bytes[];
   if(!Utf8Bytes(envelope,envelope_bytes) || !Utf8Bytes(payload_text,payload_text_bytes)) return false;
   const int overhead_bytes=ArraySize(envelope_bytes)+ArraySize(payload_text_bytes);
   if(overhead_bytes>(int)g_max_frame_bytes) return false;
   const int fit=TickStreamRecordsFit(ticks,copied,digits,(int)g_max_frame_bytes-overhead_bytes);
   long to_ms=0;
   long next_from_ms=0;
   int kept=fit;
   if(fit==copied && copied<(int)g_max_ticks_per_page)
     {
      to_ms=widest_to_ms;
      // MT5 can still deliver ticks of the newest millisecond.
      next_from_ms=ticks[copied-1].time_msc;
     }
   else
     {
      // The count or the byte budget cut the read: the frame ends at the
      // millisecond of the first tick it could not take, and the ticks of that
      // millisecond already appended go to the next frame, so no frame ends
      // inside a millisecond it holds only partly.
      to_ms=(fit<copied ? ticks[fit].time_msc : ticks[copied-1].time_msc);
      next_from_ms=to_ms;
      while(kept>0 && ticks[kept-1].time_msc>=to_ms) kept--;
     }
   if(kept==0)
     {
      // Every tick of the window shares the millisecond the stream is anchored
      // at, so no frame can advance the anchor: the stream restarts at a later
      // quote, which the host reads as a gap.
      PrintFormat("BetterChartsBridge tick stream reset: symbol=%s from_ms=%I64d ticks=%d",symbol,from_ms,copied);
      ResetTickStream(index);
      return true;
     }
   string records="";
   for(int i=0;i<kept;i++)
     {
      if(i>0) records+=",";
      records+=TickJson(ticks[i],digits);
     }
   const string payload=TickStreamHeader(symbol,from_ms,to_ms,tick_size)+records+"]}";
   if(!SendFrame(SessionEnvelope("tick_stream","ea-stream-",payload))) return false;
   if(g_state!=BRIDGE_READY || index>=ArraySize(g_symbol_feeds)) return false;
   g_symbol_feeds[index].tick_stream_from_ms=next_from_ms;
   return true;
  }

//--- chart feeds request ----------------------------------------------------

// Character codes of the quoted string delimiter and of the escape that keeps a
// quote inside a string from closing it.
#define BRIDGE_JSON_QUOTE_CHAR 34
#define BRIDGE_JSON_ESCAPE_CHAR 92

// The index of the character that closes the block opened at `start`, or -1
// when there is none: a bracket or brace inside a quoted string never closes it.
int JsonBlockEnd(const string text,const int start,const ushort open_char,const ushort close_char)
  {
   const int length=StringLen(text);
   int depth=0;
   bool in_string=false;
   for(int index=start;index<length;index++)
     {
      const ushort c=StringGetCharacter(text,index);
      if(in_string)
        {
         // A backslash escapes the next character, so \" never ends the string.
         if(c==BRIDGE_JSON_ESCAPE_CHAR) { index++; continue; }
         if(c==BRIDGE_JSON_QUOTE_CHAR) in_string=false;
         continue;
        }
      if(c==BRIDGE_JSON_QUOTE_CHAR) { in_string=true; continue; }
      if(c==open_char) depth++;
      else if(c==close_char)
        {
         depth--;
         if(depth==0) return index;
        }
     }
   return -1;
  }

// The text of the `field` array of a request, delimiters included, or "" when
// the request holds none: a bracket inside a quoted string never ends it.
bool JsonArrayText(const string json,const string field,string &text)
  {
   text="";
   const string marker="\""+field+"\"";
   const int marker_at=StringFind(json,marker);
   if(marker_at<0) return false;
   int index=JsonNextValueStart(json,marker_at+StringLen(marker));
   if(index>=StringLen(json) || StringGetCharacter(json,index)!=':') return false;
   index=JsonNextValueStart(json,index+1);
   if(index>=StringLen(json) || StringGetCharacter(json,index)!='[') return false;
   const int end=JsonBlockEnd(json,index,'[',']');
   if(end<0) return false;
   text=StringSubstr(json,index,end-index+1);
   return true;
  }

// One feed object: a non-empty symbol and a timeframe this terminal supports.
bool ParseFeedEntry(const string object,string &symbol,string &timeframe_name,ENUM_TIMEFRAMES &timeframe)
  {
   symbol=JsonStringField(object,"symbol");
   timeframe_name=JsonStringField(object,"timeframe");
   if(symbol=="") return false;
   return ParseTimeframe(timeframe_name,timeframe);
  }

// The feeds a chart_feeds_request names: at least one, never more than
// BRIDGE_MAX_CHART_FEEDS, and no symbol and timeframe twice. Returns false for a
// message it cannot follow whole, and changes nothing.
bool CollectChartFeeds(const string json,string &symbols[],string &timeframe_names[],ENUM_TIMEFRAMES &periods[],int &count)
  {
   count=0;
   string array_text="";
   if(!JsonArrayText(json,"feeds",array_text)) return false;
   const int length=StringLen(array_text);
   int position=1;
   bool closed=false;
   while(position<length)
     {
      const ushort c=StringGetCharacter(array_text,position);
      if(c==' ' || c=='\t' || c=='\n' || c=='\r' || c==',') { position++; continue; }
      if(c==93) { closed=true; break; }
      if(c!=123) return false;
      const int end=JsonBlockEnd(array_text,position,'{','}');
      if(end<0) return false;
      if(count>=BRIDGE_MAX_CHART_FEEDS) return false;
      string symbol="";
      string timeframe_name="";
      ENUM_TIMEFRAMES timeframe=PERIOD_M1;
      if(!ParseFeedEntry(StringSubstr(array_text,position,end-position+1),symbol,timeframe_name,timeframe)) return false;
      for(int i=0;i<count;i++)
        {
         if(symbols[i]==symbol && periods[i]==timeframe) return false;
        }
      symbols[count]=symbol;
      timeframe_names[count]=timeframe_name;
      periods[count]=timeframe;
      count++;
      position=end+1;
     }
   return closed && count>0;
  }

// The active symbol the request names, "" when the field is absent or null.
// Returns false when the field holds anything but a non-empty string or null,
// so a malformed value refuses the whole message.
bool ReadActiveSymbol(const string json,string &symbol)
  {
   symbol="";
   const string marker="\"active_symbol\"";
   const int marker_at=StringFind(json,marker);
   if(marker_at<0) return true;
   int index=JsonNextValueStart(json,marker_at+StringLen(marker));
   if(index>=StringLen(json) || StringGetCharacter(json,index)!=':') return false;
   index=JsonNextValueStart(json,index+1);
   if(index>=StringLen(json)) return false;
   if(StringGetCharacter(json,index)!=34) return StringSubstr(json,index,4)=="null";
   const int end=StringFind(json,"\"",index+1);
   if(end<0) return false;
   symbol=StringSubstr(json,index+1,end-index-1);
   return symbol!="";
  }

// Follows the feeds of a chart_feeds_request: the list replaces the one before,
// a feed in both lists keeps its state, so its quote and its bar are not sent
// again, and a symbol this terminal refuses is left out without stopping the
// others.
void FollowChartFeeds(const string json)
  {
   string symbols[BRIDGE_MAX_CHART_FEEDS];
   string timeframe_names[BRIDGE_MAX_CHART_FEEDS];
   ENUM_TIMEFRAMES periods[BRIDGE_MAX_CHART_FEEDS];
   int feed_count=0;
   if(!CollectChartFeeds(json,symbols,timeframe_names,periods,feed_count))
     {
      SendProtocolError("INVALID_MESSAGE","invalid chart feeds request");
      return;
     }
   string requested_active="";
   if(!ReadActiveSymbol(json,requested_active) ||
      (requested_active!="" && !SymbolListed(symbols,feed_count,requested_active)))
     {
      SendProtocolError("INVALID_MESSAGE","invalid chart feeds request");
      return;
     }
   string kept_symbols[BRIDGE_MAX_CHART_FEEDS];
   int kept_count=0;
   for(int i=0;i<feed_count;i++)
     {
      if(SymbolListed(kept_symbols,kept_count,symbols[i])) continue;
      if(!EnsureSymbol(symbols[i]))
        {
         PrintFormat("BetterChartsBridge chart feed for %s unavailable: symbol not in this terminal",symbols[i]);
         continue;
        }
      kept_symbols[kept_count]=symbols[i];
      kept_count++;
     }
   string bar_symbols[BRIDGE_MAX_CHART_FEEDS];
   string bar_timeframe_names[BRIDGE_MAX_CHART_FEEDS];
   ENUM_TIMEFRAMES bar_periods[BRIDGE_MAX_CHART_FEEDS];
   int bar_count=0;
   for(int i=0;i<feed_count;i++)
     {
      if(!SymbolListed(kept_symbols,kept_count,symbols[i])) continue;
      bar_symbols[bar_count]=symbols[i];
      bar_timeframe_names[bar_count]=timeframe_names[i];
      bar_periods[bar_count]=periods[i];
      bar_count++;
     }
   SyncSymbolFeeds(kept_symbols,kept_count);
   SyncBarFeeds(bar_symbols,bar_timeframe_names,bar_periods,bar_count);
   const string previous_active=g_active_symbol;
   g_active_symbol=(SymbolListed(kept_symbols,kept_count,requested_active) ? requested_active : "");
   // The app refuses orders until a heartbeat names the active symbol, so a
   // changed one is named on the next timer turn.
   if(g_active_symbol!=previous_active) g_last_heartbeat_ms=0;
  }

// The history reader has already delivered this window, so the chart's series is
// the one the live feed reads; the app asks for the feed once the window arrived.
// The older one-feed request replaces every followed feed with this one.
void ActivateChartFeed(const string symbol,const string timeframe_name)
  {
   ResetChartFeeds();
   ENUM_TIMEFRAMES timeframe=PERIOD_M1;
   if(!ParseTimeframe(timeframe_name,timeframe))
     {
      SendProtocolError("INVALID_MESSAGE","unsupported timeframe");
      return;
     }
   if(!EnsureSymbol(symbol))
     {
      PrintFormat("BetterChartsBridge chart feed for %s unavailable: symbol not in this terminal",symbol);
      return;
     }
   AppendSymbolFeed(symbol);
   AppendBarFeed(symbol,timeframe_name,timeframe);
   g_active_symbol=symbol;
  }

void PollCurrentBar(const int index)
  {
   if(g_state!=BRIDGE_READY || index<0 || index>=ArraySize(g_bar_feeds)) return;
   const string symbol=g_bar_feeds[index].symbol;
   const ENUM_TIMEFRAMES timeframe=g_bar_feeds[index].timeframe;
   // SeriesInfoInteger answers at once; an EA's CopyRates would wait while MT5 builds the series.
   if(SeriesInfoInteger(symbol,timeframe,SERIES_SYNCHRONIZED)==0) return;
   MqlRates current[];
   ArraySetAsSeries(current,false);
   if(CopyRates(symbol,timeframe,0,1,current)!=1) return;
   ArraySetAsSeries(current,false);
   if(g_bar_feeds[index].have_last_bar && SameBar(current[0],g_bar_feeds[index].last_bar)) return;
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const string payload=StringFormat("{\"symbol\":\"%s\",\"timeframe\":\"%s\",\"candle\":%s}",JsonEscape(symbol),g_bar_feeds[index].timeframe_name,CandleJson(current[0],digits));
   const string update=SessionEnvelope("bar_update","ea-bar-",payload);
   if(SendFrame(update))
     {
      g_bar_feeds[index].last_bar=current[0];
      g_bar_feeds[index].have_last_bar=true;
     }
  }

// One symbol feed: its quote (the tick_stream frame goes out first), then every
// bar feed of that symbol when the quote changed or the bar fallback passed.
// Returns false when the poll ended the session, so the caller stops.
bool PollSymbolFeed(const int index)
  {
   const bool quote_changed=PollCurrentQuote(index);
   if(g_state!=BRIDGE_READY) return false;
   if(index<0 || index>=ArraySize(g_symbol_feeds)) return true;
   const ulong now=GetTickCount64();
   if(!quote_changed && g_symbol_feeds[index].last_bar_poll_ms!=0 &&
      now-g_symbol_feeds[index].last_bar_poll_ms<BRIDGE_BAR_FALLBACK_MS) return true;
   // A bar can only advance on market data, so CopyRates belongs on the new
   // tick path. The slow fallback still catches late history corrections.
   const string symbol=g_symbol_feeds[index].symbol;
   g_symbol_feeds[index].last_bar_poll_ms=now;
   for(int bar=0;bar<ArraySize(g_bar_feeds);bar++)
     {
      if(g_bar_feeds[bar].symbol!=symbol) continue;
      PollCurrentBar(bar);
      if(g_state!=BRIDGE_READY) return false;
     }
   return true;
  }

// The active symbol's feed first, always, then the feeds beside it in turn: one
// turn spends at most BRIDGE_FEED_WORK_SLICE_MS on those, so the next turn goes
// on where this one stopped and every followed symbol gets its turn.
void PollMarketData()
  {
   if(g_state!=BRIDGE_READY) return;
   const int active_index=FindSymbolFeed(g_active_symbol);
   if(active_index>=0 && !PollSymbolFeed(active_index)) return;
   const ulong started_us=GetMicrosecondCount();
   int index=(g_next_symbol_feed>=0 && g_next_symbol_feed<ArraySize(g_symbol_feeds) ? g_next_symbol_feed : 0);
   for(int polled=0;polled<ArraySize(g_symbol_feeds);polled++)
     {
      if(g_state!=BRIDGE_READY) return;
      if(GetMicrosecondCount()-started_us>=(ulong)BRIDGE_FEED_WORK_SLICE_MS*1000) break;
      if(index!=active_index && !PollSymbolFeed(index)) return;
      index++;
      if(index>=ArraySize(g_symbol_feeds)) index=0;
     }
   g_next_symbol_feed=index;
  }

//--- watched symbols: the watchlist's prices, polled without delaying orders ---

enum WatchPollResult { WATCH_POLL_UNCHANGED=0, WATCH_POLL_QUOTE=1, WATCH_POLL_UNAVAILABLE=2 };

// One watched symbol's poll state. `selected` turns true once EnsureSymbol put
// the symbol in Market Watch; `last_tick` (a zeroed tick when the newest entry
// carried none) and `last_is_open` are the values that entry carries; `sent`
// marks that an entry reached the host, which is also how a refused symbol is
// reported once and then skipped; and `last_session_check_ms` bounds
// MarketSessionOpen to one call per BRIDGE_WATCH_SESSION_MS.
struct WatchedSymbol
  {
   string  symbol;
   bool    selected;
   MqlTick last_tick;
   bool    last_is_open;
   bool    sent;
   ulong   last_session_check_ms;
  };
WatchedSymbol g_watched_symbols[];
// The symbol the current round polls next, and the earliest tick the next round
// may start at.
int g_watch_next_symbol=0;
ulong g_watch_next_round_ms=0;

// Empties the watch list and forgets every poll state, so a new request or a
// new session starts from no symbol at all.
void ResetWatchedSymbols()
  {
   ArrayResize(g_watched_symbols,0);
   g_watch_next_symbol=0;
   g_watch_next_round_ms=0;
  }

// One watched quote tick: decimal price strings and the quote's millisecond,
// which is positive because an unpriced tick never takes this path.
string WatchTickJson(const MqlTick &tick,const int digits)
  {
   return StringFormat("{\"time_ms\":%I64d,\"bid\":\"%s\",\"ask\":\"%s\",\"last\":\"%s\"}",
                       tick.time_msc,DoubleToString(tick.bid,digits),DoubleToString(tick.ask,digits),DoubleToString(tick.last,digits));
  }

// One entry of a watch_quotes frame: the symbol, its tick (null while MT5 has
// no price, which a zeroed tick says), its chart mode (0 bid, 1 last) and its
// market session.
string WatchQuoteEntryJson(const string symbol,const MqlTick &tick,const bool is_open)
  {
   const int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   const string tick_json=(tick.time_msc>0 ? WatchTickJson(tick,digits) : "null");
   return StringFormat("{\"symbol\":\"%s\",\"tick\":%s,\"chart_mode\":%I64d,\"is_open\":%s}",
                       JsonEscape(symbol),tick_json,SymbolInfoInteger(symbol,SYMBOL_CHART_MODE),(is_open?"true":"false"));
  }

// What one poll of one watched symbol asks the frame to carry. The symbol is
// ensured on its first poll and a refused one is reported once, never polled
// again. Only terminal reads belong here: a daily series MT5 still has to build
// would block the order thread.
WatchPollResult PollWatchedSymbol(const int index,const ulong now,MqlTick &tick,bool &is_open)
  {
   MqlTick empty_tick={};
   tick=empty_tick;
   is_open=false;
   const WatchedSymbol watched=g_watched_symbols[index];
   if(!watched.selected)
     {
      if(watched.sent) return WATCH_POLL_UNCHANGED;
      if(!EnsureSymbol(watched.symbol)) return WATCH_POLL_UNAVAILABLE;
      g_watched_symbols[index].selected=true;
     }
   MqlTick live;
   if(SymbolInfoTick(watched.symbol,live) && live.time_msc>0) tick=live;
   is_open=watched.last_is_open;
   if(watched.last_session_check_ms==0 || now-watched.last_session_check_ms>=BRIDGE_WATCH_SESSION_MS)
     {
      is_open=MarketSessionOpen(watched.symbol);
      g_watched_symbols[index].last_session_check_ms=now;
     }
   const bool tick_changed=(tick.time_msc>0)!=(watched.last_tick.time_msc>0) ||
                            tick.bid!=watched.last_tick.bid || tick.ask!=watched.last_tick.ask || tick.last!=watched.last_tick.last;
   if(watched.sent && !tick_changed && is_open==watched.last_is_open) return WATCH_POLL_UNCHANGED;
   return WATCH_POLL_QUOTE;
  }

// Publishes the watchlist's prices: at most one watch_quotes frame per turn,
// carrying only that turn's entries. A round over the list starts at most every
// BRIDGE_WATCH_POLL_MS and one turn spends at most BRIDGE_WATCH_WORK_SLICE_MS on
// it, so the next turn goes on where this one stopped and an order command or
// the active chart never waits for the list.
void PollWatchedSymbols()
  {
   if(g_state!=BRIDGE_READY || !g_watch_quotes_enabled) return;
   const int total=ArraySize(g_watched_symbols);
   if(total==0) return;
   if(g_inflight || g_queue_count>0) return;
   const ulong now=GetTickCount64();
   if(g_watch_next_symbol>=total)
     {
      if(now<g_watch_next_round_ms) return;
      g_watch_next_symbol=0;
      g_watch_next_round_ms=now+BRIDGE_WATCH_POLL_MS;
     }
   const int half_frame=(int)(g_max_frame_bytes/2);
   const int budget=(half_frame<BRIDGE_WATCH_FRAME_CHARS ? half_frame : BRIDGE_WATCH_FRAME_CHARS);
   const ulong started_us=GetMicrosecondCount();
   string quotes_json="";
   string unavailable_json="";
   int pending[];
   int pending_count=0;
   int entry_chars=0;
   while(g_watch_next_symbol<total)
     {
      if(GetMicrosecondCount()-started_us>=(ulong)BRIDGE_WATCH_WORK_SLICE_MS*1000) break;
      // Checked before the poll so a symbol's session check is never spent on an
      // entry the frame cannot carry: the frame passes the budget by at most one
      // entry, which the half-frame bound has room for, and one entry cannot
      // block the list.
      if(entry_chars>=budget) break;
      const int index=g_watch_next_symbol;
      MqlTick tick;
      bool is_open=false;
      const WatchPollResult result=PollWatchedSymbol(index,now,tick,is_open);
      if(result==WATCH_POLL_UNCHANGED)
        {
         g_watch_next_symbol++;
         continue;
        }
      const string symbol=g_watched_symbols[index].symbol;
      const string entry=(result==WATCH_POLL_UNAVAILABLE ? "\""+JsonEscape(symbol)+"\"" : WatchQuoteEntryJson(symbol,tick,is_open));
      if(result==WATCH_POLL_UNAVAILABLE)
        {
         if(unavailable_json!="") unavailable_json+=",";
         unavailable_json+=entry;
        }
      else
        {
         if(quotes_json!="") quotes_json+=",";
         quotes_json+=entry;
         g_watched_symbols[index].last_tick=tick;
         g_watched_symbols[index].last_is_open=is_open;
        }
      ArrayResize(pending,pending_count+1);
      pending[pending_count]=index;
      pending_count++;
      entry_chars+=StringLen(entry);
      g_watch_next_symbol++;
     }
   if(pending_count==0) return;
   const string payload="{\"quotes\":["+quotes_json+"],\"unavailable\":["+unavailable_json+"]}";
   if(!SendFrame(SessionEnvelope("watch_quotes","ea-watch-",payload)))
     {
      DisconnectAndRetry("watch quotes send failed");
      return;
     }
   // Only a frame that left makes its entries the host's copy; a failed send
   // ends the session and drops the list with it.
   for(int i=0;i<pending_count;i++) g_watched_symbols[pending[i]].sent=true;
  }

// Reads the unique non-empty names of the request's "symbols" array, at most
// 128 bytes each. The list is bounded by the frame that carried it, so no extra
// cap can silently drop a requested symbol.
bool CollectWatchSymbols(const string json,string &symbols[])
  {
   ArrayResize(symbols,0);
   string array_text="";
   if(!JsonArrayText(json,"symbols",array_text)) return false;
   const int length=StringLen(array_text);
   int position=1;
   bool closed=false;
   while(position<length)
     {
      const ushort c=StringGetCharacter(array_text,position);
      if(c==' ' || c=='\t' || c=='\n' || c=='\r' || c==',') { position++; continue; }
      if(c==93) { closed=true; break; }
      if(c!=34) return false;
      const int end=StringFind(array_text,"\"",position+1);
      if(end<0) return false;
      const string symbol=StringSubstr(array_text,position+1,end-position-1);
      if(symbol=="" || StringLen(symbol)>128 || SymbolListed(symbols,ArraySize(symbols),symbol)) return false;
      const int count=ArraySize(symbols);
      ArrayResize(symbols,count+1);
      symbols[count]=symbol;
      position=end+1;
     }
   return closed;
  }

// Replaces the watched list with the request's symbols and forgets every state,
// so each value is sent again; a message it cannot read whole is refused before
// anything changes.
void FollowWatchedSymbols(const string json)
  {
   string symbols[];
   if(!CollectWatchSymbols(json,symbols))
     {
      SendProtocolError("INVALID_MESSAGE","invalid watch quotes request");
      return;
     }
   ResetWatchedSymbols();
   const int count=ArraySize(symbols);
   ArrayResize(g_watched_symbols,count);
   MqlTick empty_tick={};
   for(int i=0;i<count;i++)
     {
      g_watched_symbols[i].symbol=symbols[i];
      g_watched_symbols[i].selected=false;
      g_watched_symbols[i].last_tick=empty_tick;
      g_watched_symbols[i].last_is_open=false;
      g_watched_symbols[i].sent=false;
      g_watched_symbols[i].last_session_check_ms=0;
     }
  }

//--- command registry, durable journal, and order-command frames -------------

string CommandLongJson(const long value)
  { return (value<0?"null":IntegerToString(value)); }

int FindCommand(const string command_id)
  {
   const int total=ArraySize(g_commands);
   for(int i=0;i<total;i++)
     {
      if(g_commands[i].command_id==command_id) return i;
     }
   return -1;
  }

string CommandJournalLine(const BridgeCommandRecord &rec)
  {
   return StringFormat("{\"command_id\":\"%s\",\"payload_hash\":\"%s\",\"at_update\":%I64d,\"status\":\"%s\",\"retcode\":%s,\"last_error\":%s,\"broker_order_id\":%s,\"deal_id\":%s,\"position_id\":%s,\"filled_volume\":%s,\"message\":%s,\"updated_at_ms\":%I64d}",
                       JsonEscape(rec.command_id),JsonEscape(rec.payload_hash),rec.at_update,JsonEscape(rec.status),
                       CommandLongJson(rec.retcode),CommandLongJson(rec.last_error),NullableJsonString(rec.broker_order_id),
                       NullableJsonString(rec.deal_id),NullableJsonString(rec.position_id),NullableJsonString(rec.filled_volume),
                       OptionalTextJson(rec.message),rec.updated_at_ms);
  }

bool JournalAppendLine(const string line)
  {
   const int handle=FileOpen(BRIDGE_COMMAND_JOURNAL,FILE_READ|FILE_WRITE|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(handle==INVALID_HANDLE) return false;
   FileSeek(handle,0,SEEK_END);
   const uint written=FileWriteString(handle,line+"\n");
   FileFlush(handle);
   FileClose(handle);
   return written>0;
  }

void RemoveCommandAt(const int index)
  {
   const int total=ArraySize(g_commands);
   if(index<0 || index>=total) return;
   for(int i=index+1;i<total;i++) g_commands[i-1]=g_commands[i];
   ArrayResize(g_commands,total-1);
  }

bool CommandIsActive(const string command_id)
  {
   if(command_id=="") return false;
   if(command_id==g_inflight_id || command_id==g_watch_id) return true;
   for(int i=0;i<g_queue_count;i++)
     {
      if(g_queue[i].command_id==command_id) return true;
     }
   return false;
  }

bool EvictOldestCommand()
  {
   const int total=ArraySize(g_commands);
   for(int i=0;i<total;i++)
     {
      if(CommandIsActive(g_commands[i].command_id)) continue;
      RemoveCommandAt(i);
      return true;
     }
   return false;
  }

bool ApplyCommandEvent(const string command_id,const string payload_hash,const string status,const long at_update,const long retcode,const long last_error,const string broker_order_id,const string deal_id,const string position_id,const string filled_volume,const string message,const long updated_at_ms)
  {
   int idx=FindCommand(command_id);
   if(idx<0)
     {
      if(ArraySize(g_commands)>=BRIDGE_COMMAND_REGISTRY_MAX && !EvictOldestCommand()) return false;
      const int total=ArraySize(g_commands)+1;
      ArrayResize(g_commands,total);
      idx=total-1;
      g_commands[idx].command_id=command_id;
      g_commands[idx].payload_hash="";
      g_commands[idx].status="";
      g_commands[idx].at_update=0;
      g_commands[idx].retcode=-1;
      g_commands[idx].last_error=-1;
      g_commands[idx].broker_order_id="";
      g_commands[idx].deal_id="";
      g_commands[idx].position_id="";
      g_commands[idx].filled_volume="";
      g_commands[idx].message="";
      g_commands[idx].updated_at_ms=0;
     }
   if(at_update<g_commands[idx].at_update) return false;
   if(payload_hash!="") g_commands[idx].payload_hash=payload_hash;
   g_commands[idx].status=status;
   g_commands[idx].at_update=at_update;
   g_commands[idx].retcode=retcode;
   g_commands[idx].last_error=last_error;
   if(broker_order_id!="") g_commands[idx].broker_order_id=broker_order_id;
   if(deal_id!="") g_commands[idx].deal_id=deal_id;
   if(position_id!="") g_commands[idx].position_id=position_id;
   if(filled_volume!="") g_commands[idx].filled_volume=filled_volume;
   if(message!="") g_commands[idx].message=message;
   g_commands[idx].updated_at_ms=updated_at_ms;
   return true;
  }

void LoadCommandJournal()
  {
   ArrayResize(g_commands,0);
   const int handle=FileOpen(BRIDGE_COMMAND_JOURNAL,FILE_READ|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(handle==INVALID_HANDLE)
     {
      Print("BetterChartsBridge: command journal unreadable at startup; continuing with an empty registry");
      return;
     }
   int events_read=0;
   while(!FileIsEnding(handle))
     {
      string line=FileReadString(handle);
      StringTrimRight(line);
      StringTrimLeft(line);
      if(StringLen(line)<2) continue;
      const string command_id=JsonStringField(line,"command_id");
      const string status=JsonStringField(line,"status");
      const long at_update=JsonIntegerField(line,"at_update",0);
      if(command_id=="" || status=="" || at_update<1) continue;
      ApplyCommandEvent(command_id,JsonStringField(line,"payload_hash"),status,at_update,
                         JsonIntegerField(line,"retcode",-1),JsonIntegerField(line,"last_error",-1),
                         JsonStringField(line,"broker_order_id"),JsonStringField(line,"deal_id"),
                         JsonStringField(line,"position_id"),JsonStringField(line,"filled_volume"),
                         JsonStringField(line,"message"),JsonIntegerField(line,"updated_at_ms",0));
      events_read++;
     }
   FileClose(handle);
   PrintFormat("BetterChartsBridge: command journal restored %d event(s); commands are never re-dispatched after restart",events_read);
  }

// Journals the transition first; returns 1=journalled, 0=journal write failed, -1=unknown command.
// Fields not present in this event keep their previous value so a replayed state
// still carries the strongest broker evidence seen so far.
int RecordCommandUpdate(const string command_id,const string status,const long retcode,const long last_error,const string broker_order_id,const string deal_id,const string position_id,const string filled_volume,const string message)
  {
   const int idx=FindCommand(command_id);
   if(idx<0) return -1;
   g_commands[idx].status=status;
   g_commands[idx].at_update++;
   if(retcode>=0) g_commands[idx].retcode=retcode;
   if(last_error>=0) g_commands[idx].last_error=last_error;
   if(broker_order_id!="") g_commands[idx].broker_order_id=broker_order_id;
   if(deal_id!="") g_commands[idx].deal_id=deal_id;
   if(position_id!="") g_commands[idx].position_id=position_id;
   if(filled_volume!="") g_commands[idx].filled_volume=filled_volume;
   if(message!="") g_commands[idx].message=message;
   g_commands[idx].updated_at_ms=(long)TimeGMT()*1000;
   if(!JournalAppendLine(CommandJournalLine(g_commands[idx]))) return 0;
   return 1;
  }

void SendOrderCommandUpdate(const string command_id)
  {
   const int idx=FindCommand(command_id);
   if(idx<0) return;
   const string payload=StringFormat("{\"command_id\":\"%s\",\"status\":\"%s\",\"retcode\":%s,\"last_error\":%s,\"broker_order_id\":%s,\"deal_id\":%s,\"position_id\":%s,\"filled_volume\":%s,\"message\":%s,\"updated_at_ms\":%I64d,\"at_update\":%I64d}",
                                     JsonEscape(g_commands[idx].command_id),JsonEscape(g_commands[idx].status),
                                     CommandLongJson(g_commands[idx].retcode),CommandLongJson(g_commands[idx].last_error),
                                     NullableJsonString(g_commands[idx].broker_order_id),NullableJsonString(g_commands[idx].deal_id),
                                     NullableJsonString(g_commands[idx].position_id),NullableJsonString(g_commands[idx].filled_volume),
                                     OptionalTextJson(g_commands[idx].message),g_commands[idx].updated_at_ms,g_commands[idx].at_update);
   const string frame=SessionEnvelope("order_command_update","ea-order-cmd-",payload);
   SendFrame(frame);
  }

void SendOrderCommandError(const string command_id,const string code,string message)
  {
   if(StringLen(message)>256) message=StringSubstr(message,0,256);
   const string payload=StringFormat("{\"command_id\":%s,\"code\":\"%s\",\"message\":\"%s\"}",NullableJsonString(command_id),JsonEscape(code),JsonEscape(message));
   SendFrame(SessionEnvelope("order_command_error","ea-order-cmd-error-",payload));
  }

string CommandPayloadHash(const string canonical)
  {
   uint hash=2166136261;
   const int length=StringLen(canonical);
   for(int i=0;i<length;i++)
     {
      hash^=(uint)StringGetCharacter(canonical,i);
      hash*=16777619;
     }
   return StringFormat("%08X",hash);
  }

// One command status write plus the report that follows it. The journal verdict
// alone decides the rest: -1 writes nothing (unknown command), 1 sends the
// update frame, anything else tells the app the journal is unavailable. Returns
// that verdict so a caller can still clear its own state on -1. The trailing
// parameters carry the evidence of a fill that a broker transaction reports
// (deal id and volume) and the terminal error of a failed call.
int PersistAndNotifyCommandUpdate(const string command_id,const string status,const string broker_order_id,const string position_id,const long retcode,const string message,const long last_error=-1,const string deal_id="",const string volume_text="")
  {
   const int journal_state=RecordCommandUpdate(command_id,status,retcode,last_error,broker_order_id,deal_id,position_id,volume_text,message);
   if(journal_state==-1) return -1;
   if(journal_state!=1) SendOrderCommandError(command_id,"JOURNAL_UNAVAILABLE","unable to write command journal");
   SendOrderCommandUpdate(command_id);
   return journal_state;
  }

void RecordTradeCallResult(const string command_id,const string status,const long retcode,const int last_error,const ulong order,const ulong deal,const ulong position,const string message)
  {
   PersistAndNotifyCommandUpdate(command_id,status,(order==0?"":IntegerToString((long)order)),(position==0?"":IntegerToString((long)position)),retcode,message,(long)last_error,(deal==0?"":IntegerToString((long)deal)));
  }

string TradeCallStatus(const bool ok,const uint retcode,const ulong order,const ulong deal)
  {
   // A lost connection leaves the broker outcome unknown; never guess either way.
   if(retcode==TRADE_RETCODE_CONNECTION) return "unknown";
   // Broker evidence beats the wrapper boolean: CTrade reports false for some
   // retcodes even though the server placed the order or filled partially.
   if(retcode==TRADE_RETCODE_DONE || order!=0 || deal!=0) return "server_accepted";
   return "rejected";
  }

void ClearWatch()
  {
   g_watch_id="";
   g_watch_kind="";
   g_watch_symbol="";
   g_watch_order=0;
   g_watch_position=0;
   g_watch_volume=0.0;
   g_watch_filled=0.0;
  }

void StartCommandWatch(const string command_id,const string kind,const string symbol,const ulong order,const ulong position,const double volume)
  {
   g_watch_id=command_id;
   g_watch_kind=kind;
   g_watch_symbol=symbol;
   g_watch_order=order;
   g_watch_position=position;
   g_watch_volume=volume;
   g_watch_filled=0.0;
  }

void MarkCommandInFlight(const string command_id)
  {
   g_inflight=true;
   g_inflight_id=command_id;
   g_inflight_since_ms=GetTickCount64();
  }

void ReleaseCommandInFlight()
  {
   g_inflight=false;
   g_inflight_id="";
  }

// Facts from OnTradeTransaction advance the watched command to filled or
// partially_filled; a late deal also resolves a command left unknown.
void HandleCommandTransaction(const MqlTradeTransaction &trans)
  {
   if(g_watch_id=="") return;
   if(trans.type!=TRADE_TRANSACTION_DEAL_ADD && trans.type!=TRADE_TRANSACTION_HISTORY_ADD) return;
   if(trans.deal==0) return;
   int idx=FindCommand(g_watch_id);
   if(idx<0) { ClearWatch(); return; }
   const string current=g_commands[idx].status;
   if(current=="filled" || current=="rejected") { ClearWatch(); return; }
   HistorySelect((datetime)(TimeCurrent()-86400),(datetime)(TimeCurrent()+60));
   ulong deal_order=(ulong)HistoryDealGetInteger(trans.deal,DEAL_ORDER);
   if(deal_order==0) deal_order=trans.order;
   ulong deal_position=(ulong)HistoryDealGetInteger(trans.deal,DEAL_POSITION_ID);
   double deal_volume=HistoryDealGetDouble(trans.deal,DEAL_VOLUME);
   if(deal_volume<=0.0) deal_volume=trans.volume;
   bool match=false;
   if(g_watch_kind=="submit" && g_watch_order!=0 && deal_order==g_watch_order) match=true;
   if(g_watch_position!=0 && deal_position!=0 && deal_position==g_watch_position) match=true;
   if(!match) return;
   if(deal_position!=0) g_watch_position=deal_position;
   g_watch_filled+=deal_volume;
   double step=0.00000001;
   if(g_watch_symbol!="")
     {
      const double symbol_step=SymbolInfoDouble(g_watch_symbol,SYMBOL_VOLUME_STEP);
      if(symbol_step>0.0) step=symbol_step;
     }
   const bool full=(g_watch_volume<=0.0 || g_watch_filled>=g_watch_volume-step*0.5);
   const string new_status=(full?"filled":"partially_filled");
   const int journal_state=PersistAndNotifyCommandUpdate(g_watch_id,new_status,(deal_order==0?"":IntegerToString((long)deal_order)),(deal_position==0?"":IntegerToString((long)deal_position)),-1,(full?"fill confirmed by OnTradeTransaction":"partial fill confirmed by OnTradeTransaction"),-1,IntegerToString((long)trans.deal),DoubleToString(deal_volume,8));
   if(journal_state==-1) { ClearWatch(); return; }
   if(full)
     {
      ReleaseCommandInFlight();
      ClearWatch();
     }
   else if(g_inflight) g_inflight_since_ms=GetTickCount64();
  }

// A command that dispatched but never received broker confirmation becomes
// unknown: released for the queue, never re-dispatched, watch kept.
void CheckCommandAckTimeout(const ulong now)
  {
   if(!g_inflight) return;
   if(now-g_inflight_since_ms<=BRIDGE_COMMAND_ACK_TIMEOUT_MS) return;
   const string timed_out_id=g_inflight_id;
   ReleaseCommandInFlight();
   PersistAndNotifyCommandUpdate(timed_out_id,"unknown","","",-1,"no broker confirmation arrived in time");
  }

bool BeginCommandDispatch(const string command_id)
  {
   const int journal_state=RecordCommandUpdate(command_id,"dispatching",-1,-1,"","","","","");
   if(journal_state==-1) { SendOrderCommandError(command_id,"UNKNOWN_COMMAND","command is not registered"); return false; }
   if(journal_state!=1) { SendOrderCommandError(command_id,"JOURNAL_UNAVAILABLE","unable to write command journal"); return false; }
   SendOrderCommandUpdate(command_id);
   return true;
  }

// Human-readable trade-retcode description for rejection evidence. Only the
// build's own TRADE_RETCODE_* identifiers are compared (never raw numbers), so
// the label always matches this terminal; unknown codes fall back to a generic
// label — the numeric retcode is always carried alongside.
string TradeRetcodeText(const uint retcode)
  {
   if(retcode==TRADE_RETCODE_DONE) return "TRADE_RETCODE_DONE";
   if(retcode==TRADE_RETCODE_DONE_PARTIAL) return "TRADE_RETCODE_DONE_PARTIAL";
   if(retcode==TRADE_RETCODE_CONNECTION) return "TRADE_RETCODE_CONNECTION";
   if(retcode==TRADE_RETCODE_REQUOTE) return "TRADE_RETCODE_REQUOTE";
   if(retcode==TRADE_RETCODE_REJECT) return "TRADE_RETCODE_REJECT";
   if(retcode==TRADE_RETCODE_INVALID) return "TRADE_RETCODE_INVALID";
   if(retcode==TRADE_RETCODE_INVALID_VOLUME) return "TRADE_RETCODE_INVALID_VOLUME";
   if(retcode==TRADE_RETCODE_INVALID_PRICE) return "TRADE_RETCODE_INVALID_PRICE";
   if(retcode==TRADE_RETCODE_INVALID_STOPS) return "TRADE_RETCODE_INVALID_STOPS";
   if(retcode==TRADE_RETCODE_INVALID_EXPIRATION) return "TRADE_RETCODE_INVALID_EXPIRATION";
   if(retcode==TRADE_RETCODE_INVALID_FILL) return "TRADE_RETCODE_INVALID_FILL";
   if(retcode==TRADE_RETCODE_INVALID_ORDER) return "TRADE_RETCODE_INVALID_ORDER";
   if(retcode==TRADE_RETCODE_NO_MONEY) return "TRADE_RETCODE_NO_MONEY";
   if(retcode==TRADE_RETCODE_MARKET_CLOSED) return "TRADE_RETCODE_MARKET_CLOSED";
   if(retcode==TRADE_RETCODE_TRADE_DISABLED) return "TRADE_RETCODE_TRADE_DISABLED";
   if(retcode==TRADE_RETCODE_PRICE_CHANGED) return "TRADE_RETCODE_PRICE_CHANGED";
   if(retcode==TRADE_RETCODE_PRICE_OFF) return "TRADE_RETCODE_PRICE_OFF";
   if(retcode==TRADE_RETCODE_ORDER_CHANGED) return "TRADE_RETCODE_ORDER_CHANGED";
   if(retcode==TRADE_RETCODE_TOO_MANY_REQUESTS) return "TRADE_RETCODE_TOO_MANY_REQUESTS";
   if(retcode==TRADE_RETCODE_NO_CHANGES) return "TRADE_RETCODE_NO_CHANGES";
   if(retcode==TRADE_RETCODE_LOCKED) return "TRADE_RETCODE_LOCKED";
   if(retcode==TRADE_RETCODE_FROZEN) return "TRADE_RETCODE_FROZEN";
   if(retcode==TRADE_RETCODE_POSITION_CLOSED) return "TRADE_RETCODE_POSITION_CLOSED";
   if(retcode==TRADE_RETCODE_ONLY_REAL) return "TRADE_RETCODE_ONLY_REAL";
   if(retcode==TRADE_RETCODE_LIMIT_ORDERS) return "TRADE_RETCODE_LIMIT_ORDERS";
   if(retcode==TRADE_RETCODE_LIMIT_VOLUME) return "TRADE_RETCODE_LIMIT_VOLUME";
   return "unknown retcode";
  }

// Rust-side message contract: no control characters (char::is_control).
string StripControlCharacters(const string text)
  {
   string clean="";
   const int length=StringLen(text);
   for(int i=0;i<length;i++)
     {
      const ushort code=StringGetCharacter(text,i);
      if(code>=0x20 && code!=0x7F && (code<0x80 || code>0x9F)) clean=clean+ShortToString(code);
     }
   return clean;
  }

// Full diagnosis for a failed OrderSend, journaled as the command update's
// message: "OrderSend failed: retcode=<n> last_error=<n> [<trade-description>]"
// plus the server comment. Control characters are stripped and the result is
// capped at 256 chars per the wire message contract.
string SendFailureDiagnosis(const bool ok,const MqlTradeResult &result,const int last_error)
  {
   const string clean_comment=StripControlCharacters(result.comment);
   string note=StringFormat("%s: retcode=%u last_error=%d [%s]",(ok ? "broker rejected the request" : "OrderSend failed"),result.retcode,last_error,TradeRetcodeText(result.retcode));
   if(clean_comment!="") note=note+" - "+clean_comment;
   if(StringLen(note)>256) note=StringSubstr(note,0,256);
   return note;
  }

// Preflight for order_submit_request: fresh quote, symbol grid, geometry and a
// fresh OrderCheck() over the exact request that will be sent. Read-only.
bool BuildSubmitRequest(const BridgeCommandRequest &req,MqlTradeRequest &request,string &failure,string &filling_note)
  {
   failure="preflight failed";
   filling_note="";
   if(StringLen(req.draft_id)>128 || StringLen(req.symbol)>64 || StringLen(req.volume)>32 || StringLen(req.entry)>32 || StringLen(req.stop_loss)>32 || StringLen(req.take_profit)>32 || StringLen(req.order_kind)>16 || StringLen(req.time_in_force)>8 || StringLen(req.limit_price)>32)
     { failure="preflight rejected an oversized field"; return false; }
   string error_code="";
   double volume=0.0;
   double check_price=0.0;
   double limit_price=0.0;
   int digits=0;
   // Symbol metadata, volume grid, quote, entry and stop geometry, and the
   // request itself come from the preflight shared with the read-only order
   // check; only the request and the failure reason matter here.
   if(!BuildOrderTradeRequest(req.symbol,req.side,req.order_kind,req.volume,req.entry,req.stop_loss,req.take_profit,req.time_in_force,req.limit_price,request,check_price,volume,limit_price,digits,error_code,failure,filling_note))
      return false;
   MqlTradeCheckResult checked={};
   ResetLastError();
   const bool passed=OrderCheck(request,checked);
   if(!passed)
     {
      failure=(checked.comment!="" ? checked.comment : "OrderCheck rejected the request");
      return false;
     }
   failure="";
   return true;
  }

void DispatchSubmit(const BridgeCommandRequest &req)
  {
   MqlTradeRequest request={};
   string failure="";
   string filling_note="";
   if(!BuildSubmitRequest(req,request,failure,filling_note))
     {
      SendOrderCommandError(req.command_id,"PREFLIGHT_FAILED",failure);
      return;
     }
   if(!BeginCommandDispatch(req.command_id)) return;
   StartCommandWatch(req.command_id,"submit",req.symbol,0,0,request.volume);
   MarkCommandInFlight(req.command_id);
   MqlTradeResult result={};
   ResetLastError();
   const bool ok=g_trade.OrderSend(request,result);
   const int last_error=GetLastError();
   if(result.order!=0) g_watch_order=result.order;
   const string status=TradeCallStatus(ok,result.retcode,result.order,result.deal);
   long stored_retcode=(long)result.retcode;
   if(stored_retcode==0) stored_retcode=-1;
   string note="dispatch finished";
   if(status=="unknown") note="broker outcome is unknown; the command is not retried";
   else if(status=="rejected") note=SendFailureDiagnosis(ok,result,last_error);
   else if(request.action==TRADE_ACTION_PENDING) note="pending order placed";
   else note="order submitted; awaiting fill confirmation";
   // A resolved filling fallback is observable evidence for the journaled update.
   if(filling_note!="") note=note+"; "+filling_note;
   RecordTradeCallResult(req.command_id,status,stored_retcode,last_error,result.order,result.deal,0,note);
   if(status!="server_accepted")
     {
      ReleaseCommandInFlight();
      if(status=="rejected") ClearWatch();
      return;
     }
   if(request.action==TRADE_ACTION_PENDING)
     {
      // Limit and stop submissions settle the queue at server_accepted.
      ReleaseCommandInFlight();
      ClearWatch();
     }
  }

// Journaled retcode for a CTrade wrapper call: the broker's own code, or -1
// when the call failed before any server result existed (retcode 0).
long TradeResultRetcode()
  {
   const long retcode=(long)g_trade.ResultRetcode();
   return (retcode==0 ? -1 : retcode);
  }

// Operator-facing sentence for a rejected CTrade call, e.g.
// "Modify SL/TP rejected: Invalid stops (10016)". The server comment is appended
// only when it adds information. Capped at 256 chars per the wire message contract.
string TradeResultMessage(const string action,const int last_error)
  {
   const long retcode=TradeResultRetcode();
   string message=StringFormat("%s failed (error %d)",action,last_error);
   if(retcode!=-1)
     {
      const string description=StripControlCharacters(g_trade.ResultRetcodeDescription());
      const string comment=StripControlCharacters(g_trade.ResultComment());
      message=StringFormat("%s rejected: %s (%I64d)",action,description,retcode);
      if(comment!="" && comment!=description) message=message+" - "+comment;
     }
   if(StringLen(message)>256) message=StringSubstr(message,0,256);
   return message;
  }

// Journals one CTrade wrapper call: the broker retcode, the terminal last error
// and the per-call evidence text, then reports the update to the app. `action`
// names the call in a rejection; `success_message` is what an accepted call
// reports.
void RecordCTradeCall(const string command_id,const string action,const bool ok,const int err,const ulong order_id,const ulong position_id,const string success_message)
  {
   RecordTradeCallResult(command_id,(ok?"server_accepted":"rejected"),TradeResultRetcode(),err,order_id,0,position_id,
                         (ok ? success_message : TradeResultMessage(action,err)));
  }

// A pending order targeted by modify or cancel: it must exist and still be a
// pending order, else `failure` is the rejection reason.
bool SelectPendingOrder(const ulong ticket,string &failure)
  {
   if(!OrderSelect(ticket))
     { failure="target order does not exist"; return false; }
   if(!IsPendingOrderType(OrderGetInteger(ORDER_TYPE)))
     { failure="target is not a pending order"; return false; }
   return true;
  }

void DispatchModify(const BridgeCommandRequest &req)
  {
   const long ticket=StringToInteger(req.target_id);
   const bool has_stop=(req.stop_loss!="");
   const bool has_take=(req.take_profit!="");
   const bool has_price=(req.price!="");
   if(req.target_kind=="position")
     {
      if(!PositionSelectByTicket((ulong)ticket))
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","target position does not exist"); return; }
      double sl=PositionGetDouble(POSITION_SL);
      double tp=PositionGetDouble(POSITION_TP);
      if(has_stop) sl=StringToDouble(req.stop_loss);
      if(has_take) tp=StringToDouble(req.take_profit);
      if(!BeginCommandDispatch(req.command_id)) return;
      ResetLastError();
      const bool ok=g_trade.PositionModify((ulong)ticket,sl,tp);
      const int modify_error=GetLastError();
      RecordCTradeCall(req.command_id,"Modify SL/TP",ok,modify_error,0,(ulong)ticket,"position modification accepted");
      return;
     }
   string select_failure="";
   if(!SelectPendingOrder((ulong)ticket,select_failure))
     { SendOrderCommandError(req.command_id,"INVALID_REQUEST",select_failure); return; }
   double pending_sl=OrderGetDouble(ORDER_SL);
   double pending_tp=OrderGetDouble(ORDER_TP);
   double pending_price=OrderGetDouble(ORDER_PRICE_OPEN);
   if(has_stop) pending_sl=StringToDouble(req.stop_loss);
   if(has_take) pending_tp=StringToDouble(req.take_profit);
   if(has_price) pending_price=StringToDouble(req.price);
   if(!BeginCommandDispatch(req.command_id)) return;
   ResetLastError();
   const bool ok=g_trade.OrderModify((ulong)ticket,pending_price,pending_sl,pending_tp,ORDER_TIME_GTC,0);
   const int modify_error=GetLastError();
   RecordCTradeCall(req.command_id,"Modify order",ok,modify_error,(ok?(ulong)ticket:(ulong)0),0,"pending order modification accepted");
  }

// The one place that defines and reports a malformed close volume.
bool ParseCloseVolumeOrReject(const BridgeCommandRequest &req,double &volume)
  {
   if(StringLen(req.volume)<=32 && ParsePositiveDecimal(req.volume,volume)) return true;
   SendOrderCommandError(req.command_id,"INVALID_REQUEST","close volume must be a positive decimal");
   return false;
  }

// Volumes are binary doubles, so equality and step alignment use a tolerance of
// one millionth of a lot step: far below any real step yet above decimal noise.
bool SameVolume(const double left,const double right,const double step)
  { return MathAbs(left-right)<=step*1e-6; }

bool IsWholeNumberOfSteps(const double volume,const double step)
  {
   const double steps=volume/step;
   return MathAbs(steps-MathRound(steps))<=1e-6;
  }

// Returns "" when the volume may be closed, else the rejection reason.
string PartialCloseVolumeFailure(const string symbol,const double position_volume,const double volume)
  {
   const double minimum=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MIN);
   const double step=SymbolInfoDouble(symbol,SYMBOL_VOLUME_STEP);
   if(minimum<=0.0 || step<=0.0) return "symbol volume rules are unavailable";
   if(volume>position_volume && !SameVolume(volume,position_volume,step)) return "close volume exceeds the position volume";
   if(volume<minimum && !SameVolume(volume,minimum,step)) return "close volume is below the symbol minimum";
   if(!IsWholeNumberOfSteps(volume,step)) return "close volume is not a multiple of the volume step";
   const double remainder=position_volume-volume;
   if(!SameVolume(remainder,0.0,step) && remainder<minimum && !SameVolume(remainder,minimum,step))
      return "remaining volume would be below the symbol minimum";
   return "";
  }

// A null volume or one equal to the whole position keeps the unchanged
// full-close path; close_volume is what the watch must see filled. The caller
// pre-sets the outputs to a full close; they change only for a partial volume.
bool ResolveCloseVolume(const BridgeCommandRequest &req,const string symbol,const double position_volume,double &close_volume,bool &is_partial)
  {
   if(req.volume=="") return true;
   double requested=0.0;
   if(!ParseCloseVolumeOrReject(req,requested)) return false;
   const string failure=PartialCloseVolumeFailure(symbol,position_volume,requested);
   if(failure!="")
     { SendOrderCommandError(req.command_id,"INVALID_REQUEST",failure); return false; }
   const double step=SymbolInfoDouble(symbol,SYMBOL_VOLUME_STEP);
   if(SameVolume(requested,position_volume,step)) return true;
   close_volume=requested;
   is_partial=true;
   return true;
  }

void DispatchClose(const BridgeCommandRequest &req)
  {
   const long ticket=StringToInteger(req.position_id);
   if(!PositionSelectByTicket((ulong)ticket))
     { SendOrderCommandError(req.command_id,"INVALID_REQUEST","target position does not exist"); return; }
   const double position_volume=PositionGetDouble(POSITION_VOLUME);
   const string position_symbol=PositionGetString(POSITION_SYMBOL);
   double close_volume=position_volume;
   bool is_partial=false;
   if(!ResolveCloseVolume(req,position_symbol,position_volume,close_volume,is_partial)) return;
   if(!BeginCommandDispatch(req.command_id)) return;
   // The watch completes when the filled volume reaches what was requested, so a
   // partial close (the position survives) is reported filled, not stuck partial.
   StartCommandWatch(req.command_id,"close",position_symbol,0,(ulong)ticket,close_volume);
   MarkCommandInFlight(req.command_id);
   ResetLastError();
   const bool ok=(is_partial ? g_trade.PositionClosePartial((ulong)ticket,close_volume) : g_trade.PositionClose((ulong)ticket));
   const int close_error=GetLastError();
   RecordCTradeCall(req.command_id,(is_partial ? "Partial close" : "Close position"),ok,close_error,0,(ulong)ticket,"close order submitted; awaiting fill confirmation");
   if(!ok)
     {
      ReleaseCommandInFlight();
      ClearWatch();
     }
  }

void DispatchCancel(const BridgeCommandRequest &req)
  {
   const long ticket=StringToInteger(req.order_id);
   string select_failure="";
   if(!SelectPendingOrder((ulong)ticket,select_failure))
     { SendOrderCommandError(req.command_id,"INVALID_REQUEST",select_failure); return; }
   if(!BeginCommandDispatch(req.command_id)) return;
   ResetLastError();
   const bool ok=g_trade.OrderDelete((ulong)ticket);
   const int cancel_error=GetLastError();
   RecordCTradeCall(req.command_id,"Cancel order",ok,cancel_error,(ok?(ulong)ticket:(ulong)0),0,"pending order cancelled");
  }

void ExecuteCommand(const BridgeCommandRequest &req)
  {
   // Session identity and trading permissions are re-checked at dispatch time.
   if(g_state!=BRIDGE_READY)
     { SendOrderCommandError(req.command_id,"INVALID_REQUEST","bridge session is not ready"); return; }
   if(!MatchesConnectedAccount(req.account_login,req.broker_server))
     { SendOrderCommandError(req.command_id,"INVALID_REQUEST","request account does not match the connected MT5 account"); return; }
   if(!TradingEnabled())
     { SendOrderCommandError(req.command_id,"BROKER_UNAVAILABLE","terminal, EA, or account does not permit trading"); return; }
   // Market-session gate re-checked at dispatch: a command accepted while the
   // session was open cannot execute after it closes. Rejection is terminal
   // for this command (no retry), like the other preflight rejections.
   if(req.kind=="order_submit_request" && !MarketSessionOpen(req.symbol))
     { SendOrderCommandError(req.command_id,"SESSION_CLOSED","market session is closed for this symbol"); return; }
   if(req.kind=="order_submit_request") DispatchSubmit(req);
   else if(req.kind=="order_modify_request") DispatchModify(req);
   else if(req.kind=="order_close_request") DispatchClose(req);
   else if(req.kind=="order_cancel_request") DispatchCancel(req);
   else SendOrderCommandError(req.command_id,"UNKNOWN_COMMAND","unsupported order command type");
  }

double TimingMilliseconds(const ulong microseconds)
  { return (double)microseconds/1000.0; }

void ResetTimingPeriod()
  {
   g_timing_period.turns=0;
   g_timing_period.turn_total_us=0;
   g_timing_period.turn_longest_us=0;
   g_timing_period.turn_gap_longest_us=0;
   g_timing_period.commands=0;
   g_timing_period.command_wait_total_us=0;
   g_timing_period.command_wait_longest_us=0;
  }

void PrintTimingPeriod()
  {
   const ulong turns=g_timing_period.turns;
   const ulong commands=g_timing_period.commands;
   const double turn_average_ms=(turns>0 ? TimingMilliseconds(g_timing_period.turn_total_us)/(double)turns : 0.0);
   const double command_wait_average_ms=(commands>0 ? TimingMilliseconds(g_timing_period.command_wait_total_us)/(double)commands : 0.0);
   PrintFormat("BetterChartsBridge timing: symbol_feeds=%d bar_feeds=%d turns=%I64u turn_avg_ms=%.3f turn_max_ms=%.3f turn_gap_max_ms=%.3f commands=%I64u wait_avg_ms=%.3f wait_max_ms=%.3f",
               ArraySize(g_symbol_feeds),ArraySize(g_bar_feeds),turns,turn_average_ms,TimingMilliseconds(g_timing_period.turn_longest_us),
               TimingMilliseconds(g_timing_period.turn_gap_longest_us),commands,command_wait_average_ms,TimingMilliseconds(g_timing_period.command_wait_longest_us));
  }

void RecordTimingTurn(const ulong started_us,const ulong elapsed_us)
  {
   const ulong ended_us=started_us+elapsed_us;
   if(g_timing_period.turns==0) g_timing_period_started_us=started_us;
   g_timing_period.turns++;
   g_timing_period.turn_total_us+=elapsed_us;
   if(elapsed_us>g_timing_period.turn_longest_us) g_timing_period.turn_longest_us=elapsed_us;
   if(g_timing_have_previous_turn)
     {
      const ulong gap_us=started_us-g_timing_previous_turn_started_us;
      if(gap_us>g_timing_period.turn_gap_longest_us) g_timing_period.turn_gap_longest_us=gap_us;
     }
   g_timing_previous_turn_started_us=started_us;
   g_timing_have_previous_turn=true;
   if(ended_us-g_timing_period_started_us>=(ulong)BRIDGE_TIMING_PERIOD_MS*1000)
     {
      PrintTimingPeriod();
      ResetTimingPeriod();
     }
  }

// Does nothing unless the timing log is on.
void NoteCommandWait()
  {
   if(!InpBridgeTimingLog) return;
   const ulong wait_us=GetMicrosecondCount()-g_timing_turn_started_us;
   g_timing_period.commands++;
   g_timing_period.command_wait_total_us+=wait_us;
   if(wait_us>g_timing_period.command_wait_longest_us) g_timing_period.command_wait_longest_us=wait_us;
  }

// Exactly one command is in flight: queued commands start only after the active
// one reaches a terminal-ish state (filled, rejected, unknown, or server_accepted
// for limit/stop submits and synchronous modify/cancel results).
void ProcessCommandQueue()
  {
   while(!g_inflight && g_queue_count>0)
     {
      BridgeCommandRequest req=g_queue[0];
      for(int i=1;i<g_queue_count;i++) g_queue[i-1]=g_queue[i];
      g_queue_count--;
      NoteCommandWait();
      ExecuteCommand(req);
     }
  }

// Shape-only checks that need no market state; position-dependent rules run at
// dispatch in ResolveCloseVolume. Fail-closed when the app did not negotiate it.
bool ValidatePartialCloseIntake(const BridgeCommandRequest &req)
  {
   if(req.volume=="") return true;
   if(!g_partial_close_enabled)
     { SendOrderCommandError(req.command_id,"INVALID_REQUEST","partial close not negotiated"); return false; }
   double volume=0.0;
   return ParseCloseVolumeOrReject(req,volume);
  }

bool ValidateCommandFields(const BridgeCommandRequest &req)
  {
   double probe=0.0;
   if(req.kind=="order_submit_request")
     {
      if(req.draft_id=="" || StringLen(req.draft_id)>128 || req.symbol=="" || StringLen(req.symbol)>64 ||
         (req.side!="buy" && req.side!="sell") ||
         (req.order_kind!="market" && req.order_kind!="limit" && req.order_kind!="stop" && req.order_kind!="stop_limit") ||
         StringLen(req.order_kind)>16 || StringLen(req.time_in_force)>8 || StringLen(req.limit_price)>32 ||
         req.volume=="" || req.entry=="" ||
         StringLen(req.volume)>32 || StringLen(req.entry)>32 || StringLen(req.stop_loss)>32 || StringLen(req.take_profit)>32 ||
         (req.order_kind=="stop_limit" && req.limit_price==""))
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","order submit payload is missing a required field"); return false; }
      if(!IsValidTimeInForce(req.time_in_force))
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","time_in_force must be gtc, day, ioc, or fok"); return false; }
      if(!ParsePositiveDecimal(req.volume,probe) || !ParsePositiveDecimal(req.entry,probe) ||
         (req.stop_loss!="" && !ParsePositiveDecimal(req.stop_loss,probe)) || (req.take_profit!="" && !ParsePositiveDecimal(req.take_profit,probe)) ||
         (req.limit_price!="" && !ParsePositiveDecimal(req.limit_price,probe)))
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","volume and prices must be positive decimals"); return false; }
      return true;
     }
   if(req.kind=="order_modify_request")
     {
      if((req.target_kind!="position" && req.target_kind!="pending_order") || req.target_id=="" || StringLen(req.target_id)>32 || StringToInteger(req.target_id)<=0)
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","target_kind and a positive target_id are required"); return false; }
      if(req.target_kind!="pending_order" && req.price!="")
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","price is only valid for pending_order targets"); return false; }
      if(req.stop_loss=="" && req.take_profit=="" && req.price=="")
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","modify request has no fields to change"); return false; }
      // SL/TP accept the "0" remove sentinel (see ParseLevelDecimal);
      // the re-price stays strictly positive.
      if((req.stop_loss!="" && !ParseLevelDecimal(req.stop_loss,probe)) ||
         (req.take_profit!="" && !ParseLevelDecimal(req.take_profit,probe)) ||
         (req.price!="" && !ParsePositiveDecimal(req.price,probe)))
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","modify values must be positive decimals or zero"); return false; }
      return true;
     }
   if(req.kind=="order_close_request")
     {
      if(req.position_id=="" || StringLen(req.position_id)>32 || StringToInteger(req.position_id)<=0)
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","position_id is required"); return false; }
      return ValidatePartialCloseIntake(req);
     }
   if(req.kind=="order_cancel_request")
     {
      if(req.order_id=="" || StringLen(req.order_id)>32 || StringToInteger(req.order_id)<=0)
        { SendOrderCommandError(req.command_id,"INVALID_REQUEST","order_id is required"); return false; }
      return true;
     }
   SendOrderCommandError(req.command_id,"UNKNOWN_COMMAND","unsupported order command type");
   return false;
  }

void HandleOrderCommand(const string kind,const string json)
  {
   const string command_id=JsonStringField(json,"command_id");
   if(command_id=="") { SendOrderCommandError("","INVALID_REQUEST","command_id is required"); return; }
   if(StringLen(command_id)>128) { SendOrderCommandError(command_id,"INVALID_REQUEST","command_id exceeds 128 bytes"); return; }
   if(g_state!=BRIDGE_READY) { SendOrderCommandError(command_id,"INVALID_REQUEST","bridge session is not ready"); return; }

   BridgeCommandRequest req={};
   req.kind=kind;
   req.command_id=command_id;
   req.draft_id=JsonStringField(json,"draft_id");
   req.account_login=JsonStringField(json,"account_login");
   req.broker_server=JsonStringField(json,"broker_server");
   req.symbol=JsonStringField(json,"symbol");
   req.side=JsonStringField(json,"side");
   req.order_kind=JsonStringField(json,"order_kind");
   req.volume=JsonStringField(json,"volume");
   req.entry=JsonStringField(json,"entry");
   req.stop_loss=JsonStringField(json,"stop_loss");
   req.take_profit=JsonStringField(json,"take_profit");
   req.time_in_force=JsonStringField(json,"time_in_force");
   req.limit_price=JsonStringField(json,"limit_price");
   req.target_kind=JsonStringField(json,"target_kind");
   req.target_id=JsonStringField(json,"target_id");
   req.price=JsonStringField(json,"price");
   req.position_id=JsonStringField(json,"position_id");
   req.order_id=JsonStringField(json,"order_id");

   if(req.account_login=="" || StringLen(req.account_login)>128 || req.broker_server=="" || StringLen(req.broker_server)>128)
     { SendOrderCommandError(command_id,"INVALID_REQUEST","account_login and broker_server are required"); return; }
   if(!MatchesConnectedAccount(req.account_login,req.broker_server))
     { SendOrderCommandError(command_id,"INVALID_REQUEST","request account does not match the connected MT5 account"); return; }
   if(!TradingEnabled())
     { SendOrderCommandError(command_id,"BROKER_UNAVAILABLE","terminal, EA, or account does not permit trading"); return; }
   if(!ValidateCommandFields(req)) return;

   // Appended only when present, so a payload without the extension fields
   // keeps the exact pre-extension hash (idempotency stays byte-stable).
   string canonical=req.kind+"|"+req.command_id+"|"+req.draft_id+"|"+req.account_login+"|"+req.broker_server+"|"+req.symbol+"|"+req.side+"|"+req.order_kind+"|"+req.volume+"|"+req.entry+"|"+req.stop_loss+"|"+req.take_profit+"|"+req.target_kind+"|"+req.target_id+"|"+req.price+"|"+req.position_id+"|"+req.order_id;
   if(req.time_in_force!="") canonical+="|"+req.time_in_force;
   if(req.limit_price!="") canonical+="|"+req.limit_price;
   req.payload_hash=CommandPayloadHash(canonical);
   const int existing=FindCommand(command_id);
   if(existing>=0)
     {
      if(g_commands[existing].payload_hash==req.payload_hash) SendOrderCommandUpdate(command_id);
      else SendOrderCommandError(command_id,"DUPLICATE_CONFLICT","command_id was already used with a different payload");
      return;
     }
   if(g_queue_count>=BRIDGE_COMMAND_QUEUE_MAX)
     { SendOrderCommandError(command_id,"INVALID_REQUEST","command queue already holds 32 pending commands"); return; }

   // Durable acceptance is written before anything can reach the broker.
   if(!ApplyCommandEvent(command_id,req.payload_hash,"accepted",1,-1,-1,"","","","","",(long)TimeGMT()*1000))
     { SendOrderCommandError(command_id,"JOURNAL_UNAVAILABLE","unable to register command"); return; }
   const int accepted_idx=FindCommand(command_id);
   if(accepted_idx<0 || !JournalAppendLine(CommandJournalLine(g_commands[accepted_idx])))
     {
      if(accepted_idx>=0) RemoveCommandAt(accepted_idx);
      SendOrderCommandError(command_id,"JOURNAL_UNAVAILABLE","unable to write command journal");
      return;
     }
   SendOrderCommandUpdate(command_id);
   g_queue[g_queue_count]=req;
   g_queue_count++;
  }

void HandleFrame(const string json)
  {
   const string type=ControlType(json);
   if(type=="hello_ack")
     {
      const string session_id=JsonStringField(json,"session_id");
      if(session_id=="")
        {
         DisconnectAndRetry("hello_ack has no session_id");
         return;
        }
      const long frame_bytes=JsonIntegerField(json,"max_frame_bytes",BRIDGE_MAX_FRAME);
      const long page_ticks=JsonIntegerField(json,"max_ticks_per_page",5000);
      if(frame_bytes<1024 || frame_bytes>(long)InpBridgeMaxFrameMiB*1048576 ||
         page_ticks<1 || page_ticks>(long)InpBridgeMaxTicksPerPage)
        {
         DisconnectAndRetry("invalid negotiated transfer limits");
         return;
        }
      g_max_frame_bytes=(uint)frame_bytes;
      g_max_ticks_per_page=(uint)page_ticks;
      g_partial_close_enabled=JsonBooleanIsTrue(json,"partial_close");
      g_tick_stream_enabled=JsonBooleanIsTrue(json,"tick_stream");
      g_watch_quotes_enabled=JsonBooleanIsTrue(json,"watch_quotes");
      g_session_id=session_id;
      g_state=BRIDGE_READY;
      g_backoff_index=0;
      if(!g_accepted)
        {
         g_accepted=true;
         const string mark=BRIDGE_ACCEPTED_PREFIX+IntegerToString(ChartID());
         GlobalVariableTemp(mark);
         GlobalVariableSet(mark,1.0);
         PrintFormat("BetterChartsBridge accepted by the app; marked chart %I64d",ChartID());
        }
      Print("BetterChartsBridge handshake acknowledged");
      RefreshAccountAndPortfolioSnapshots();
     }
   else if(type=="heartbeat_ack") g_last_rx_ms=GetTickCount64();
   else if(type=="history_request")
     {
      // The history reader serves the chart's window and every page, so a
      // history_request reaching the EA fails just that request, the
      // session never.
      SendCorrelatedHistoryError(JsonStringField(json,"id"),"history is served by the history reader");
     }
   else if(type=="tick_history_request")
     {
      // Tick pages are served by the history reader only; nothing of the
      // request is read here, so every page is refused the same way.
      SendCorrelatedHistoryError(JsonStringField(json,"id"),"history is served by the history reader");
     }
   else if(type=="chart_feed_request")
     {
      const string symbol=JsonStringField(json,"symbol");
      const string timeframe=JsonStringField(json,"timeframe");
      ActivateChartFeed(symbol,timeframe);
     }
   else if(type=="chart_feeds_request") FollowChartFeeds(json);
   else if(type=="watch_quotes_request") FollowWatchedSymbols(json);
   else if(type=="symbol_search_request")
     {
      const string request_id=JsonStringField(json,"id");
      const string query=JsonStringField(json,"query");
      const long limit=JsonIntegerField(json,"limit",0);
      SendSymbolSearchResult(request_id,query,limit);
     }
   else if(type=="symbol_info_request")
     {
      const string request_id=JsonStringField(json,"id");
      const string symbol=JsonStringField(json,"symbol");
      TakeSymbolInfoRequest(request_id,symbol);
     }
   else if(type=="risk_quote_request")
     {
      const string draft_id=JsonStringField(json,"draft_id");
      const string symbol=JsonStringField(json,"symbol");
      const string side=JsonStringField(json,"side");
      const string entry=JsonStringField(json,"entry");
      const string stop_loss=JsonStringField(json,"stop_loss");
      const string take_profit=JsonStringField(json,"take_profit");
      SendRiskQuote(draft_id,symbol,side,entry,stop_loss,take_profit);
     }
   else if(type=="order_check_request")
     {
      const string draft_id=JsonStringField(json,"draft_id");
      const string account_login=JsonStringField(json,"account_login");
      const string broker_server=JsonStringField(json,"broker_server");
      const string symbol=JsonStringField(json,"symbol");
      const string side=JsonStringField(json,"side");
      const string order_kind=JsonStringField(json,"order_kind");
      const string volume=JsonStringField(json,"volume");
      const string entry=JsonStringField(json,"entry");
      const string stop_loss=JsonStringField(json,"stop_loss");
      const string take_profit=JsonStringField(json,"take_profit");
      const string time_in_force=JsonStringField(json,"time_in_force");
      const string limit_price=JsonStringField(json,"limit_price");
      SendOrderCheck(draft_id,account_login,broker_server,symbol,side,order_kind,volume,entry,stop_loss,take_profit,time_in_force,limit_price);
     }
   else if(type=="reconcile_request")
     {
      const string request_id=JsonStringField(json,"request_id");
      const string account_login=JsonStringField(json,"account_login");
      const string broker_server=JsonStringField(json,"broker_server");
      const long history_from_ms=JsonIntegerField(json,"history_from_ms",-1);
      const long max_orders=JsonIntegerField(json,"max_history_orders",0);
      const long max_deals=JsonIntegerField(json,"max_history_deals",0);
      SendReconcileSnapshot(request_id,account_login,broker_server,history_from_ms,max_orders,max_deals);
     }
   else if(type=="order_submit_request" || type=="order_modify_request" || type=="order_close_request" || type=="order_cancel_request")
     HandleOrderCommand(type,json);
   else if(type=="error")
     {
      Print("BetterChartsBridge received protocol error");
      DisconnectAndRetry("peer protocol error");
     }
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
   g_rx_size=0;
   g_max_frame_bytes=BRIDGE_MAX_FRAME;
   g_max_ticks_per_page=5000;
   g_session_id="";
   g_partial_close_enabled=false;
   g_tick_stream_enabled=false;
   g_watch_quotes_enabled=false;
   ClearPendingSymbolSearch();
   ClearPendingSymbolInfo();
   ResetChartFeeds();
   ResetWatchedSymbols();
   g_last_account_poll_ms=0;
   g_last_portfolio_poll_ms=0;
   g_identity_login="";
   g_identity_server="";
   g_last_account_payload="";
   g_have_account_snapshot=false;
   g_last_portfolio_payload="";
   g_have_portfolio_snapshot=false;
   g_connected_ms=now;
   g_last_rx_ms=now;
   g_last_heartbeat_ms=now;
   g_warned_oversize=false;
   const bool hello_sent=SendHello();
   if(!hello_sent) { DisconnectAndRetry("hello send failed"); return; }
   g_state=BRIDGE_HELLO_SENT;
   Print("BetterChartsBridge connected; awaiting handshake");
  }

// Remembers a chart our experts opened, so a copy leaving it may close it.
void MarkOwnChart(const long chart)
  {
   GlobalVariableSet(BRIDGE_OWN_CHART_PREFIX+IntegerToString(chart),1.0);
   GlobalVariablesFlush();
  }

// Closes a chart our experts opened together with its mark, so no mark outlives its chart.
void CloseOwnChart(const long chart)
  {
   GlobalVariableDel(BRIDGE_OWN_CHART_PREFIX+IntegerToString(chart));
   ChartClose(chart);
  }

// Whether our experts opened this chart and the user added nothing to it since.
bool OwnChartIsEmpty()
  {
   if(!GlobalVariableCheck(BRIDGE_OWN_CHART_PREFIX+IntegerToString(ChartID()))) return false;
   if(ChartGetInteger(0,CHART_WINDOWS_TOTAL)!=1 || ChartIndicatorsTotal(0,0)!=0) return false;
   return ObjectsTotal(0)==0;
  }

// Stops this copy. MT5 would keep its chart in the profile as an empty one, so a chart
// our experts opened is closed with it; a chart the user opened or uses stays.
void LeaveChart()
  {
   ExpertRemove();
   if(!OwnChartIsEmpty()) return;
   CloseOwnChart(ChartID());
  }

// One bridge session per terminal, decided by the app: an accepted copy (only
// the version the app installs gets a hello_ack) marks its chart, so a copy the
// app did not accept and, of two accepted copies, the one on a lower chart id
// removes itself. The rule is asymmetric on purpose: an unaccepted copy is not
// evidence against anyone and the highest accepted chart never gives way, so two
// copies can never both leave, and while every copy is refused all of them stay
// (the app shows its update prompt).
bool GiveWayToAcceptedCopy()
  {
   const long own_chart=ChartID();
   long other=-1;
   for(long chart=ChartFirst();chart>=0;chart=ChartNext(chart))
     {
      if(chart==own_chart) continue;
      if(StringFind(ChartGetString(chart,CHART_EXPERT_NAME),BRIDGE_EXPERT_NAME_PREFIX)!=0) continue;
      if(!GlobalVariableCheck(BRIDGE_ACCEPTED_PREFIX+IntegerToString(chart))) continue;
      if(!g_accepted || chart>own_chart)
        {
         other=chart;
         break;
        }
     }
   if(other<0) return false;
   PrintFormat("BetterChartsBridge %s copy on chart %I64d gives way to the copy the app accepted on chart %I64d",(g_accepted ? "duplicate" : "unaccepted"),ChartID(),other);
   LeaveChart();
   return true;
  }

// MT5 never saves the chart a [StartUp] configuration opens, so an EA the
// terminal started there would be gone after the next restart. This saves the
// EA and its inputs as a template, applies that template to an ordinary chart
// of the same symbol and period, which MT5 does save, and then stops this copy.
// The app deletes the template together with its other startup files.
bool HandOffToSavedChart()
  {
   const string template_file=BRIDGE_HANDOFF_TEMPLATE+".tpl";
   // Chart 0 is this EA's own chart: the startup chart being left behind.
   // MT5 appends `.tpl` to the name it is asked to save, so the define is passed as is.
   if(!ChartSaveTemplate(0,BRIDGE_HANDOFF_TEMPLATE))
     {
      PrintFormat("BetterChartsBridge could not save template %s (error %d): the EA stays on the startup chart, which MT5 never saves, and will not survive a restart",template_file,GetLastError());
      return false;
     }
   const long chart=ChartOpen(_Symbol,_Period);
   if(chart==0)
     {
      PrintFormat("BetterChartsBridge could not open a %s %s chart (error %d): the EA stays on the startup chart, which MT5 never saves, and will not survive a restart",_Symbol,EnumToString(_Period),GetLastError());
      return false;
     }
   MarkOwnChart(chart);
   if(!ChartApplyTemplate(chart,template_file))
     {
      PrintFormat("BetterChartsBridge could not apply template %s to chart %I64d (error %d): the EA stays on the startup chart, which MT5 never saves, and will not survive a restart",template_file,chart,GetLastError());
      CloseOwnChart(chart);
      return false;
     }
   PrintFormat("BetterChartsBridge moved to chart %I64d, which MT5 keeps across restarts",chart);
   // The terminal opened the startup chart for this EA, so this copy may close it.
   MarkOwnChart(ChartID());
   LeaveChart();
   return true;
  }

// MT5 runs one EA per chart and a [StartUp] configuration starts only this
// program, so the bridge opens the history reader itself: it saves its own chart
// as a template, points that template's program at the reader, opens a chart and
// applies the template there. The reader has the bridge's five inputs, so the
// template configures it. MT5 saves that chart in the profile, so both programs
// come back after a restart. The template carries InpBridgeToken, so it is
// deleted as soon as the reader shows, on a failure, and on deinit/init.
long FindHistoryReaderChart()
  {
   for(long chart=ChartFirst();chart>=0;chart=ChartNext(chart))
     {
      if(ChartGetString(chart,CHART_EXPERT_NAME)==BRIDGE_HISTORY_READER_NAME) return chart;
     }
   return -1;
  }

void DeleteHistoryReaderTemplate()
  {
   const string template_file=BRIDGE_READER_TEMPLATE+".tpl";
   if(FileIsExist(template_file)) FileDelete(template_file);
  }

// Reads a whole template into `text` and reports the encoding MT5 saved it in,
// so the rewrite keeps it: UTF-16LE with a byte-order mark, or UTF-8 with or
// without one.
bool ReadTemplateText(const string file_name,string &text,bool &utf16,bool &utf8_bom)
  {
   text="";
   utf16=false;
   utf8_bom=false;
   const int handle=FileOpen(file_name,FILE_READ|FILE_BIN);
   if(handle==INVALID_HANDLE) return false;
   const ulong size=FileSize(handle);
   const bool size_usable=(size>0 && size<=(ulong)BRIDGE_READER_TEMPLATE_MAX_BYTES);
   uchar bytes[];
   uint read=0;
   if(size_usable) read=FileReadArray(handle,bytes,0,(int)size);
   FileClose(handle);
   if(!size_usable || read!=(uint)size) return false;
   const uchar utf16_mark_0=0xFF, utf16_mark_1=0xFE;
   const uchar bom_0=0xEF, bom_1=0xBB, bom_2=0xBF;
   const int count=ArraySize(bytes);
   utf16=(count>=2 && bytes[0]==utf16_mark_0 && bytes[1]==utf16_mark_1);
   if(utf16)
     {
      const int units_count=(count-2)/2;
      ushort units[];
      ArrayResize(units,units_count);
      for(int i=0;i<units_count;i++) units[i]=(ushort)(bytes[2+i*2]|((ushort)bytes[3+i*2]<<8));
      text=ShortArrayToString(units,0,units_count);
      return true;
     }
   utf8_bom=(count>=3 && bytes[0]==bom_0 && bytes[1]==bom_1 && bytes[2]==bom_2);
   const int start=(utf8_bom ? 3 : 0);
   text=CharArrayToString(bytes,start,count-start,CP_UTF8);
   return true;
  }

// Encodes `text` the way the template was saved, marks included, so MT5 reads
// the rewritten file exactly as the one it wrote.
bool EncodeTemplateText(const string text,const bool utf16,const bool utf8_bom,uchar &bytes[])
  {
   const uchar utf16_mark_0=0xFF, utf16_mark_1=0xFE;
   const uchar bom_0=0xEF, bom_1=0xBB, bom_2=0xBF;
   const int length=StringLen(text);
   if(utf16)
     {
      // Exactly StringLen characters: a terminator would corrupt the template.
      ArrayResize(bytes,2+length*2);
      bytes[0]=utf16_mark_0;
      bytes[1]=utf16_mark_1;
      for(int i=0;i<length;i++)
        {
         const ushort character=StringGetCharacter(text,i);
         bytes[2+i*2]=(uchar)(character&0xFF);
         bytes[3+i*2]=(uchar)(character>>8);
        }
      return true;
     }
   uchar utf8[];
   // StringToCharArray appends a terminator that is not part of the text.
   const int count=StringToCharArray(text,utf8,0,WHOLE_ARRAY,CP_UTF8);
   if(count<1) return false;
   const int utf8_bytes=(utf8[count-1]==0 ? count-1 : count);
   const int mark_bytes=(utf8_bom ? 3 : 0);
   ArrayResize(bytes,mark_bytes+utf8_bytes);
   if(utf8_bom)
     {
      bytes[0]=bom_0;
      bytes[1]=bom_1;
      bytes[2]=bom_2;
     }
   if(utf8_bytes>0) ArrayCopy(bytes,utf8,mark_bytes,0,utf8_bytes);
   return true;
  }

bool WriteTemplateText(const string file_name,const string text,const bool utf16,const bool utf8_bom)
  {
   uchar bytes[];
   if(!EncodeTemplateText(text,utf16,utf8_bom,bytes)) return false;
   const int handle=FileOpen(file_name,FILE_WRITE|FILE_BIN);
   if(handle==INVALID_HANDLE) return false;
   const uint written=FileWriteArray(handle,bytes,0,ArraySize(bytes));
   FileClose(handle);
   return written==(uint)ArraySize(bytes);
  }

// Points a bridge template at the history reader: inside the <expert> block the
// program name and the program path are the only references, and anything
// unexpected there fails closed instead of starting an unknown program.
bool PointTemplateAtHistoryReader(string &text)
  {
   const int expert_start=StringFind(text,"<expert>");
   if(expert_start<0) return false;
   const int block_start=expert_start+StringLen("<expert>");
   const int block_end=StringFind(text,"</expert>",block_start);
   if(block_end<0) return false;
   string block=StringSubstr(text,block_start,block_end-block_start);
   const string name_marker="\nname=";
   const int name_start=StringFind(block,name_marker);
   if(name_start<0) return false;
   // A second name line means this block is not the single EA the bridge saved.
   if(StringFind(block,name_marker,name_start+StringLen(name_marker))>=0) return false;
   const int value_start=name_start+StringLen(name_marker);
   const int value_line_end=StringFind(block,"\n",value_start);
   const int value_end=(value_line_end<0 ? StringLen(block) : value_line_end);
   string value=StringSubstr(block,value_start,value_end-value_start);
   const int value_length=StringLen(value);
   const bool carriage_return=(value_length>0 && StringGetCharacter(value,value_length-1)=='\r');
   if(carriage_return) value=StringSubstr(value,0,value_length-1);
   if(value!=MQLInfoString(MQL_PROGRAM_NAME)) return false;
   block=StringSubstr(block,0,name_start)+name_marker+BRIDGE_HISTORY_READER_NAME+
         (carriage_return ? "\r" : "")+StringSubstr(block,value_end);
   const string program_path="\\"+MQLInfoString(MQL_PROGRAM_NAME)+".ex5";
   if(StringReplace(block,program_path,"\\"+BRIDGE_HISTORY_READER_NAME+".ex5")!=1) return false;
   text=StringSubstr(text,0,block_start)+block+StringSubstr(text,block_end);
   return true;
  }

// Opens a chart from the bridge's own template with its program pointed at the
// history reader. ChartApplyTemplate applies the template asynchronously, so the
// file stays until the reader shows on that chart.
bool OpenHistoryReaderChart()
  {
   // MT5 keeps the template in MQL5\Files, which FileOpen reaches by name alone
   // while the chart functions reach it through this path.
   const string template_path="\\Files\\"+BRIDGE_READER_TEMPLATE;
   const string template_file=BRIDGE_READER_TEMPLATE+".tpl";
   string text="";
   bool utf16=false;
   bool utf8_bom=false;
   long chart=0;
   string failed_step="";
   int failed_error=0;
   if(!ChartSaveTemplate(0,template_path))
     {
      failed_step="save template";
      failed_error=GetLastError();
     }
   else if(!ReadTemplateText(template_file,text,utf16,utf8_bom))
     {
      failed_step="read template";
      failed_error=GetLastError();
     }
   else if(!PointTemplateAtHistoryReader(text))
     {
      failed_step="point template at the history reader";
      failed_error=GetLastError();
     }
   else if(!WriteTemplateText(template_file,text,utf16,utf8_bom))
     {
      failed_step="write template";
      failed_error=GetLastError();
     }
   else
     {
      chart=ChartOpen(_Symbol,BRIDGE_READER_CHART_PERIOD);
      if(chart==0)
        {
         failed_step="open chart";
         failed_error=GetLastError();
        }
      else
        {
         MarkOwnChart(chart);
         if(!ChartApplyTemplate(chart,template_path+".tpl"))
           {
            failed_step="apply template";
            failed_error=GetLastError();
           }
        }
     }
   if(failed_step!="")
     {
      PrintFormat("BetterChartsBridge could not open the history reader: %s (error %d)",failed_step,failed_error);
      if(chart!=0) CloseOwnChart(chart);
      DeleteHistoryReaderTemplate();
      return false;
     }
   g_reader_chart=chart;
   g_reader_opened_ms=GetTickCount64();
   PrintFormat("BetterChartsBridge opened BetterChartsHistoryReader on chart %I64d",chart);
   return true;
  }

// A chart this copy opened that does not run the reader yet can never get it
// once the template is deleted on deinit, and MT5 would keep it in the profile
// as an empty chart, so it is closed with this copy.
void CloseUnstartedHistoryReaderChart()
  {
   if(g_reader_chart==0) return;
   const bool chart_exists=(ChartSymbol(g_reader_chart)!="");
   if(!chart_exists || ChartGetString(g_reader_chart,CHART_EXPERT_NAME)!=BRIDGE_HISTORY_READER_NAME) CloseOwnChart(g_reader_chart);
   g_reader_chart=0;
  }

// Exactly one reader runs, and only an accepted copy of the bridge opens charts.
// A chart the bridge opened either shows the reader within the attach window or
// is closed again; a failed open waits before the next attempt.
void KeepHistoryReaderOpen()
  {
   if(!g_accepted) return;
   const ulong now=GetTickCount64();
   if(FindHistoryReaderChart()>=0)
     {
      // The reader is up, so the token-bearing template has done its work.
      DeleteHistoryReaderTemplate();
      g_reader_chart=0;
      return;
     }
   if(g_reader_chart!=0)
     {
      const bool chart_exists=(ChartSymbol(g_reader_chart)!="");
      if(chart_exists && now-g_reader_opened_ms<BRIDGE_READER_ATTACH_TIMEOUT_MS) return;
      PrintFormat("BetterChartsBridge: BetterChartsHistoryReader did not start on chart %I64d within %d ms",g_reader_chart,BRIDGE_READER_ATTACH_TIMEOUT_MS);
      CloseOwnChart(g_reader_chart);
      DeleteHistoryReaderTemplate();
      g_reader_chart=0;
      g_reader_retry_after_ms=now+BRIDGE_READER_RETRY_MS;
      return;
     }
   if(now<g_reader_retry_after_ms) return;
   if(!OpenHistoryReaderChart()) g_reader_retry_after_ms=now+BRIDGE_READER_RETRY_MS;
  }

void RunTimerTurn()
  {
   if(g_handoff_pending)
     {
      g_handoff_pending=false;
      if(HandOffToSavedChart()) return;
     }
   ForgetReadyTicksOnLinkChange();
   const ulong duplicate_now=GetTickCount64();
   if(duplicate_now-g_last_duplicate_check_ms>=BRIDGE_DUPLICATE_CHECK_MS)
     {
      g_last_duplicate_check_ms=duplicate_now;
      if(GiveWayToAcceptedCopy()) return;
      KeepHistoryReaderOpen();
     }
   if(g_state==BRIDGE_DISCONNECTED) { TryConnect(); return; }
   if(!SocketIsConnected(g_socket)) { DisconnectAndRetry("socket is no longer connected"); return; }
   ReadAvailable();
   if(g_state==BRIDGE_DISCONNECTED) return;
   // Checked before any emission this turn (heartbeat stamps the live
   // broker_server), not only inside the snapshot polls.
   if(g_state==BRIDGE_READY && DisconnectIfAccountIdentityChanged()) return;
   if(g_state==BRIDGE_READY && ReportTradingPermissionChange()) return;
   const ulong now=GetTickCount64();
   // Order commands are served before market data: a feed poll can spend a whole
   // tick copy or frame send, and a queued order command must not wait behind the
   // feeds of every followed chart.
   if(g_state==BRIDGE_READY)
     {
      CheckCommandAckTimeout(now);
      ProcessCommandQueue();
     }
   PollMarketData();
   if(g_state==BRIDGE_HELLO_SENT && now-g_connected_ms>BRIDGE_HANDSHAKE_TIMEOUT_MS) { DisconnectAndRetry("handshake timeout"); return; }
   if(now-g_last_rx_ms>BRIDGE_IDLE_TIMEOUT_MS) { DisconnectAndRetry("heartbeat timeout"); return; }
   if(g_state==BRIDGE_READY && now-g_last_heartbeat_ms>=BRIDGE_HEARTBEAT_MS)
     {
      g_message_id++;
      g_heartbeat_sequence++;
      const bool terminal_connected=(TerminalInfoInteger(TERMINAL_CONNECTED)!=0);
      const string account_login=IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN));
      const bool account_connected=(terminal_connected && account_login!="0" && account_login!="");
      const string broker_server=JsonEscape(AccountInfoString(ACCOUNT_SERVER));
      string heartbeat=StringFormat("{\"v\":1,\"type\":\"heartbeat\",\"id\":\"ea-%I64u\",\"session_id\":\"%s\",\"sent_at_ms\":%I64u,\"payload\":{\"sequence\":%I64u,\"terminal_connected\":%s,\"account_connected\":%s,\"broker_server\":\"%s\",\"market_session\":%s,\"market_sessions\":%s,\"broker_utc_offset_minutes\":%s}}",g_message_id,JsonEscape(g_session_id),(ulong)TimeGMT()*1000,g_heartbeat_sequence,(terminal_connected?"true":"false"),(account_connected?"true":"false"),broker_server,MarketSessionJson(g_active_symbol),MarketSessionsJson(),BrokerUtcOffsetJson());
      if(!SendFrame(heartbeat)) { DisconnectAndRetry("heartbeat send failed"); return; }
      g_last_heartbeat_ms=now;
     }
   if(g_state==BRIDGE_READY)
     {
      // Account and portfolio use their own clocks and run after a due
      // heartbeat, so snapshot work can neither gate nor delay liveness.
      // Stable-payload deduplication avoids frames when state is unchanged.
      if(now-g_last_account_poll_ms>=BRIDGE_ACCOUNT_POLL_MS)
        {
         if(!PollAccountSnapshot()) return;
         g_last_account_poll_ms=now;
        }
      if(now-g_last_portfolio_poll_ms>=BRIDGE_PORTFOLIO_POLL_MS)
        {
         if(!PollPortfolioSnapshot()) return;
         g_last_portfolio_poll_ms=now;
        }
     }
   PollPendingSymbolSearch();
   PollPendingSymbolInfo();
   PollWatchedSymbols();
  }

void OnTimer()
  {
   if(!InpBridgeTimingLog)
     {
      RunTimerTurn();
      return;
     }
   const ulong turn_started_us=GetMicrosecondCount();
   g_timing_turn_started_us=turn_started_us;
   RunTimerTurn();
   RecordTimingTurn(turn_started_us,GetMicrosecondCount()-turn_started_us);
  }

int OnInit()
  {
   if(InpBridgeMaxFrameMiB<1 || InpBridgeMaxFrameMiB>2047 ||
      InpBridgeMaxTicksPerPage<1 || InpBridgeMaxTicksPerPage>262144)
      return INIT_PARAMETERS_INCORRECT;
   // The move waits for the first timer turn, when the EA is fully on its chart.
   g_handoff_pending=(MQLInfoInteger(MQL_STARTED_FROM_CONFIG)!=0);
   PrintFormat("BetterChartsBridge control client: host=%s port=%u trading_enabled=%s",InpBridgeHost,InpBridgePort,(TradingEnabled() ? "yes" : "no"));
   g_next_connect_ms=0;
   g_symbol_search.active=false;
   g_symbol_search.body="";
   LoadCommandJournal();
   g_ready_ticks_link_up=(TerminalInfoInteger(TERMINAL_CONNECTED)!=0);
   ForgetReadyTicks();
   // A crash may have left the template, which carries the token, behind.
   DeleteHistoryReaderTemplate();
   // MT5 drops a variable unused for four weeks, so refresh the mark of a chart our experts opened.
   if(GlobalVariableCheck(BRIDGE_OWN_CHART_PREFIX+IntegerToString(ChartID()))) MarkOwnChart(ChartID());
   EventSetMillisecondTimer(BRIDGE_TIMER_MS);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   CloseConnection();
   CloseUnstartedHistoryReaderChart();
   DeleteHistoryReaderTemplate();
   if(g_accepted)
     {
      GlobalVariableDel(BRIDGE_ACCEPTED_PREFIX+IntegerToString(ChartID()));
      // Only the accepted copy is the bridge, so only it drops the ready-tick marks.
      ForgetReadyTicks();
     }
   // The chart is the user's from the moment the EA leaves it, so its mark goes.
   if(reason==REASON_REMOVE || reason==REASON_CHARTCLOSE) GlobalVariableDel(BRIDGE_OWN_CHART_PREFIX+IntegerToString(ChartID()));
   ArrayFree(g_commands);
   PrintFormat("BetterChartsBridge stopped (reason=%d)",reason);
  }

void OnTick()
  {
   // The timer remains the fallback for symbols other than the EA chart and
   // for quiet markets. For the chart symbol, publish the newest quote/bar as
   // soon as MT5 raises NewTick instead of waiting for the next timer slot; a
   // chart symbol that is not followed has nothing to publish.
   if(g_state!=BRIDGE_READY) return;
   const int index=FindSymbolFeed(_Symbol);
   if(index>=0) PollSymbolFeed(index);
  }

void OnTradeTransaction(const MqlTradeTransaction &trans,const MqlTradeRequest &request,const MqlTradeResult &result)
  {
   // Broker changes bypass the periodic snapshot cadence. Heartbeat is only a
   // liveness signal and never gates portfolio/account visibility in the UI.
   g_trade_sequence++;
   HandleCommandTransaction(trans);
   if(g_state==BRIDGE_READY) RefreshAccountAndPortfolioSnapshots();
  }

