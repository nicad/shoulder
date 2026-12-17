# Feature: window and tab selection

Status: proposal, nothing implemented.

## Goal

- List windows and tabs, with window names.
- Pick a tab to share, by partial match or interactively.
- Share a whole window, named by its window name or by a tab in it.

## Recommendation

- Keep DevTools (CDP) as the way to find and share tabs. It already gives each tab's window id.
- On macOS, get window names from Chrome's AppleScript `given name`, joined on window id.
- Replace the current 9-item picker with one type-to-filter list, grouped by window. Enter on a tab shares the tab. Enter on a window header shares the window.
- `-tab TEXT` and `-window TEXT` use the same matcher as the picker. One match shares it. Several open the picker, already filtered.
- No extension, no session file parsing, no new Go dependency.

Estimate: 450-600 lines of Go plus tests, sleeping tabs included.

## UX

### Command line

```sh
shoulder browser -list                # windows and tabs, then exit
shoulder browser -tab "pull 1234"     # one tab, by title or URL
shoulder browser -window research     # a window, by its name or a tab in it
shoulder browser -tabs choose         # go to the picker
```

- `-tab`, `-window` and `-tabs` are mutually exclusive.
- They work for Safari too. Safari windows have no user-given names, so there `-window` matches tabs only.
- `shoulder ls` keeps listing sessions.

`-list` output:

```
Research: AI  (2 tabs)
  • Attention Is Not Enough — https://arxiv.org/abs/2401.00001
    Show HN: … — https://news.ycombinator.com/item?id=1
(unnamed: Mammoth Mountain)  (1 tab)
  • Mammoth Mountain — https://mammothmountain.com/
```

`•` is the selected tab of its window, as in today's picker.

### Matching

- Split the text on spaces. Every term must appear, ignoring case, in any order.
- `-tab` looks at title and URL. An exact title wins over partial matches.
- `-window` tries window names first (exact, then partial). Only if none match does it look at tabs, and it takes the windows they are in.
- Several matches: open the picker with the text as its filter. With `-y`, fail and print the matches.
- No match: fail and say which profile was searched. If the name exists in another profile's window, suggest `-profile`.

Why not true fuzzy matching (letters in order with gaps): with hundreds of tabs and long URLs, short queries match almost everything. Terms are predictable, and behave the same in a flag and in the picker.

### Picker

```
shoulder · session brave-otter · Chrome (Work)

Which tab or window should the agent see?
> arxiv█                                         2 of 412 tabs

  Research: AI — whole window, 31 tabs
▸   • Attention Is Not Enough — https://arxiv.org/abs/2401.00001
  Reading list — whole window, 12 tabs
      Scaling laws — https://arxiv.org/abs/2001.08361

[↑↓] move   [enter] share   [esc] back
```

- Typing filters window names, titles and URLs.
- A window header stays visible when any of its tabs match. So "the window that has this tab" is: type the tab, press ↑, press enter.
- The header always shows the window's full tab count, not the filtered count. You see how much you are sharing.
- The list scrolls. Today it stops at 9 and prints "and N more".
- Esc clears the filter, then goes back. Ctrl-C goes back.

Behaviour change: the `[1]`-`[9]`, `[n]` and `[a]` keys go away in this picker, because letters and digits now filter. "New tab" and "all tabs" stay on the first screen under `[a]`. Going back keeps the Chrome connection, so there is no second Allow click.

### First screen

`[a]` gets a fourth value, `choose…`. With `-tab` or `-window` it shows the query instead, e.g. `window "research"`.

### What sharing a window means

- Every shareable tab in it now. Chrome's own pages (`chrome://…`) stay excluded.
- Tabs opened in that window later join, as `-tabs all` already does for the profile.
- A tab dragged out stays shared. A tab dragged in is not added in v1: CDP sends no event for it.
- The agent's own new tabs are shared, but Chrome may open them in another window. CDP cannot choose the window.

## Where window names come from

CDP has no window name. `Browser.getWindowForTarget` returns only an id and bounds.

| Source | For | Against |
|---|---|---|
| **AppleScript `given name`** | Live. Documented in Chrome's scripting dictionary. Also gives front-to-back order. About 20 lines, using the `osascript` pattern in `safari.go` | macOS only. One Automation permission prompt |
| Session files (ChromeWinTab parser) | Works on Linux. No permission prompt | Being encrypted, see below. Private format. Lags by seconds. About 200 lines |
| Extension + native host (tabctl) | Live tabs and events | Extensions cannot read window names either. Install and Developer mode needed |

