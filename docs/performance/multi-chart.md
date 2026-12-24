# Eight charts at once

Measured on 2026-12-24 at `cf7b6f73`: the Playwright bundle with the Tauri stub in headless Chromium on
Linux, a 1920 by 1080 window, layout `rows-4-4`, eight symbols on M5 with 2000 generated bars each and no
indicators. A probe counted, per animation frame, which panes drew on a canvas, and recorded the time between
frames and every task longer than 50 ms.

| Situation (4 to 5 s each, pointer moves 200 steps) | Median frame, 1 / 8 charts | 99th percentile, 1 / 8 charts | Panes that drew with 8 charts |
|---|---|---|---|
| Idle | 16.7 / 16.7 ms | 16.8 / 16.8 ms | none |
| 20 quotes a second on one symbol | 16.7 / 16.7 ms | 16.8 / 16.8 ms | the pane of that symbol (see below) |
| 20 quotes a second on every symbol | 16.7 / 16.7 ms | 16.8 / 16.8 ms | all, each about as often as one chart alone |
| Pointer over one chart, Crosshair sync on | 16.7 / 16.7 ms | 16.8 / 16.8 ms | all, as the sync asks |
| Dragging one chart while every symbol quotes | 16.7 / 16.7 ms | 16.8 / 16.8 ms | all: the dragged one on its moves, the others on their quotes |

- No pane repaints steadily without new data, so nothing had to be fixed. When only a background chart was
  quoted, the active chart drew in 2 of 300 frames.
- In two runs, eight charts missed frames twice: one frame of 33 ms while all quoted, and one task of 77 ms
  with a 67 ms frame at the pointer's first moves. One chart had none.

Not covered: the packaged app's own web view, a real terminal, charts with several indicators or many drawings,
and tick-built charts.
