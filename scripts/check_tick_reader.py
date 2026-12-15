"""Source guards for the MT5 bridge, its tick reader and the history service.

These checks guard tick loading and trading permissions; they complement MetaEditor
compilation and the native demo probe, and do not start MT5 or place orders.
"""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
READER = (ROOT / "mql5/bridge/Indicators/BetterChartsTickHistoryReader.mq5").read_text(encoding="utf-8")
EA = (ROOT / "mql5/bridge/Experts/BetterChartsBridge.mq5").read_text(encoding="utf-8")
HISTORY_SERVICE = (ROOT / "mql5/bridge/Services/BetterChartsHistoryService.mq5").read_text(encoding="utf-8")


class TickReaderSourceGuards(unittest.TestCase):
    def test_trading_permission_is_shared_by_handshake_log_and_dispatch(self):
        helper = EA.split("bool TradingEnabled()", 1)[1].split("bool SendHello()", 1)[0]
        for flag in ("TERMINAL_CONNECTED", "TERMINAL_TRADE_ALLOWED", "MQL_TRADE_ALLOWED",
                     "ACCOUNT_LOGIN", "ACCOUNT_TRADE_ALLOWED", "ACCOUNT_TRADE_EXPERT"):
            self.assertIn(flag, helper)
        # The hello advertises the remembered value read from the same helper, so
        # the timer pass can compare against exactly what the app was told.
        self.assertIn("g_hello_trading_enabled=TradingEnabled();", EA)
        self.assertIn('g_hello_trading_enabled ? "true" : "false"', EA)
        self.assertIn("if(TradingEnabled()==g_hello_trading_enabled) return false;", EA)
        self.assertIn('DisconnectAndRetry("trading permission changed")', EA)
        self.assertIn('TradingEnabled() ? "yes" : "no"', EA)
        self.assertEqual(EA.count("if(!TradingEnabled())"), 2)
        self.assertNotIn("trading_enabled=yes", EA)
        self.assertNotIn(r'\"trading_enabled\":true', EA)

    def test_rebranding_preserves_execution_journal_path(self):
        self.assertIn('#define BRIDGE_COMMAND_JOURNAL        "TradeCanvasBridge.commands.log"', EA)

    def test_ea_loads_the_renamed_tick_reader(self):
        self.assertRegex(EA, r'\biCustom\([^;]*"BetterChartsTickHistoryReader"')

    def test_reader_and_ea_agree_on_the_versioned_page_header(self):
        for source in (READER, EA):
            self.assertIn("#define BRIDGE_READER_MAGIC         0x54435032", source)
            self.assertIn("#define BRIDGE_READER_VERSION_BYTES 16", source)
        self.assertIn("#define BRIDGE_READER_HEADER_BYTES  28", EA)
        self.assertIn("#property version BRIDGE_TICK_READER_VERSION", READER)
        self.assertNotIn("0x54435031,INT_VALUE", READER)
        # magic + 16 version bytes + error + count
        self.assertEqual(4 + 16 + 4 + 4, 28)
        # The EA rejects the unversioned layout instead of misparsing it.
        self.assertIn("BRIDGE_READER_MAGIC_LEGACY", EA)

    def test_version_probe_is_bounded_and_never_sleeps(self):
        probe = EA.split("bool RunReaderProbe()", 1)[1].split("bool QueueTickHistory(", 1)[0]
        self.assertIn("BRIDGE_READER_PROBE_TIMEOUT_MS", probe)
        self.assertNotIn("Sleep(", EA)
        self.assertIn("if(!RunReaderProbe()) return;", EA.split("void TryConnect()", 1)[1])
        self.assertRegex(EA, r"#define BRIDGE_READER_PROBE_TIMEOUT_MS 3000\b")
        # The probe handle and file are always released when it settles.
        finish = EA.split("void FinishReaderProbe(", 1)[1].split("bool RunReaderProbe()", 1)[0]
        self.assertIn("ReleaseReaderProbe();", finish)
        self.assertIn("tick_reader_version", EA)

    def test_dependent_indicator_reads_during_initialization(self):
        init = READER.split("int OnInit()", 1)[1].split("void ReadTickPage()", 1)[0]
        self.assertIn("ReadTickPage();", init)
        self.assertNotRegex(READER, r"\bvoid\s+OnTimer\s*\(")
        self.assertNotIn("EventSetMillisecondTimer", READER)

    def test_ea_calls_the_blocking_tick_api_only_from_the_guarded_live_stream(self):
        # CopyTicks can hold the EA's timer for up to 45 s while MT5 synchronizes a
        # symbol's ticks, so the live stream is its one call site and it reads only
        # while the terminal is connected and the symbol is synchronized; every
        # other read goes through the reader indicator.
        calls = list(re.finditer(r"\bCopyTicks(?:Range)?\s*\(", EA))
        self.assertEqual(len(calls), 1)
        stream_start = EA.index("bool PollTickStream(")
        self.assertLess(stream_start, calls[0].start())
        guarded = EA[stream_start:calls[0].start()]
        self.assertIn("TERMINAL_CONNECTED", guarded)
        self.assertIn("SymbolIsSynchronized(", guarded)
        self.assertIn("StartTickReaderAttempt();", EA)
        self.assertIn("g_tick_attempt_ms>=250", EA)

    def test_tick_page_uses_a_byte_buffer(self):
        page = EA.split("void PollTickHistory()", 1)[1].split("bool SameBar", 1)[0]
        self.assertIn("SendPayloadBytes(g_tick_payload,g_tick_payload_size)", page)
        self.assertIn("ArrayCopy(g_tick_payload,entry_bytes", page)
        self.assertNotIn("g_tick_body", page)

    def test_price_counts_are_exact_and_keep_timestamp_boundary(self):
        prefix = EA.split("void AcceptTickPagePrefix()", 1)[1].split("bool PreparePriceTickPayload()", 1)[0]
        self.assertIn("time_msc>=g_tick_through", prefix)
        prepare = EA.split("bool PreparePriceTickPayload()", 1)[1].split("bool AddPriceCount", 1)[0]
        self.assertIn("AcceptTickPagePrefix();", prepare)
        aggregate = EA.split("void PollPriceTickPayload()", 1)[1].split("bool PrepareRawTickPayload", 1)[0]
        self.assertIn("valid && (bid_changed || ask_changed)", aggregate)
        self.assertIn("g_tick_rejected++", aggregate)
        self.assertIn("GetTickCount64()-started>=BRIDGE_TICK_WORK_SLICE_MS", aggregate)
        self.assertIn("PrepareRawTickPayload();", aggregate)
        self.assertNotIn("TickJson(", aggregate)

    def test_footprint_counts_share_the_prefix_and_work_in_slices(self):
        prepare = EA.split("bool PrepareFootprintPayload()", 1)[1].split("bool CountFootprintTick", 1)[0]
        self.assertIn("AcceptTickPagePrefix();", prepare)
        self.assertNotIn("StartTickPrefetch", prepare)
        poll = EA.split("void PollFootprintPayload()", 1)[1].split("bool PrepareRawTickPayload", 1)[0]
        self.assertIn("GetTickCount64()-started>=BRIDGE_TICK_WORK_SLICE_MS", poll)
        self.assertIn("SendPayloadBytes(g_tick_payload,g_tick_payload_size)", poll)
        self.assertIn("footprint levels exceed frame limit", poll)
        # A multi-bar answer keeps the top-level levels empty and lists its bars.
        self.assertIn(r'\"levels\":[],\"bars\":[', poll)
        self.assertNotIn("TickJson(", poll)

    def test_prefetch_is_session_bound_and_released_on_every_exit(self):
        matches = EA.split("bool PrefetchMatches", 1)[1].split("bool StartTickReaderAttempt", 1)[0]
        for guard in ("g_prefetch_session==g_session_id", "g_prefetch_symbol==symbol", "g_prefetch_from==from_ms", "g_prefetch_max==max_ticks", "to_ms<=g_prefetch_source_to"):
            self.assertIn(guard, matches)
        cancel = EA.split("void CancelTickHistory()", 1)[1].split("void FailTickHistory", 1)[0]
        self.assertIn("ReleaseTickPrefetch();", cancel)
        prepare = EA.split("bool PreparePriceTickPayload()", 1)[1].split("bool AddPriceCount", 1)[0]
        self.assertIn("!g_tick_complete && g_tick_through>g_tick_from", prepare)

    def test_tick_buffer_growth_is_geometric_and_bounded(self):
        grow = EA.split("bool GrowTickPayload", 1)[1].split("bool AppendTickPayload", 1)[0]
        self.assertIn("(long)current*2", grow)
        self.assertIn("g_max_frame_bytes", grow)
        self.assertIn("required", grow)
        price = EA.split("bool AppendTickPayload", 1)[1].split("void PollPriceTickPayload", 1)[0]
        raw = EA.split("void PollTickHistory()", 1)[1].split("bool SameBar", 1)[0]
        self.assertIn("GrowTickPayload(g_tick_payload_size+size)", price)
        self.assertIn("GrowTickPayload(required)", raw)
        # Doubling requires at most log2(max/first)+1 allocations and copies
        # less than twice the final capacity even for one-byte appends.
        maximum = 8 * 1024 * 1024
        capacity = 0
        copied = 0
        allocations = 0
        for required in range(1, maximum + 1):
            if required <= capacity:
                continue
            copied += capacity
            capacity = min(maximum, max(required, max(65536, capacity * 2)))
            allocations += 1
        self.assertEqual(allocations, 8)
        self.assertLess(copied, maximum)

    def test_reader_and_ea_agree_on_the_bar_page_header(self):
        magic = re.compile(r"#define\s+BRIDGE_BAR_READER_MAGIC\s+0x54434231\b")
        self.assertRegex(READER, magic)
        self.assertRegex(EA, magic)
        header_bytes = re.compile(r"#define\s+BRIDGE_BAR_READER_HEADER_BYTES\s+32\b")
        self.assertRegex(EA, header_bytes)
        self.assertEqual(4 + 16 + 4 + 4 + 4, 32)

    def test_dependent_indicator_reads_bars_during_initialization(self):
        init = READER.split("int OnInit()", 1)[1].split("void ReadTickPage()", 1)[0]
        self.assertIn("ReadTickPage();", init)
        self.assertIn("ReadBarPage(", init)
        self.assertIsNone(re.search(r"\bvoid\s+OnTimer\s*\(", READER))
        self.assertNotIn("EventSetMillisecondTimer", READER)

    def test_ea_never_calls_blocking_history_bar_api(self):
        self.assertIsNone(re.search(r"\biBarShift\s*\(", EA))
        live_tick_check = "CopyRates(g_active_symbol,g_active_timeframe,0,1,current)"
        copy_rates_calls = re.findall(r"\bCopyRates\s*\([^)]*\)", EA)
        self.assertLessEqual(len(copy_rates_calls), 1)
        for call in copy_rates_calls:
            self.assertEqual(call, live_tick_check)

    def test_symbol_search_is_sliced_across_timer_turns(self):
        on_timer = EA.split("void OnTimer()", 1)[1].split("int OnInit()", 1)[0]
        self.assertIn("PollPendingSymbolSearch();", on_timer)

        close_body = EA.split("void CloseConnection()", 1)[1]
        on_close = close_body.split("void DisconnectAndRetry(", 1)[0]
        self.assertIn("ClearPendingSymbolSearch();", on_close)

        poll_body = EA.split("void PollPendingSymbolSearch()", 1)[1]
        poll_search = poll_body.split("bool SendSymbolSearchResult(", 1)[0]
        self.assertIn("BRIDGE_TICK_WORK_SLICE_MS", poll_search)

    def test_reader_supports_bar_range_mode(self):
        on_init = READER.split("int OnInit()", 1)[1].split("void ReadTickPage()", 1)[0]
        self.assertIn("BRIDGE_READER_MODE_RANGE_BARS", on_init)
        self.assertIn("ReadBarRange();", on_init)

    def test_new_window_cancels_stale_pending_history_pages(self):
        send = EA.split("bool SendHistorySnapshot(", 1)[1].split("void ReleaseReaderHandle(", 1)[0]
        self.assertIn("CancelStaleHistoryPages(symbol,timeframe);", send)
        cancel = EA.split("void CancelStaleHistoryPages(", 1)[1].split("void RemovePendingHistoryPage(", 1)[0]
        for token in ("follows_active", "rust-history-page-", "RemovePendingHistoryPage("):
            self.assertIn(token, cancel)


class HistoryServiceSourceGuards(unittest.TestCase):
    def test_history_service_is_a_read_only_service(self):
        self.assertIn("#property service", HISTORY_SERVICE)
        # The service never trades, so it pulls in no trading API and starts no
        # indicator: it reads history with CopyRates and CopyTicksRange itself.
        self.assertNotIn("Trade.mqh", HISTORY_SERVICE)
        self.assertNotIn("iCustom(", HISTORY_SERVICE)
        for name in ("OrderSend", "OrderCheck", "PositionClose", "OrderCalcMargin", "CTrade"):
            self.assertNotRegex(HISTORY_SERVICE, r"\b" + name + r"\b")

    def test_history_service_reads_history_directly(self):
        self.assertRegex(HISTORY_SERVICE, r"\bCopyTicksRange\s*\(")
        self.assertRegex(HISTORY_SERVICE, r"\bCopyRates\s*\(")
        self.assertIn("history_service_version", HISTORY_SERVICE)
        self.assertIn("history_hello", HISTORY_SERVICE)


if __name__ == "__main__":
    unittest.main()
