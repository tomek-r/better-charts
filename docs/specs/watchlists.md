# Watchlists

Status: in progress. The owner asked for the feature and settled the placement on 2027-01-01.

A panel of symbols with live prices, modelled on TradingView's watchlist. A trader keeps several lists, and every
list belongs to one trading account: the broker server and the account number. Another account shows its own lists.

## Success criteria

- The side strip opens a **Watchlist** panel, also while the trade panel is open. It shows the lists of the connected account only, and names that
  account (number, name, broker server) in the list menu.
- Lists can be created, renamed, copied, cleared, switched and deleted. An account without a list starts with an
  empty one named "Watchlist". The last list stays.
- Symbols are added through the app's symbol search and removed with the row's × or Delete. A list holds a symbol
  once. Symbols and sections are reordered by mouse and by keyboard.
- Sections group symbols under a heading that folds. A section title is used once per list. Moving a section takes its
  symbols along; symbols above the first section stay on top. Removing a section keeps its symbols. A section that
  receives a symbol while folded opens, so nothing disappears from view.
- Every row shows the last price, the change and the change in percent since the previous daily close, live, and
  whether the symbol's market is open. A value MT5 has not delivered is shown as missing, never as zero.
- A click on a row opens the symbol on the active chart. The row of the active chart's symbol is highlighted.
- Lists survive a restart. They are readable while MT5 is offline, for the account shown last.
- Switching account swaps the lists at once; no row or price of the previous account stays.
- Opening, closing and switching lists many times leaves no listener, timer or price request behind.

## Design, from TradingView's panel

| Part | Rule |
| --- | --- |
| Header | List name with an arrow (opens the list menu), then "Add symbol" and "Settings" (columns). |
| Columns | Symbol, Last, Chg, Chg%. A click on a heading sorts, a second reverses, a third returns to the own order. |
| Row | 31 px high, 14 px text, thin line below, numbers right-aligned with equal digit widths. |
| Colours | The app's own rising and falling tokens, and a minus sign, so colour is not the only cue. |
| Market dot | The legend's dot and wording: open, closed, unknown. It sits on the letter badge, so names stay readable. |
| Icon | A round letter badge. MT5 provides no logos. |
| Empty list | One sentence and an "Add symbol" button. |

Not in this version: coloured flags, logos, the advanced view, import and export, alerts, sharing between accounts.

## Placement (owner, 2027-01-01)

- There are two places. The trade panel has its own. The watchlist and the object tree share the other: opening one
  closes the other. Either of them can be open beside the trade panel.
- The header of the shared place is a drag handle. It docks at the left edge of the chart, or on the right side, before
  or after the trade panel. A line shows where it will land; Escape cancels the drag.
- The panel's menu offers the same moves, so the keyboard can do them too.
- The shared place has a width of its own, set by dragging its edge. Place and width apply to both of its panels and
  survive a restart, as does which panels are open. They are kept on this device.
- The chart keeps its minimum width. In a window too narrow for both places, the shared one lies over the chart, as side
  panels do today.

## Storage

The app database `better-charts.sqlite3` gets one additive migration:

- `watchlists`: id, account key (`login@server`, the key drawings already use), name, position, active flag.
- `watchlist_entries`: list id, position, and either a symbol or a section title with its folded flag.

The account **name** is display only. It can change and is not unique, so it is never part of the key.

Commands: `load_watchlists`, `create_watchlist`, `rename_watchlist`, `activate_watchlist`, `delete_watchlist`,
`save_watchlist_entries`. Each takes the account key and refuses a list of another account. Rust validates names,
titles and symbols; an unreadable database is an error and never an empty list.

## Prices

Today the EA sends prices only for symbols with an open chart, at most eight. The watchlist gets a feed of its own,
so it can neither use up chart places nor change what a chart or an order sees.

- **Wire, additive.** New EA capability `watch_quotes`. The host sends `watch_quotes_request` with the full list of
  symbols, and the latest list replaces the one before; an empty list stops the feed. The EA answers with
  `watch_quotes` frames holding only the symbols whose price or market state changed, and names symbols the
  terminal does not have.
- **Order safety.** The EA polls watched symbols last in a timer turn, in a time slice like the background charts',
  after waiting order commands and the active chart. Watch prices are display only. The order ticket, risk preview
  and dispatch gates never read them.
- **Cost.** Only the shown list is watched, and only while the panel is open.
- **Market Watch.** MT5 gives prices only for symbols in its Market Watch, so a watched symbol is added there, as a
  chart's symbol is today. It is not removed again, because the user may have put it there.
- **Previous daily close.** The history reader serves it as a two-bar D1 page, one symbol at a time, and only while no
  chart waits for history. It answers at once when MT5 still has to build the series (`wait_ms: 0`, reader 1.009), and
  the backend asks again later, because the reader's usual wait of up to 60 s would hold up the charts. The EA must
  not read it: a daily series MT5 still has to build would block the thread that sends orders. It is read again when
  the broker's day changes.
- Change and percent are computed in Rust from decimal strings. "Last" is the last price for symbols MT5 charts by
  last price and the bid for all others, the same rule the chart follows.

Needs a new EA version, so the setup guide asks for the update as usual.

## Build order

1. [x] `watchlist-store`: migration, store, commands. Check: Rust tests, including account separation and migration
   of an existing file.
2. [x] `watchlist-panel`: the two places, the panel, list menu, rows without prices, adding, removing, opening a
   symbol. Check: unit and E2E tests, account switch, leak test.
3. [x] `watchlist-docking`: moving the panel left and right by its header or the menu, its own width. Check: unit and
   E2E tests in wide and narrow windows.
4. [x] `watchlist-order`: sections that fold, drag and keyboard reordering. Check: unit and E2E tests.
5. [x] `watch-quotes`: protocol, Rust, EA, mock, docs, and the account name for the list menu. Check: full Rust gate,
   mock self-test; the MetaEditor compile is still open.
6. [x] `watchlist-daily-change`: previous close from the history reader and the change in the backend. Check: full Rust
   gate, mock self-test; the MetaEditor compile is still open.
7. [x] `watchlist-prices`: market dot in the rows, the price columns and sorting by a column. Check: unit and E2E tests,
   leak test; the check on a demo account is still open.

Each step is one commit that passes the full hook.

## Boundaries

- Always: account key on every read and write; decimal strings for prices; a failing test first.
- Ask first: any change to the order path, a new dependency.
- Never: watch prices as order inputs; lists of one account shown to another.

## Open question

Should a list be copyable to another account? Brokers name symbols differently, so this version leaves it out.
