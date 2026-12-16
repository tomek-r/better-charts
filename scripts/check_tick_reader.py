"""Source guards for the MT5 bridge, its tick reader and the history EA.

These checks guard tick loading and trading permissions; they complement MetaEditor
compilation and the native demo probe, and do not start MT5 or place orders.
"""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
READER = (ROOT / "mql5/bridge/Indicators/BetterChartsTickHistoryReader.mq5").read_text(encoding="utf-8")
EA = (ROOT / "mql5/bridge/Experts/BetterChartsBridge.mq5").read_text(encoding="utf-8")
HISTORY_EA = (ROOT / "mql5/bridge/Experts/BetterChartsHistory.mq5").read_text(encoding="utf-8")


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
        # The probe rejects any magic other than BRIDGE_READER_MAGIC (it parses
        # the header through ParseReaderVersion), so the unversioned layout is
        # still refused.
        self.assertNotIn("BRIDGE_READER_MAGIC_LEGACY", EA)

    def test_version_probe_is_bounded_and_never_sleeps(self):
        probe = EA.split("bool RunReaderProbe()", 1)[1].split("int JsonNextValueStart(", 1)[0]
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
        # The retry bookkeeping of the removed history page builder is gone with it.
        self.assertNotIn("StartTickReaderAttempt", EA)
        self.assertNotIn("g_tick_attempt_ms", EA)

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

    def test_ea_serves_no_history(self):
        # EA 1.022 serves only the chart's initial window: a page or tick request
        # that reaches its socket fails closed with a correlated error that names
        # the history service, and the session stays up.
        self.assertIn('#define BRIDGE_EXPERT_VERSION "1.022"', EA)
        self.assertEqual(EA.count('"history is served by the history service"'), 2)
        self.assertIn('SendCorrelatedHistoryError(request_id,"history is served by the history service");', EA)
        # The allowlist keeps the type, so a tick request is answered instead of
        # being silently ignored.
        self.assertIn('"tick_history_request",', EA)
        for name in ("QueueTickHistory", "QueueFootprintHistory", "PollTickHistory",
                     "HandleHistoryPageRequest", "SendHistoryPageFrame", "g_pending_pages",
                     "TickPriceCounter", "g_prefetch_reader", "CancelTickHistory",
                     "FailPendingHistoryPages", "BRIDGE_READER_MAGIC_LEGACY",
                     "BRIDGE_FOOTPRINT_MAX_BARS"):
            self.assertNotIn(name, EA)
        # The hello advertises neither history capability any more, and the
        # hello_ack parsing of them is gone; the EA's own capabilities stay.
        self.assertNotIn(r'\"tick_price_counts\":true', EA)
        self.assertNotIn(r'\"tick_footprint_counts\":true', EA)
        self.assertNotIn("other_symbol_series", EA)
        self.assertIn(r'\"partial_close\":true', EA)
        self.assertIn(r'\"tick_stream\":true', EA)
        self.assertNotIn("tick_price_counts", EA)
        self.assertNotIn("tick_footprint_counts", EA)
        # The chart's initial window is still read through the reader indicator.
        self.assertIn("SendHistorySnapshot(request_id,symbol,timeframe,requested_timeframe,bars);", EA)
        self.assertIn("BRIDGE_INITIAL_HISTORY_SYNC_TIMEOUT_MS", EA)


class HistoryEaSourceGuards(unittest.TestCase):
    def test_history_ea_is_a_read_only_expert(self):
        # The bridge EA opens this program on a chart of its own, so it is an
        # expert with a timer, never a service.
        self.assertNotIn("#property service", HISTORY_EA)
        self.assertIn("void OnTimer()", HISTORY_EA)
        self.assertIn("EventSetMillisecondTimer(BRIDGE_IDLE_MS)", HISTORY_EA)
        self.assertIn("EventKillTimer();", HISTORY_EA)
        # The history EA never trades, so it pulls in no trading API and starts no
        # indicator: it reads history with CopyRates and CopyTicks itself.
        self.assertNotIn("Trade.mqh", HISTORY_EA)
        self.assertNotIn("iCustom(", HISTORY_EA)
        for name in ("OrderSend", "OrderCheck", "PositionClose", "OrderCalcMargin", "CTrade"):
            self.assertNotRegex(HISTORY_EA, r"\b" + name + r"\b")

    def test_history_ea_reads_history_directly(self):
        self.assertRegex(HISTORY_EA, r"\bCopyTicks\s*\(")
        self.assertNotRegex(HISTORY_EA, r"\bCopyTicksRange\s*\(")
        self.assertRegex(HISTORY_EA, r"\bCopyRates\s*\(")
        self.assertIn("history_service_version", HISTORY_EA)
        self.assertIn("history_hello", HISTORY_EA)

    def test_tick_page_reads_one_tick_past_its_bound(self):
        # A page asks MT5 for one tick beyond its own bound and swaps the read
        # buffer in, so paging a range costs max_ticks+1 ticks per page however
        # many ticks the range holds.
        self.assertIn("g_tick_max+1", HISTORY_EA)
        self.assertIn("ArraySwap(g_tick_page,ticks)", HISTORY_EA)

    def test_every_raw_tick_page_prepares_its_payload_first(self):
        # The tick budget and envelope header come from PrepareRawTickPayload,
        # so a raw page sent without it fails on its first tick.
        calls = re.findall(r"\bSendRawTickPage\s*\(\s*\)\s*;", HISTORY_EA)
        self.assertGreaterEqual(len(calls), 1)
        self.assertEqual(HISTORY_EA.count("if(PrepareRawTickPayload()) SendRawTickPage();"), len(calls))

    def test_raw_tick_page_writes_records_without_per_tick_strings(self):
        # The raw page serializes each record straight into the payload buffer.
        # Its first record proves the fast writer against the text writer, and a
        # value the fast decimal path cannot spell exactly takes DoubleToString.
        page = re.search(r"void SendRawTickPage\(\)\n  \{\n(.*?)\n  \}\n", HISTORY_EA, re.S)
        self.assertIsNotNone(page)
        page_body = page.group(1)
        self.assertNotIn("StringFormat", page_body)
        self.assertNotIn("TickJson(", page_body)
        self.assertNotIn("Utf8Bytes(entry", page_body)
        self.assertIn("AppendFastTickRecord(", HISTORY_EA)
        self.assertIn("AppendTextTickRecord(", HISTORY_EA)
        self.assertIn("FastTickEncodingMatches(", HISTORY_EA)
        decimal_text = re.search(r"bool AppendDecimalText\([^\n]*\n  \{\n(.*?)\n  \}\n", HISTORY_EA, re.S)
        self.assertIsNotNone(decimal_text)
        self.assertIn("DoubleToString(", decimal_text.group(1))

    def test_every_delivered_page_logs_its_stage_timings(self):
        # Every delivered page reports how long MT5's read, the serialization and
        # the socket write took, so a slow load names its bottleneck.
        page_log = r'PrintFormat\("BetterChartsHistory (?:history|tick) page delivered:'
        delivered = re.findall(page_log, HISTORY_EA)
        self.assertEqual(len(delivered), 4)
        self.assertEqual(len(delivered), HISTORY_EA.count("PageTimings(send_started_ms)"))
        # One request at a time: the clock starts once per request branch and the
        # read stops once per handler, right before the answer is sent.
        self.assertEqual(HISTORY_EA.count("StartPageClock();"), 2)
        self.assertEqual(HISTORY_EA.count("StopReadClock();"), 3)


if __name__ == "__main__":
    unittest.main()
