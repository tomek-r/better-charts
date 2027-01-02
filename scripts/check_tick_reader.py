"""Source guards for the MT5 bridge EA and the history reader EA.

These checks guard tick loading and trading permissions; they complement MetaEditor
compilation and the native demo probe, and do not start MT5 or place orders.
"""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
EA = (ROOT / "mql5/bridge/Experts/BetterChartsBridge.mq5").read_text(encoding="utf-8")
HISTORY_READER = (ROOT / "mql5/bridge/Experts/BetterChartsHistoryReader.mq5").read_text(encoding="utf-8")


class BridgeEaSourceGuards(unittest.TestCase):
    def test_ea_forgets_ready_ticks_once_per_broker_link_change(self):
        timer_turn = EA.split("void RunTimerTurn()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("ForgetReadyTicksOnLinkChange();", timer_turn)
        self.assertNotIn("ForgetReadyTicks();", timer_turn)
        self.assertLess(
            timer_turn.index("ForgetReadyTicksOnLinkChange();"),
            timer_turn.index("if(g_state==BRIDGE_DISCONNECTED) { TryConnect(); return; }"))
        # Both edges clear, because the history reader can mark a symbol while the link is down.
        forget = EA.split("void ForgetReadyTicksOnLinkChange()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("if(link_up==g_ready_ticks_link_up) return;", forget)
        self.assertLess(
            forget.index("if(link_up==g_ready_ticks_link_up) return;"),
            forget.index("ForgetReadyTicks();"))
        on_init = EA.split("int OnInit()\n", 1)[1].split("void OnDeinit(", 1)[0]
        self.assertIn("ForgetReadyTicks();", on_init)
        self.assertIn(
            "g_ready_ticks_link_up=(TerminalInfoInteger(TERMINAL_CONNECTED)!=0);",
            on_init,
        )

    def test_trading_permission_is_shared_by_handshake_log_and_dispatch(self):
        helper = EA.split("bool TradingEnabled()", 1)[1].split("bool SendHello()", 1)[0]
        for flag in ("TERMINAL_CONNECTED", "TERMINAL_TRADE_ALLOWED", "MQL_TRADE_ALLOWED",
                     "ACCOUNT_LOGIN", "ACCOUNT_TRADE_ALLOWED", "ACCOUNT_TRADE_EXPERT"):
            self.assertIn(flag, helper)
        # The hello advertises the remembered value read from the same helper, so
        # the timer pass can compare against exactly what the app was told. It
        # also remembers a broker link the terminal had already lost, which is
        # the one case a permission change still reconnects for.
        hello = EA.split("bool SendHello()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("g_reported_trading_enabled=TradingEnabled();", hello)
        self.assertIn('g_reported_trading_enabled ? "true" : "false"', hello)
        self.assertIn("g_broker_link_dropped=(TerminalInfoInteger(TERMINAL_CONNECTED)==0);", hello)
        # A mid-session change is reported over the open connection, so the
        # chart keeps its bars; only a lost broker link reconnects.
        report = EA.split("bool ReportTradingPermissionChange()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("if(trading_enabled==g_reported_trading_enabled) return false;", report)
        self.assertIn("if(g_broker_link_dropped)", report)
        self.assertLess(
            report.index("if(g_broker_link_dropped)"),
            report.index('DisconnectAndRetry("trading permission changed")'),
        )
        self.assertLess(
            report.index('DisconnectAndRetry("trading permission changed")'),
            report.index("SendTradingPermission("),
        )
        self.assertIn("g_reported_trading_enabled=trading_enabled;", report)
        # The frame names the account the permission belongs to, so the host can
        # match it to the session it holds.
        send = EA.split("bool SendTradingPermission(const bool trading_enabled)\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn('SessionEnvelope("trading_permission","ea-trading-permission-",payload)', send)
        self.assertIn(r'\"trading_enabled\":', send)
        self.assertIn("account_login", send)
        self.assertIn("broker_server", send)
        # Only a live session has an open connection to report over.
        timer_turn = EA.split("void RunTimerTurn()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("if(g_state==BRIDGE_READY && ReportTradingPermissionChange()) return;", timer_turn)
        self.assertEqual(timer_turn.count("ReportTradingPermissionChange("), 1)
        self.assertNotIn("g_hello_trading_enabled", EA)
        self.assertNotIn("DisconnectIfTradingPermissionChanged", EA)
        self.assertIn('TradingEnabled() ? "yes" : "no"', EA)
        self.assertEqual(EA.count("if(!TradingEnabled())"), 2)
        self.assertNotIn("trading_enabled=yes", EA)
        self.assertNotIn(r'\"trading_enabled\":true', EA)

    def test_rebranding_preserves_execution_journal_path(self):
        self.assertIn('#define BRIDGE_COMMAND_JOURNAL        "TradeCanvasBridge.commands.log"', EA)

    def test_ea_never_sleeps_and_loads_no_indicator(self):
        # The history reader EA holds every history read, so the bridge waits on
        # nothing and loads no indicator of its own.
        self.assertNotIn("Sleep(", EA)
        self.assertNotIn("iCustom(", EA)
        for name in ("RunReaderProbe", "tick_reader_version", "BRIDGE_READER_MAGIC",
                     "BRIDGE_BAR_READER_MAGIC"):
            self.assertNotIn(name, EA)

    def test_ea_calls_the_blocking_tick_api_only_from_the_guarded_live_stream(self):
        # CopyTicks can hold the EA's timer for up to 45 s while MT5 synchronizes a
        # symbol's ticks, so the live stream is its one call site and it reads only
        # while the terminal is connected and the symbol is synchronized; every
        # other read is the history reader's.
        calls = list(re.finditer(r"\bCopyTicks(?:Range)?\s*\(", EA))
        self.assertEqual(len(calls), 1)
        stream_start = EA.index("bool PollTickStream(")
        self.assertLess(stream_start, calls[0].start())
        guarded = EA[stream_start:calls[0].start()]
        self.assertIn("TERMINAL_CONNECTED", guarded)
        self.assertIn("SymbolIsSynchronized(", guarded)
        # Both checks pass while MT5 still loads the ticks after a restart, so the
        # stream also waits until the history reader has read the symbol's ticks.
        self.assertIn("!GlobalVariableCheck(BRIDGE_TICKS_READY_PREFIX+symbol)", guarded)
        # The retry bookkeeping of the removed history page builder is gone with it.
        self.assertNotIn("StartTickReaderAttempt", EA)
        self.assertNotIn("g_tick_attempt_ms", EA)

    def test_tick_stream_resumes_from_the_newest_sent_millisecond(self):
        # An uncut frame resumes at the newest millisecond it sent, so a tick
        # MT5 delivers late in that millisecond is still streamed; a cut frame
        # resumes at to_ms, a millisecond the frame did not send.
        stream = EA.split("bool PollTickStream(", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("long next_from_ms=0;", stream)
        self.assertIn("g_symbol_feeds[index].tick_stream_from_ms=next_from_ms;", stream)
        self.assertNotIn("g_symbol_feeds[index].tick_stream_from_ms=to_ms;", stream)
        decision = stream.split(
            "if(fit==copied && copied<(int)g_max_ticks_per_page)", 1
        )[1].split("if(kept==0)", 1)[0]
        uncut, cut = decision.split("else", 1)
        self.assertIn("to_ms=widest_to_ms;", uncut)
        self.assertIn("next_from_ms=ticks[copied-1].time_msc;", uncut)
        self.assertIn("next_from_ms=to_ms;", cut)

    def test_ea_never_calls_blocking_history_bar_api(self):
        self.assertIsNone(re.search(r"\biBarShift\s*\(", EA))
        live_tick_check = "CopyRates(symbol,timeframe,0,1,current)"
        copy_rates_calls = re.findall(r"\bCopyRates\s*\([^)]*\)", EA)
        self.assertEqual(copy_rates_calls, [live_tick_check])
        # CopyRates waits while MT5 builds the series, so PollCurrentBar leaves
        # before it whenever the series is not synchronized.
        bar_poll = EA.split("void PollCurrentBar(const int index)", 1)[1].split(live_tick_check, 1)[0]
        self.assertIn("if(SeriesInfoInteger(symbol,timeframe,SERIES_SYNCHRONIZED)==0) return;", bar_poll)

    def test_symbol_search_is_sliced_across_timer_turns(self):
        timer_turn = EA.split("void RunTimerTurn()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("PollPendingSymbolSearch();", timer_turn)

        close_body = EA.split("void CloseConnection()", 1)[1]
        on_close = close_body.split("void DisconnectAndRetry(", 1)[0]
        self.assertIn("ClearPendingSymbolSearch();", on_close)

        poll_body = EA.split("void PollPendingSymbolSearch()", 1)[1]
        poll_search = poll_body.split("bool SendSymbolSearchResult(", 1)[0]
        self.assertIn("BRIDGE_TICK_WORK_SLICE_MS", poll_search)

    def test_ea_follows_the_chart_feed_the_host_names(self):
        # The host names the chart feed it wants; the EA serves it from the one
        # feed list and activates it only once EnsureSymbol selected the symbol.
        self.assertIn('"chart_feed_request",', EA)
        self.assertIn('else if(type=="chart_feed_request")', EA)
        feed = EA.split("void ActivateChartFeed(", 1)[1].split("\n  }\n", 1)[0]
        self.assertLess(feed.index("if(!EnsureSymbol(symbol))"), feed.index("AppendSymbolFeed(symbol);"))
        self.assertLess(feed.index("if(!EnsureSymbol(symbol))"), feed.index("g_active_symbol=symbol;"))

    def test_ea_follows_the_chart_feed_list_the_host_names(self):
        # A chart_feeds_request replaces every followed feed, and a message it
        # cannot follow whole is refused before anything is touched.
        self.assertIn('"chart_feeds_request",', EA)
        dispatch = EA.split('else if(type=="chart_feeds_request")', 1)
        self.assertEqual(len(dispatch), 2)
        self.assertTrue(dispatch[1].lstrip().startswith("FollowChartFeeds(json);"))
        follow = EA.split("void FollowChartFeeds(const string json)", 1)[1].split("\n  }\n", 1)[0]
        refused = follow.index('SendProtocolError("INVALID_MESSAGE"')
        self.assertLess(refused, follow.index("SyncSymbolFeeds("))
        self.assertLess(refused, follow.index("g_active_symbol="))
        self.assertLess(follow.index("EnsureSymbol("), follow.index("SyncSymbolFeeds("))
        # The app refuses orders until a heartbeat names the active symbol, so the
        # next turn names it only when the active symbol changed.
        self.assertIn("if(g_active_symbol!=previous_active) g_last_heartbeat_ms=0;", follow)
        self.assertEqual(follow.count("g_last_heartbeat_ms"), 1)

    def test_collect_chart_feeds_stops_at_the_feed_limit(self):
        self.assertRegex(EA, r"#define\s+BRIDGE_MAX_CHART_FEEDS\s+8\b")
        collect = EA.split("bool CollectChartFeeds(", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("if(count>=BRIDGE_MAX_CHART_FEEDS) return false;", collect)

    def test_on_timer_queues_orders_before_market_data(self):
        # The queued orders and the ack timeout of the turn come before the time
        # it spends on market data, each handled once per turn.
        timer_turn = EA.split("void RunTimerTurn()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertEqual(timer_turn.count("ProcessCommandQueue();"), 1)
        self.assertEqual(timer_turn.count("CheckCommandAckTimeout(now);"), 1)
        self.assertLess(
            timer_turn.index("ProcessCommandQueue();"),
            timer_turn.index("PollMarketData();"),
        )
        self.assertLess(
            timer_turn.index("CheckCommandAckTimeout(now);"),
            timer_turn.index("PollMarketData();"),
        )

    def test_on_timer_runs_the_timer_turn_on_both_paths(self):
        on_timer = EA.split("void OnTimer()\n", 1)[1].split("\n  }\n", 1)[0]
        # The log-off guard calls the turn and returns before any clock read; the
        # log-on path brackets the same turn with the clock.
        self.assertRegex(
            on_timer,
            r"if\s*\(\s*!InpBridgeTimingLog\s*\)\s*\{\s*RunTimerTurn\(\);\s*return;\s*\}",
        )
        clock_reads = [match.start() for match in re.finditer(r"GetMicrosecondCount\(\)", on_timer)]
        self.assertEqual(len(clock_reads), 2)
        turns = [match.start() for match in re.finditer(r"RunTimerTurn\(\)", on_timer)]
        self.assertEqual(len(turns), 2)
        self.assertEqual(
            len([turn for turn in turns if clock_reads[0] < turn < clock_reads[1]]),
            1,
        )
        self.assertEqual(on_timer.count("RecordTimingTurn("), 1)
        # Nothing but the turn and the timing helpers is named in the handler.
        calls = set(re.findall(r"\b([A-Za-z_]\w*)\s*\(", on_timer))
        self.assertEqual(
            calls,
            {"if", "RunTimerTurn", "RecordTimingTurn", "GetMicrosecondCount"},
        )
        bridge_names = set(re.findall(r"\b(?:g_|BRIDGE_|Inp)[A-Za-z0-9_]*", on_timer))
        self.assertEqual(bridge_names, {"InpBridgeTimingLog", "g_timing_turn_started_us"})
        self.assertRegex(EA, r"input\s+bool\s+InpBridgeTimingLog\s*=\s*false\s*;")

    def test_process_command_queue_notes_its_wait_before_executing(self):
        process = EA.split("void ProcessCommandQueue()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertEqual(process.count("NoteCommandWait();"), 1)
        self.assertEqual(process.count("ExecuteCommand(req);"), 1)
        self.assertLess(
            process.index("NoteCommandWait();"),
            process.index("ExecuteCommand(req);"),
        )
        # With the timing log off the wait is not timed at all.
        note_wait = EA.split("void NoteCommandWait()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertTrue(
            note_wait.split("{", 1)[1].lstrip().startswith("if(!InpBridgeTimingLog) return;")
        )

    def test_poll_market_data_serves_the_active_feed_first(self):
        # The active symbol's feed is polled before the slice clock starts, and
        # the feeds beside it stop at BRIDGE_FEED_WORK_SLICE_MS.
        poll = EA.split("void PollMarketData()", 1)[1].split("\n  }\n", 1)[0]
        self.assertLess(poll.index("PollSymbolFeed(active_index)"), poll.index("GetMicrosecondCount()"))
        self.assertIn(
            "if(GetMicrosecondCount()-started_us>=(ulong)BRIDGE_FEED_WORK_SLICE_MS*1000) break;",
            poll,
        )

    def test_watched_symbol_prices_leave_last_in_the_timer_turn(self):
        # The watchlist's prices go out from the last statement of the turn, after
        # the order queue, and a round pauses while an order command runs or waits
        # so it never delays one or the active chart.
        timer_turn = EA.split("void RunTimerTurn()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertEqual(timer_turn.count("PollWatchedSymbols();"), 1)
        self.assertTrue(timer_turn.rstrip().endswith("PollWatchedSymbols();"))
        self.assertLess(
            timer_turn.index("ProcessCommandQueue();"),
            timer_turn.index("PollWatchedSymbols();"),
        )
        poll = EA.split("void PollWatchedSymbols()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("if(g_inflight || g_queue_count>0) return;", poll)
        self.assertLess(
            poll.index("if(g_inflight || g_queue_count>0) return;"),
            poll.index("GetMicrosecondCount()"),
        )
        # Not ready, not negotiated, or no watched symbol asks for nothing.
        self.assertIn("if(g_state!=BRIDGE_READY || !g_watch_quotes_enabled) return;", poll)
        self.assertIn("const int total=ArraySize(g_watched_symbols);", poll)
        self.assertIn("if(total==0) return;", poll)

    def test_watched_symbol_poll_is_sliced_and_reads_no_series(self):
        # One turn spends at most the watch slice on the list and carries its
        # entries in one frame, only when it has one; no series read can block the
        # order thread while MT5 builds a series.
        self.assertRegex(EA, r"#define\s+BRIDGE_WATCH_POLL_MS\s+250\b")
        self.assertRegex(EA, r"#define\s+BRIDGE_WATCH_WORK_SLICE_MS\s+4\b")
        self.assertRegex(EA, r"#define\s+BRIDGE_WATCH_FRAME_CHARS\s+65536\b")
        poll = EA.split("void PollWatchedSymbols()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn(
            "if(GetMicrosecondCount()-started_us>=(ulong)BRIDGE_WATCH_WORK_SLICE_MS*1000) break;",
            poll,
        )
        # The round goes on where the last turn stopped, and the entry budget ends
        # the loop before a symbol is polled, so a frame passes it by at most one
        # entry and no polled symbol loses its session check.
        self.assertIn("if(g_watch_next_symbol>=total)", poll)
        self.assertIn("if(now<g_watch_next_round_ms) return;", poll)
        self.assertIn("if(entry_chars>=budget) break;", poll)
        self.assertLess(
            poll.index("if(entry_chars>=budget) break;"),
            poll.index("PollWatchedSymbol(index,now,tick,is_open)"),
        )
        self.assertNotIn("if(entry_chars+StringLen(entry)>budget) break;", poll)
        watch = EA.split("//--- watched symbols", 1)[1].split("//--- command registry", 1)[0]
        for name in ("CopyRates", "SeriesInfoInteger", "iTime"):
            self.assertNotIn(name, watch)
        # A frame only leaves with an entry, a failed send ends the session, and
        # an entry counts as sent only after the send succeeded.
        self.assertIn("if(pending_count==0) return;", poll)
        self.assertIn('DisconnectAndRetry("watch quotes send failed")', poll)
        self.assertLess(poll.index("SendFrame("), poll.index(".sent=true;"))

    def test_a_malformed_watch_request_changes_nothing(self):
        # A watch_quotes_request replaces the list only when the whole message
        # reads; the array reader it shares with the chart feeds bounds it by the
        # frame that carried it.
        self.assertIn('"watch_quotes_request",', EA)
        dispatch = EA.split('else if(type=="watch_quotes_request")', 1)
        self.assertEqual(len(dispatch), 2)
        self.assertTrue(dispatch[1].lstrip().startswith("FollowWatchedSymbols(json);"))
        follow = EA.split("void FollowWatchedSymbols(const string json)\n", 1)[1].split("\n  }\n", 1)[0]
        refused = follow.index('SendProtocolError("INVALID_MESSAGE","invalid watch quotes request")')
        self.assertLess(refused, follow.index("ResetWatchedSymbols();"))
        self.assertLess(refused, follow.index("ArrayResize(g_watched_symbols,"))
        self.assertIn('JsonArrayText(json,"symbols",array_text)', EA)
        self.assertIn('JsonArrayText(json,"feeds",array_text)', EA)
        self.assertNotIn("FeedArrayText", EA)

    def test_watched_quotes_are_negotiated_like_the_tick_stream(self):
        hello = EA.split("bool SendHello()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn(r'\"watch_quotes\":true', hello)
        ack = EA.split('if(type=="hello_ack")', 1)[1].split("else if(", 1)[0]
        self.assertIn('g_watch_quotes_enabled=JsonBooleanIsTrue(json,"watch_quotes");', ack)
        connect = EA.split("void TryConnect()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("g_watch_quotes_enabled=false;", connect)
        self.assertIn("ResetWatchedSymbols();", connect)
        close = EA.split("void CloseConnection()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("ResetWatchedSymbols();", close)

    def test_the_account_payload_carries_the_account_name(self):
        # The account name rides beside the broker company, sharing the trim and
        # the 128-character bound so the app's limit always holds.
        payload = EA.split("string AccountPayload()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn(r'\"account_name\":%s', payload)
        self.assertIn("AccountTextJson(ACCOUNT_COMPANY)", payload)
        self.assertIn("AccountTextJson(ACCOUNT_NAME)", payload)
        self.assertNotIn("AccountCompanyJson", EA)

    def test_the_heartbeat_carries_the_market_sessions_of_every_followed_symbol(self):
        # The quote hours of the active symbol ride beside those of every followed
        # feed in the same heartbeat payload.
        at = EA.index("MarketSessionJson(g_active_symbol)")
        heartbeat = EA[EA.rindex("\n  {\n", 0, at):EA.index("\n  }\n", at)]
        self.assertIn("MarketSessionsJson()", heartbeat)

    def test_ea_serves_no_history(self):
        # Since EA 1.023 the EA serves no history at all: the history reader EA
        # serves the chart's window and every page, so a history or tick history request
        # that reaches the EA's socket fails closed with a correlated error
        # naming the history reader, and the session stays up.
        self.assertIn('#define BRIDGE_EXPERT_VERSION "1.032"', EA)
        # A symbol record carries the symbol's weekly quote hours (EA 1.025), which
        # the host uses to close an N-tick bar at a trading break.
        self.assertIn('\\"quote_sessions\\":"+QuoteSessionsJson(symbol)', EA)
        reason = '"history is served by the history reader"'
        self.assertEqual(EA.count(reason), 2)
        self.assertIn(f'SendCorrelatedHistoryError(JsonStringField(json,"id"),{reason});', EA)
        # The allowlist keeps the type, so a tick request is answered instead of
        # being silently ignored.
        self.assertIn('"tick_history_request",', EA)
        for name in ("QueueTickHistory", "QueueFootprintHistory", "PollTickHistory",
                     "HandleHistoryPageRequest", "SendHistoryPageFrame", "g_pending_pages",
                     "TickPriceCounter", "g_prefetch_reader", "CancelTickHistory",
                     "FailPendingHistoryPages", "BRIDGE_READER_MAGIC_LEGACY",
                     "BRIDGE_FOOTPRINT_MAX_BARS", "SendHistorySnapshot",
                     "BRIDGE_INITIAL_HISTORY_SYNC_TIMEOUT_MS"):
            self.assertNotIn(name, EA)
        # The hello advertises neither history capability any more, and the
        # hello_ack parsing of them is gone; the EA's own capabilities stay.
        self.assertNotIn(r'\"tick_price_counts\":true', EA)
        self.assertNotIn(r'\"tick_footprint_counts\":true', EA)
        self.assertNotIn("other_symbol_series", EA)
        self.assertIn(r'\"partial_close\":true', EA)
        self.assertIn(r'\"tick_stream\":true', EA)
        self.assertIn(r'\"chart_feeds\":true', EA)
        self.assertNotIn("tick_price_counts", EA)
        self.assertNotIn("tick_footprint_counts", EA)

    def test_unloaded_symbol_keeps_the_session(self):
        poll = EA.split("void PollPendingSymbolInfo()", 1)[1].split("\n  }", 1)[0]
        # A symbol the terminal cannot describe yet is left waiting for the next
        # poll, never answered with an error and never dropped.
        self.assertIn(
            "if(!EnsureSymbol(symbol) || !HasValidSymbolMetadata(symbol)) { index++; continue; }",
            poll,
        )
        self.assertNotIn("unsupported symbol info request", poll)
        self.assertNotIn("ClearPendingSymbolInfo()", poll)
        timer_turn = EA.split("void RunTimerTurn()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("PollPendingSymbolInfo();", timer_turn)
        self.assertIn("ClearPendingSymbolSearch();\n   ClearPendingSymbolInfo();", EA)

    def test_pending_symbol_info_requests_wait_in_an_array(self):
        # The app asks for one symbol's metadata per open chart, so each chart's
        # request waits on its own until the terminal can describe its symbol.
        self.assertIn("struct PendingSymbolInfo { string request_id; string symbol; };", EA)
        self.assertRegex(EA, r"PendingSymbolInfo\s+g_symbol_info\[\];")
        self.assertNotRegex(EA, r"PendingSymbolInfo\s+g_symbol_info\s*;")
        clear = EA.split("void ClearPendingSymbolInfo()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("ArrayResize(g_symbol_info,0);", clear)
        remove = EA.split("void RemovePendingSymbolInfo(const int index)\n", 1)[1].split(
            "\n  }\n", 1
        )[0]
        self.assertIn("if(index<0 || index>=total) return;", remove)
        self.assertIn("for(int i=index+1;i<total;i++) g_symbol_info[i-1]=g_symbol_info[i];", remove)
        self.assertIn("ArrayResize(g_symbol_info,total-1);", remove)
        poll = EA.split("void PollPendingSymbolInfo()\n", 1)[1].split("\n  }\n", 1)[0]
        # Every waiting request is visited in the order it came, and dropped only
        # once its own answer is built.
        self.assertIn("while(index<ArraySize(g_symbol_info))", poll)
        self.assertIn("const string symbol=g_symbol_info[index].symbol;", poll)
        self.assertIn("g_symbol_info[index].request_id", poll)
        self.assertIn("RemovePendingSymbolInfo(index);", poll)
        self.assertLess(
            poll.index("const string symbol=g_symbol_info[index].symbol;"),
            poll.index("RemovePendingSymbolInfo(index);"),
        )

    def test_a_new_symbol_info_request_keeps_the_waiting_ones(self):
        take = EA.split("void TakeSymbolInfoRequest(const string request_id,const string symbol)\n", 1)[
            1
        ].split("\n  }\n", 1)[0]
        # A newer request joins the waiting ones instead of clearing them.
        self.assertNotIn("ClearPendingSymbolInfo()", take)
        self.assertNotIn("ArrayResize(g_symbol_info,0)", take)
        self.assertIn("ArrayResize(g_symbol_info,count+1);", take)
        for field in (
            "g_symbol_info[count].request_id=request_id;",
            "g_symbol_info[count].symbol=symbol;",
        ):
            self.assertIn(field, take)
        # A request that can be answered at once still is.
        self.assertIn("PollPendingSymbolInfo();", take)
        # A refused request takes no slot.
        self.assertLess(take.index("unsupported symbol info request"), take.index("ArrayResize("))

    def test_pending_symbol_info_waits_are_bounded(self):
        # A request a chart gave up may still wait beside its successor, so the
        # bound holds two per followed chart and a request past it drops the
        # oldest waiting one.
        self.assertRegex(EA, r"#define\s+BRIDGE_PENDING_SYMBOL_INFO_MAX\s+\(BRIDGE_MAX_CHART_FEEDS\*2\)")
        self.assertRegex(EA, r"#define\s+BRIDGE_MAX_CHART_FEEDS\s+8")
        take = EA.split("void TakeSymbolInfoRequest(const string request_id,const string symbol)\n", 1)[
            1
        ].split("\n  }\n", 1)[0]
        self.assertIn("const int total=ArraySize(g_symbol_info);", take)
        self.assertIn("if(total>=BRIDGE_PENDING_SYMBOL_INFO_MAX) RemovePendingSymbolInfo(0);", take)
        self.assertLess(
            take.index("if(total>=BRIDGE_PENDING_SYMBOL_INFO_MAX) RemovePendingSymbolInfo(0);"),
            take.index("ArrayResize(g_symbol_info,count+1);"),
        )

    def test_ea_keeps_one_history_reader_open_from_its_own_template(self):
        # The bridge opens the reader itself from a copy of its own chart: only an
        # accepted copy opens charts, the template is pointed at the reader before
        # the chart is opened, and the token-bearing template is deleted again.
        self.assertRegex(EA, r'#define\s+BRIDGE_HISTORY_READER_NAME\s+"BetterChartsHistoryReader"')
        keep = EA.split("void KeepHistoryReaderOpen()\n", 1)[1].split("void OnTimer()\n", 1)[0]
        # Only a copy the app accepted opens charts, so the guard is the first
        # statement of the turn.
        self.assertTrue(keep.split("{", 1)[1].lstrip().startswith("if(!g_accepted) return;"))
        open_chart = EA.split("bool OpenHistoryReaderChart()\n", 1)[1].split("// Exactly one reader runs", 1)[0]
        steps = ("ChartSaveTemplate(0,template_path)",
                 "PointTemplateAtHistoryReader(text)",
                 "WriteTemplateText(",
                 "ChartOpen(",
                 'ChartApplyTemplate(chart,template_path+".tpl")')
        for earlier, later in zip(steps, steps[1:]):
            self.assertLess(open_chart.index(earlier), open_chart.index(later))
        # A failed open leaves no template behind: the file carries the token.
        self.assertIn("DeleteHistoryReaderTemplate();", open_chart)
        point = EA.split("bool PointTemplateAtHistoryReader(string &text)\n", 1)[1].split("bool OpenHistoryReaderChart()\n", 1)[0]
        # Anything unexpected inside the <expert> block fails closed.
        self.assertIn("!=1) return false;", point)
        self.assertIn("if(value!=MQLInfoString(MQL_PROGRAM_NAME)) return false;", point)
        on_init = EA.split("int OnInit()\n", 1)[1].split("void OnDeinit(", 1)[0]
        on_deinit = EA.split("void OnDeinit(const int reason)\n", 1)[1].split("void OnTick(", 1)[0]
        for body in (on_init, on_deinit, keep):
            self.assertIn("DeleteHistoryReaderTemplate();", body)
        timer_turn = EA.split("void RunTimerTurn()\n", 1)[1].split("\n  }\n", 1)[0]
        # The duplicate check runs first, so a copy that gives way keeps no chart.
        self.assertIn("if(GiveWayToAcceptedCopy()) return;\n      KeepHistoryReaderOpen();", timer_turn)

    def test_ea_closes_a_reader_chart_that_never_showed_the_reader(self):
        # The template is deleted on deinit, so a chart still waiting for the
        # reader would stay empty in the MT5 profile.
        body = (
            EA.split("void CloseUnstartedHistoryReaderChart()\n", 1)[1]
            .split("\n  }\n", 1)[0]
        )
        name_check = (
            "ChartGetString(g_reader_chart,CHART_EXPERT_NAME)"
            "!=BRIDGE_HISTORY_READER_NAME"
        )
        self.assertIn("if(g_reader_chart==0) return;", body)
        self.assertIn(name_check, body)
        self.assertIn("CloseOwnChart(g_reader_chart);", body)
        self.assertIn("g_reader_chart=0;", body)
        self.assertLess(
            body.index(name_check),
            body.index("CloseOwnChart(g_reader_chart);"),
        )
        on_deinit = EA.split("void OnDeinit(const int reason)\n", 1)[1].split(
            "void OnTick(", 1
        )[0]
        self.assertIn("CloseUnstartedHistoryReaderChart();", on_deinit)
        self.assertLess(
            on_deinit.index("CloseUnstartedHistoryReaderChart();"),
            on_deinit.index("DeleteHistoryReaderTemplate();"),
        )

    def test_a_leaving_copy_closes_only_a_chart_our_experts_opened(self):
        for source in (EA, HISTORY_READER):
            self.assertIn('#define BRIDGE_OWN_CHART_PREFIX "BetterChartsOwnChart."', source)
            leave = source.split("void LeaveChart()\n", 1)[1].split("\n  }\n", 1)[0]
            steps = ("ExpertRemove();", "if(!OwnChartIsEmpty()) return;", "CloseOwnChart(ChartID());")
            for step in steps:
                self.assertIn(step, leave)
            for earlier, later in zip(steps, steps[1:]):
                self.assertLess(leave.index(earlier), leave.index(later))
            own_chart_empty = source.split("bool OwnChartIsEmpty()\n", 1)[1].split("\n  }\n", 1)[0]
            for needle in ("GlobalVariableCheck(BRIDGE_OWN_CHART_PREFIX",
                           "ChartIndicatorsTotal(", "CHART_WINDOWS_TOTAL", "ObjectsTotal("):
                self.assertIn(needle, own_chart_empty)
        self.assertEqual(EA.count("ExpertRemove();"), 1)
        self.assertEqual(HISTORY_READER.count("ExpertRemove();"), 1)
        accepted = EA.split("bool GiveWayToAcceptedCopy()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("LeaveChart();", accepted)

    def test_ea_marks_every_chart_it_opens(self):
        self.assertEqual(EA.count("ChartOpen(_Symbol,"), 2)
        handoff = EA.split("bool HandOffToSavedChart()\n", 1)[1].split("\n  }\n", 1)[0]
        reader = EA.split("bool OpenHistoryReaderChart()\n", 1)[1].split("\n  }\n", 1)[0]
        for body in (handoff, reader):
            self.assertIn("MarkOwnChart(chart);", body)
            self.assertLess(body.index("ChartOpen(_Symbol,"), body.index("MarkOwnChart(chart);"))
        self.assertIn("MarkOwnChart(ChartID());", handoff)
        self.assertLess(handoff.index("MarkOwnChart(ChartID());"), handoff.index("LeaveChart();"))

    def test_experts_leave_no_terminal_variables_behind(self):
        # A chart mark dies with the chart it names, and the ready-tick marks die
        # with the bridge, so no terminal variable outlives its reason to exist.
        unmark = (
            "if(reason==REASON_REMOVE || reason==REASON_CHARTCLOSE) "
            "GlobalVariableDel(BRIDGE_OWN_CHART_PREFIX+IntegerToString(ChartID()));"
        )
        for name, source in (("ea", EA), ("reader", HISTORY_READER)):
            with self.subTest(expert=name):
                close = source.split("void CloseOwnChart(const long chart)\n", 1)[1].split(
                    "\n  }\n", 1
                )[0]
                self.assertEqual(len(re.findall(r"\bChartClose\s*\(", source)), 1)
                self.assertIn("ChartClose(chart);", close)
                self.assertIn(
                    "GlobalVariableDel(BRIDGE_OWN_CHART_PREFIX+IntegerToString(chart));",
                    close,
                )
                on_deinit = source.split("void OnDeinit(const int reason)\n", 1)[1].split(
                    "\n  }\n", 1
                )[0]
                self.assertIn(unmark, on_deinit)
        ea_deinit = EA.split("void OnDeinit(const int reason)\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("ForgetReadyTicks();", ea_deinit)


class HistoryReaderSourceGuards(unittest.TestCase):
    def test_reader_marks_a_symbol_only_after_reading_its_recent_ticks(self):
        for source in (EA, HISTORY_READER):
            self.assertIn('#define BRIDGE_TICKS_READY_PREFIX "BetterChartsTicksReady."', source)
        read_tick_page = HISTORY_READER.split("bool ReadTickPage()\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("MarkTicksReady(ticks,copied);", read_tick_page)
        self.assertLess(
            read_tick_page.index("copied=CopyTicks("),
            read_tick_page.index("MarkTicksReady(ticks,copied);"))
        mark = HISTORY_READER.split("void MarkTicksReady(const MqlTick &ticks[],const int copied)\n", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("SYMBOL_TIME_MSC", mark)
        self.assertLess(mark.index("SYMBOL_TIME_MSC"), mark.index("GlobalVariableSet("))
        self.assertIn("ticks[copied-1].time_msc", mark)
        self.assertNotIn("g_tick_to", mark)

    def test_history_reader_is_a_read_only_expert(self):
        # The bridge EA opens this program on a chart of its own, so it is an
        # expert with a timer, never a service.
        self.assertNotIn("#property service", HISTORY_READER)
        self.assertIn("void OnTimer()", HISTORY_READER)
        self.assertIn("EventSetMillisecondTimer(BRIDGE_IDLE_MS)", HISTORY_READER)
        self.assertIn("EventKillTimer();", HISTORY_READER)
        # The history reader never trades, so it pulls in no trading API and starts no
        # indicator: it reads history with CopyRates and CopyTicks itself.
        self.assertNotIn("Trade.mqh", HISTORY_READER)
        self.assertNotIn("iCustom(", HISTORY_READER)
        for name in ("OrderSend", "OrderCheck", "PositionClose", "OrderCalcMargin", "CTrade"):
            self.assertNotRegex(HISTORY_READER, r"\b" + name + r"\b")

    def test_history_reader_reads_history_directly(self):
        self.assertRegex(HISTORY_READER, r"\bCopyTicks\s*\(")
        self.assertNotRegex(HISTORY_READER, r"\bCopyTicksRange\s*\(")
        self.assertRegex(HISTORY_READER, r"\bCopyRates\s*\(")
        self.assertIn("history_reader_version", HISTORY_READER)
        self.assertIn("history_hello", HISTORY_READER)
        # A window of one bar is asked for by a chart that draws ticks, so the
        # reader serves MT5's stored bar whatever the synchronized flag says.
        self.assertIn("ready=(synchronized || bars==1);", HISTORY_READER)

    def test_history_request_reads_wait_ms_and_defaults_to_the_full_deadline(self):
        # A page carries its own wait; absent keeps the full deadline, and a value
        # outside 0..=that deadline is refused instead of read as absent.
        self.assertIn("wait_ms=(long)BRIDGE_HISTORY_READ_DEADLINE_MS;", HISTORY_READER)
        self.assertIn("if(!ParseHistoryWaitMs(json,wait_ms))", HISTORY_READER)
        self.assertIn('SendProtocolError("INVALID_MESSAGE","unsupported history request")', HISTORY_READER)
        self.assertLess(HISTORY_READER.index("if(!ParseHistoryWaitMs(json,wait_ms))"),
                        HISTORY_READER.index("HandleHistoryPageRequest(request_id,symbol,timeframe,requested_timeframe,"
                                             "bars,before_ms,wait_ms);"))

    def test_page_handler_passes_its_deadline_to_read_bars(self):
        page = HISTORY_READER.split("void HandleHistoryPageRequest(", 1)[1].split("\n  }\n", 1)[0]
        self.assertIn("const long wait_ms", page)
        self.assertIn("ReadBars(symbol,timeframe,bars,before_ms,rates,copied,(ulong)wait_ms)", page)
        self.assertNotIn("BRIDGE_HISTORY_READ_DEADLINE_MS", page)

    def test_page_skips_the_anchor_bar_only_when_a_bar_opens_at_the_anchor(self):
        # iBarShift answers the nearest older bar when none opens at the anchor;
        # that bar belongs to the page, and only a synchronized series proves
        # that no newer one is missing.
        read_bars = HISTORY_READER.split("bool ReadBars(", 1)[1].split("\n  }\n", 1)[0]
        paged = read_bars.split("if(before_ms>0)", 1)[1].split("CopyRates(symbol,timeframe,0,", 1)[0]
        self.assertIn("const long shift_open_ms=(long)iTime(symbol,timeframe,shift)*1000;", paged)
        self.assertIn("const bool anchor_held=(shift_open_ms>=before_ms);", paged)
        self.assertIn("const int newest_shift=(anchor_held ? shift+1 : shift);", paged)
        self.assertIn("CopyRates(symbol,timeframe,newest_shift,(int)bars,rates)", paged)
        self.assertIn("if(result>=0 && shift_open_ms>0)", paged)
        self.assertIn("ready=(synchronized || (anchor_held && copied==(int)bars));", paged)

    def test_tick_page_reads_one_tick_past_its_bound(self):
        # A page asks MT5 for one tick beyond its own bound and swaps the read
        # buffer in, so paging a range costs max_ticks+1 ticks per page however
        # many ticks the range holds.
        self.assertIn("g_tick_max+1", HISTORY_READER)
        self.assertIn("ArraySwap(g_tick_page,ticks)", HISTORY_READER)

    def test_every_raw_tick_page_prepares_its_payload_first(self):
        # The tick budget and envelope header come from PrepareRawTickPayload,
        # so a raw page sent without it fails on its first tick.
        calls = re.findall(r"\bSendRawTickPage\s*\(\s*\)\s*;", HISTORY_READER)
        self.assertGreaterEqual(len(calls), 1)
        self.assertEqual(HISTORY_READER.count("if(PrepareRawTickPayload()) SendRawTickPage();"), len(calls))

    def test_raw_tick_page_writes_records_without_per_tick_strings(self):
        # The raw page serializes each record straight into the payload buffer.
        # Its first record proves the fast writer against the text writer, and a
        # value the fast decimal path cannot spell exactly takes DoubleToString.
        page = re.search(r"void SendRawTickPage\(\)\n  \{\n(.*?)\n  \}\n", HISTORY_READER, re.S)
        self.assertIsNotNone(page)
        page_body = page.group(1)
        self.assertNotIn("StringFormat", page_body)
        self.assertNotIn("TickJson(", page_body)
        self.assertNotIn("Utf8Bytes(entry", page_body)
        self.assertIn("AppendFastTickRecord(", HISTORY_READER)
        self.assertIn("AppendTextTickRecord(", HISTORY_READER)
        self.assertIn("FastTickEncodingMatches(", HISTORY_READER)
        decimal_text = re.search(r"bool AppendDecimalText\([^\n]*\n  \{\n(.*?)\n  \}\n", HISTORY_READER, re.S)
        self.assertIsNotNone(decimal_text)
        self.assertIn("DoubleToString(", decimal_text.group(1))

    def test_every_delivered_page_logs_its_stage_timings(self):
        # Every delivered page reports how long MT5's read, the serialization and
        # the socket write took, so a slow load names its bottleneck.
        page_log = r'PrintFormat\("BetterChartsHistoryReader (?:history|tick) page delivered:'
        delivered = re.findall(page_log, HISTORY_READER)
        self.assertEqual(len(delivered), 4)
        self.assertEqual(len(delivered), HISTORY_READER.count("PageTimings(send_started_ms)"))
        # One request at a time: the clock starts once per request branch and the
        # read stops once per handler, right before the answer is sent.
        self.assertEqual(HISTORY_READER.count("StartPageClock();"), 2)
        self.assertEqual(HISTORY_READER.count("StopReadClock();"), 3)

    def test_history_reader_gives_way_to_a_newer_copy(self):
        # Two copies on two charts would both hold the host's history connection,
        # so the older chart removes itself and the highest chart id never gives way.
        on_timer = HISTORY_READER.split("void OnTimer()\n", 1)[1].split("void OnDeinit(", 1)[0]
        self.assertIn("if(GiveWayToNewerCopy(now)) return;", on_timer)
        self.assertLess(on_timer.index("RefreshAliveMark(now);"),
                        on_timer.index("if(GiveWayToNewerCopy(now)) return;"))
        self.assertLess(on_timer.index("if(GiveWayToNewerCopy(now)) return;"),
                        on_timer.index("RunLoopTurn();"))
        give_way = HISTORY_READER.split("bool GiveWayToNewerCopy(const ulong now)\n", 1)[1].split(
            "int OnInit()\n", 1
        )[0]
        self.assertIn("if(chart<=own_chart) continue;", give_way)
        self.assertIn("if(now>(ulong)alive_ms+BRIDGE_READER_ALIVE_MAX_AGE_MS) continue;", give_way)
        self.assertIn("LeaveChart();", give_way)
        on_deinit = HISTORY_READER.split("void OnDeinit(const int reason)\n", 1)[1]
        self.assertIn("GlobalVariableDel(AliveMark(ChartID()));", on_deinit)

    def test_history_reader_never_queries_another_chart(self):
        # A chart function on another chart runs on that chart's queue and never
        # returns while the chart is closing, which would freeze the reader for good;
        # the reader finds another copy through the mark it keeps instead.
        self.assertNotIn("ChartGetString(", HISTORY_READER)
        self.assertNotIn("ChartFirst(", HISTORY_READER)
        self.assertNotIn("ChartNext(", HISTORY_READER)

    def test_page_indexes_live_only_as_long_as_their_page(self):
        # CHashMap::Clear keeps its buckets at peak size, so an index lives only
        # as long as its page.
        self.assertNotRegex(HISTORY_READER, r"(?m)^CHashMap<")
        self.assertNotIn("g_price_index", HISTORY_READER)
        self.assertNotIn("g_footprint_index", HISTORY_READER)
        for page, index in (("SendPriceTickPage", "price_index"),
                            ("SendFootprintTickPage", "footprint_index")):
            with self.subTest(page=page):
                body = HISTORY_READER.split(f"void {page}()\n", 1)[1].split("\n  }\n", 1)[0]
                self.assertIn(f"CHashMap<long,int> {index};", body)

    def test_cancel_frees_every_page_buffer(self):
        # A page's buffers are sized to its ticks and must not outlive it.
        cancel = HISTORY_READER.split("void CancelTickHistory()\n", 1)[1].split(
            "void CloseConnection()", 1
        )[0]
        for name in (
            "g_tick_page",
            "g_tick_payload",
            "g_prices",
            "g_footprint_levels",
            "g_footprint_keys",
            "g_footprint_bars",
        ):
            with self.subTest(buffer=name):
                self.assertIn(f"ArrayFree({name});", cancel)


if __name__ == "__main__":
    unittest.main()