**Measured** on a real profile with `plans/poc_chrome_windows.js`: 73 windows (44 named) and 2026 tabs read in 214 ms, titles and URLs included.

**The window ids match.** Checked in Chromium source at tag 159.0.8154.107 (installed here: 159.0.8154.108). CDP `windowId` and AppleScript window `id` both return `GetSessionID().id()`. The join is exact, with no guessing by title. Confirmed on a running test Chrome with two windows, one named: same ids, right name.

**Session files are a dead end.** Chromium has a feature, `kEncryptSessionStorage`, on by default:

- Version 159 writes both clear and encrypted files, and reads the clear one.
- Chromium main already reads the encrypted one first.
- The next stage defined in the code writes only encrypted files.

This also affects ChromeWinTab: its parser accepts versions 1 and 3, and encrypted files are version 5.

On Linux there are no names. Windows show as `(unnamed: <active tab title>)`, and `-window` still works through tab matching.

**A window name API is coming, but for extensions.** [Chromium issue 40174035](https://issues.chromium.org/issues/40174035), CL 8619106, adds `title` to `chrome.windows`:

- Not merged, and on hold. An extensions reviewer voted -1 on 2026-12-02, and the author marked it work in progress.
- Two blockers: agreement with other browser vendors (W3C WebExtensions group), and a new permission instead of `tabs`. The author has since filed the [W3C proposal](https://github.com/w3c/webextensions/issues/1218).
- shoulder uses DevTools, so it would need an extension to read it. It fits tabctl, which already plans one.
- The CL touches no DevTools code. It would help shoulder only if DevTools got the same field, e.g. in `Browser.getWindowForTarget`.

## Other picker options considered

| Option | Verdict |
|---|---|
| **Extend our picker** | Chosen. Reuses `screen` and `readKeys`. Can show windows as selectable rows |
| Run `fzf` | Not always installed, so we would need our own picker as well |
| Go finder library or bubbletea | New dependency and a second terminal input loop. Grouped headers fit poorly |
| Numbered list | Does not scale past a few dozen tabs |
| Point in Chrome: share the front window's tab | Good, and nearly free once we have AppleScript. See Follow-up |

## Implementation

### 1. Data: `browser.go`, `chrome.go`, `safari.go`

- Add to `candidate`: `Index` (place in the window), `WindowName`, `WindowOrder` (front to back).
- `chromeBrowser.candidates` already reads the index and window id. Keep its sort order: `shareAll` relies on the active tab being first to make it current. The picker sorts its own copy.
- Add `chromeWindows(ctx, pid)`: one JXA script that returns id, name, mode, order, active tab and tabs for every window.
  - Address Chrome by process id through ScriptingBridge (`SBApplication.applicationWithProcessIdentifier`, usable from JXA). Tested: it reached the right Chrome with two running. JXA's own `Application(pid)` did not, it reached the other one.
  - `chromeRunning` already parses the pid from `SingletonLock`; split that out.
  - Read tab titles and URLs in bulk, not per tab. The 214 ms measurement used JXA's `app.windows.tabs.title()`; the ScriptingBridge equivalent is still to be timed.
  - Read window ids before and after. If they changed, retry once, so names cannot land on the wrong window.
  - Skip incognito windows.
  - Make the runner a variable, like `safariOSA`, so tests can replace it.
- Ask for names only when the list will be shown or `-window` is used. Plain "the tab you're on" with one window must not trigger a new macOS prompt.
- If names fail (permission denied, timeout), go on without them and show one line saying why.

### 2. Sharing a window: `browser.go`, `chrome.go`, `safari.go`

- Add `shareWindow(ctx, window int)` to `sharer`. Turn the loop in `shareAll` into a helper that both use.
- Chrome: store the shared window id. In `targetLocked`, a new tab in the profile goes to `shareNewTab`, which checks `GetWindowForTarget` first. Retry briefly on "Browser window not found", since the event can arrive before the tab is in the window.
- `shareTab`: let a known opener replace an empty `openedBy`. Otherwise a popup can race with the new-tab path, be recorded as the person's own tab, and the agent could not close it.
- Safari: the existing re-scan in `tabs()` gets a window filter.
- `startBrowser`: add `tabs=choose` (always return the list) and `tabs=window&window=ID`.

### 3. Matching and flags: new `pick.go`, `main.go`

- `matchTabs(cands, query)` and `matchWindows(cands, query)`: pure functions.
- Matching runs in the client. `connectBrowser` asks for `tabs=choose`, matches, then posts `pick` or `window` with an id. The server only ever handles ids.
- Add the `-list`, `-tab` and `-window` flags.
- `-list` with Chrome on macOS uses `chromeWindows` alone: no DevTools connection, so no Allow click. It covers all profiles, and cannot say which profile a window belongs to.
- `-list` with Chrome on Linux has to connect, so Chrome asks to Allow.

### 4. Picker: `browserui.go`

- Rewrite `pickTab` as above. Return a mode (`pick` or `window`) and an id.
- Parse arrow keys. `isBack` treats any byte 27 as Esc, and arrows start with 27.
- Cut lines by display width. `fit` counts runes, so CJK and emoji titles wrap. `charmbracelet/x/ansi` is already a dependency and has `Truncate`.
- Strip control characters from titles before drawing or printing. They come from web pages and could carry escape codes.
- `drawBrowserScreen`: cap the shared tab list and print "and N more". A 40-tab window would push the rest off the screen.

### 5. Text: `guide.go`, `README.md`

- `browserGuide` says "They shared one tab with you" unless `AllTabs`. Add the window case, e.g. `They shared one window ("Research: AI") with you`.
- Document the flags, and the Automation prompt.

## Main problem: sleeping tabs

Sharing a window attaches to each tab in turn. Measured with `pageOf` and `shareTab` on a test Chrome, 2026-12-16:

| | `pageOf` | `shareTab` |
|---|---|---|
| 40 awake tabs | under 1ms each | 6ms each, 21ms at most |
| Discarded tabs (Memory Saver) | about 1ms each | no answer: 15s timeout on 6 of 7 |
| Restored, not loaded yet | about 1ms each | no answer: 15s timeout on 6 of 6 |

- 12 sleeping tabs use up the 3 minute limit of the whole call, and sharing fails.
- **`-tabs all` has this problem today**: it uses the same loop.
- Skipping sleeping tabs is not enough. In a big profile most tabs are asleep, so most of a shared window would be missing.

Proposed:

- Attach to many tabs at once, with a limit of about 1s each. Awake tabs need 21ms at most.
- A tab that does not answer is still shared, marked `asleep` in `state`, with its title and URL. DevTools lists those without attaching.
- It is woken on first use by the agent, with `Page.reload`, then attached.

Ways to wake a discarded tab, measured:

| Call | Wakes it | Comes to the front |
|---|---|---|
| **`Page.reload`** | yes, history kept | no |
| `Page.navigate` to its URL | yes, adds a history entry | no |
| `Target.activateTarget` | yes | yes |
| `Runtime.evaluate`, `Page.enable` | no, never answers | no |
| `Page.captureScreenshot` | no, fails at once | no |
| `Page.setWebLifecycleState`, `Page.getNavigationHistory` | no, but answers | no |

**Never reload a tab that is only busy.** A hung page, or one with a dialog open, does not answer either, and reloading it could lose what the person typed. Try attaching again first. `Page.captureScreenshot` may tell them apart: it fails at once on a sleeping tab. Check what it does on a hung page before relying on it. When unsure, do not reload: tell the agent to ask the person to click the tab.

## Order of work

1. Experiments. Done: AppleScript speed, listing speed (300 tabs in 27ms with `candidates`, so no need to parallelize), attaching to sleeping tabs. Also done: waking a tab, and the window id match on a live Chrome.
2. Data and names, then `-list`. Useful alone.
3. Matcher, picker, `-tab`.
4. Sleeping tabs. Also fixes `-tabs all`.
5. `shareWindow`, `-window`.
6. Guide and README.

## Tests

- Matcher: table tests. Several terms, exact beats partial, window name beats tab, several matches, no match.
- Picker: a pure function for state plus key, and one for drawing. Arrows, Esc, scrolling, window header selection.
- Chrome, with the existing headless setup and a fake names runner that returns the real window ids:
  - Share one of two windows. The other window's tabs are not in `state`.
  - A tab opened later in the shared window joins. One opened in the other window does not.
  - The agent can close a popup opened in a shared window.
- `TestChromeHandsOff` for a shared window: no tab closed, one connection.
- Safari: extend the fake for `shareWindow`.
- Manual: the Automation prompt, allowed and denied.

## Follow-up, not included

- **Better "the tab you're on".** With several windows open, shoulder asks today because CDP does not say which is in front. AppleScript does, so it could just share that tab. Small change, but existing users would get the Automation prompt.
- Picking several separate tabs.
- Sharing a Chrome tab group. CDP gives the group id, not its name.
- Adding tabs dragged into a shared window.

## Not verified

- ScriptingBridge speed with many windows.
- Telling a sleeping tab from a hung one.
- Waking was tested on discarded tabs, not on restored ones that never loaded.
