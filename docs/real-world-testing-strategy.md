# Real-World Testing Strategy

## Why the unit suite misses day-to-day bugs

The ~50 Mocha + jsdom test files test parser/serializer logic well, but jsdom has no layout,
no click hit-testing, no native `contenteditable` editing and no VS Code around it. A jsdom
test only covers the caret positions, message orders and documents its author thought of.

The bugs users actually hit live in exactly those gaps:

| Reported bug | Real cause | Why jsdom couldn't see it |
| --- | --- | --- |
| First click on the last line of a long checklist jumps the caret to the start | Every editor (re)activation (`onDidChangeViewState`) made the host send `clearAiDiff`, which **always** re-rendered the whole document, destroying the selection | Needs VS Code's real focus/visibility events |
| Empty checkbox at the end of `long_checklist.md` can't be deleted | The task list directly follows a table; the "don't merge into a widget" Backspace guard ran first and swallowed the key. Clicking left of the item also put the caret *on the `<ul>`*, which the checkbox handler ignored | Needs Chromium's real caret placement and a real-world document shape |

### What the new suite found beyond the two reports

All fixed, each pinned by a fast test in `test/realWorldRegressions.test.ts` or
`test/corpusRoundtrip.test.ts`:

| Finding | Found by | Fix |
| --- | --- | --- |
| Backspace at the start of a quote was a silent no-op (quotes are editable islands) | invariant "Backspace makes progress" | Backspace at the start un-quotes it (paragraphs and lists move out) |
| Typing anywhere rewrote `___`/`***` horizontal rules to `---` | invariant "edits are local" | parser keeps the marker, serializer writes it back |
| Typing anywhere re-indented bullets nested under `1.` from 3 to 2 spaces, which un-nests them in standard Markdown (GitHub, agents) | invariant "edits are local" (`gen-mixed.md`) | items keep their written indentation while still at the same depth; new nesting under `N.` uses the marker width |
| Tab-indented lists were rewritten with spaces on the first edit | corpus round trip | same indentation preservation |
| Ordered lists starting at e.g. `10.` were renumbered from 1 | corpus round trip | `<ol start>` preserved |
| An empty bullet/numbered item (`- `, `2. `, e.g. after pressing Enter twice) split the list into list / paragraph / list on the next save | fuzzer, seed 505, shrunk 25 → 6 steps | empty `-` / `N.` items are list items (as in CommonMark) |
| Blank lines between list items ("loose" lists) were deleted on the first edit | invariant "edits are local" (`markdown-parser-breaker.md`) | blank lines before items are preserved |

## What we built: tests that drive the real, installed VS Code

```
                ┌───────────────────────────────────────────┐
  test/e2e      │ Real VS Code (your install, throwaway     │  reported bugs, lifecycle,
                │ profile) driven by Playwright over CDP    │  corpus invariants, fuzzing
                ├───────────────────────────────────────────┤
  test/*.test   │ jsdom unit tests                          │  fast logic checks, incl.
                │                                           │  realWorldRegressions.test.ts
                └───────────────────────────────────────────┘
       test/corpus/*.md + generated stress docs (+ $CORPUS_DIR) feed the e2e layer
```

A separate "fake host in plain Chrome" layer was planned but dropped: real VS Code proved
fast enough (open a 1000-item checklist in ~0.4 s, ~1 s per scenario), and only real VS Code
reproduces the focus/visibility timing that caused the caret jump.

### How the driver works (`test/e2e/vscodeDriver.ts`)

- Launches the installed VS Code (`VSCODE_PATH` to override) with a **throwaway
  `--user-data-dir` and `--extensions-dir`**; your own profile, settings and windows are
  never touched. The repo is loaded via `--extensionDevelopmentPath` (needs `npm run compile`).
- **Renderer** (workbench + editor webviews): Playwright `connectOverCDP` on
  `--remote-debugging-port`. Clicks and keys are real Chromium input. Focus emulation is
  on, so tests work while other apps are in front.
- **Workbench commands** (open with the Agent Cowork editor, split, close, read the
  in-memory document, dirty state) run **inside the extension host** through the Node
  inspector (`--inspect-extensions`). The extension exposes `vscode` on
  `globalThis.__agentCoworkE2E` only when launched with `AGENT_COWORK_E2E=1`.
  Keyboard shortcuts proved unreliable because editor webviews swallow them.
- Editor frames are identified by `data-cowork-file` on the webview's `<html>`.
- Probes: `caret()` (source line, block type, anchor element), `lines()` (every block and
  list item with kind, depth, empty, after-widget), `watchRebuilds()` (counts full
  re-renders via a MutationObserver), webview console errors.

Pitfalls the driver handles (each one cost a debugging round):

| Pitfall | Handling |
| --- | --- |
| Agent Cowork's Welcome page covers the editor in a fresh profile | `agentCowork.showWelcomeOnStartup: false` |
| Closing a dirty editor opens a modal "Save changes?" that hangs everything | `saveAll` before closing; host calls time out after 20 s |
| A list block shares `data-start-line` with its first item | Click targets prefer `li[data-line]` |
| A plain list item's text range includes its nested list | Click range ends before the nested list |
| Editor groups re-layout right after split/open | Wait for a stable frame box before clicking |
| Right after an editor becomes visible, Chromium can route the first click to the outer `<iframe>` (click lost) | Hover until the editor document receives `mousemove`, then click. Real users can hit this too, but the extension can't fix it |
| tsx injects `__name()` into functions passed to `evaluate()` | Driver defines `window.__name` in each frame |
| A parent list item can be taller than the viewport; `scrollIntoView` on it hides its own line | Scroll by the line's own text rect; refuse click points outside the frame |
| Quotes/tables are widget boxes whose first rect is the delete button | Aim at the editable content inside the widget |
| Edits are debounced 250 ms, then applied by the host asynchronously | `settle()` waits until the document stops changing before comparing |
| The "Markdown" button only enters raw mode; "formatted view" is a separate button | Tests use both buttons and assert the mode |
| VS Code occasionally drops its window during long runs | `ensureAlive()` before every test reattaches or relaunches, and reports it |

## Test suites

| Command | What | Typical time |
| --- | --- | --- |
| `npm test` | jsdom unit tests, incl. `realWorldRegressions.test.ts` and `corpusRoundtrip.test.ts` (every corpus file must survive parse → serialize byte-identically) | 5 s |
| `npm run test:e2e:bugs` | Reported bugs + VS Code lifecycle (autosave echo, outside edits, raw mode, same file in two groups) | 1 min |
| `npm run test:e2e:corpus` | Invariant matrix over every corpus document | ~15 min |
| `npm run test:e2e:fuzz` | Saved regressions + random sessions on fixed seeds | ~5 min |
| `npm run test:e2e` | Everything above in real VS Code | ~20 min |

### Corpus

- `test/corpus/*.md`: real files from daily use (with private details removed).
  **Drop any file that misbehaves in here** and it is covered by every invariant.
- `test/e2e/generatedCorpus.ts`: 1000-item nested checklist, every block type next to
  widgets, trailing blank lines, CRLF.
- `CORPUS_DIR=~/notes npm run test:e2e:corpus` runs the matrix read-only over any folder
  (e.g. the machine where a bug shows up) without committing those files.

### Invariants (`test/e2e/invariants.e2e.ts`)

For each document, a varied sample of lines (first/middle/last, each block kind, empty
tasks, items right after a widget, the deepest item) gets real clicks at the start, the end
and right of the text. Then:

1. **Click lands where clicked**: the caret's source line is the clicked line, and it never
   rests directly on a `<ul>`/`<ol>` (typing there would land outside the item).
2. **Clicking never edits**: the document is byte-identical, not dirty, never re-rendered.
3. **Edits are local and reversible**: typing one character changes only that line;
   Backspace restores the document exactly.
4. **Empty checkboxes are deletable**: Backspace on any empty task removes the checkbox.
5. **Backspace makes progress**: at the start of a line it changes the document or moves
   the caret (only a widget directly in front may block it).
6. **No webview console errors.**
7. **Performance budget**: open 1000-item checklist < 6 s; keystroke → document < 1.5 s.

### Random sessions (`test/e2e/fuzz.ts`, `fuzz.e2e.ts`)

Seeded sessions of clicks, typing, Backspace/Delete/Enter/arrows/Tab, checkbox toggles,
undo, tab switches and raw-mode round trips. After every step: click lands on the line, no
re-render on click/tab switch, clicks/tab switches/raw round trips never edit, typing reaches
the document, edits stay local, no webview errors.

A failure is **shrunk** to the shortest action list that still breaks the same invariant
and printed. `FUZZ_SAVE=1` stores it in `test/e2e/regressions/*.json`; saved regressions
are replayed on every fuzz run. `FUZZ_SEEDS=…`, `FUZZ_STEPS=…`, `FUZZ_MINUTES=30` (nightly).

## Bug → test workflow

1. Put the file that shows the bug into `test/corpus/` (or point `CORPUS_DIR` at it).
2. Run `npm run test:e2e:corpus`. Most "can't click / can't delete / edit changed
   something else" bugs fail an invariant immediately.
3. If not, write a scenario in `test/e2e/reportedBugs.e2e.ts` using the driver (open,
   split, click line N, press keys), see it fail, then fix.
4. Pin the logic with a fast jsdom test in `test/realWorldRegressions.test.ts`.

## Not done yet

- **Record mode for field bugs**: a hidden setting that logs gestures (line + offset, not
  coordinates) and host messages into a trace that `fuzz.ts` can replay. The action format
  in `fuzz.ts` is already that trace format.
- **CI**: the e2e suite needs a desktop session (macOS runner, or Linux + `xvfb-run`) and a
  VS Code download (`@vscode/test-electron` can provide `VSCODE_PATH`).
