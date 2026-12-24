# Chrome RAM Saver & Monitor

Milestone 2 adds automatic and manual tab discarding to the Manifest V3
monitor. No build, dependencies, or network service is required. Automatic
discarding starts when you load the extension, even if the popup stays closed.

1. Open `chrome://extensions` in Chrome and switch on **Developer mode**.
2. Choose **Load unpacked** and select the `extension/` folder containing `manifest.json`.
3. Open **Chrome RAM Saver & Monitor** from the Extensions menu. Select a state
   next to the chart to filter the list; select it again to show all tabs.

The popup listens for changes while open. **Focused** is the selected tab in
each window. **Using RAM** means a background tab has not been discarded.
**RAM Freed** means Chrome reports the tab as discarded. These are states,
not measured memory usage. **Active Extensions** includes all enabled
extensions, including this one, regardless of whether their workers are awake.
Only local icons are used; remote favicons fall back to initials.

## Freezing tabs

- Choose **Auto-freeze after**: 1, 2 (default), 5, or 10 minutes. Changing
  the delay starts a fresh countdown on all eligible tabs. The choice is
  kept in `chrome.storage.local` as `freezeDelay` in minutes.
- **Timer Active** marks a background tab with a pending alarm. It still
  counts under **Using RAM**. Returning to it cancels its timer without
  resetting other tabs' deadlines. Chrome can deliver alarms late after sleep.
- **Freeze Background Tabs Now** skips the delay across all windows but
  uses the same safety checks. The tab stays in the tab strip and reloads
  when selected. **Save unfinished work first**: a reload may lose unsaved
  page state. Pin tabs you want to keep loaded.
- Only inactive HTTP(S) and file tabs are candidates. Active, discarded,
  pinned, audible, navigating (`pendingUrl`), internal and non-discardable
  tabs are skipped. Media protection uses Chrome's `audible` flag; silent
  video isn't detected. This milestone has no domain whitelist.

The service worker uses one-shot `chrome.alarms` named `tab_freeze_<tabId>`.
It rechecks each tab before discard and reconciles timers on startup and
installation. It stores no titles, URLs, or history. Chrome limits the number
of active alarms per extension; tabs without an alarm have no countdown.

## Development

- `node tools/preview.mjs` (Node 22+) serves a local **sample-data** preview
  at `http://127.0.0.1:43173`. The controls simulate freezing sample tabs
  only. Reload the preview to reset them.
- `node --test tests/background.test.mjs` exercises the worker with simulated
  Chrome events, including worker restarts, late alarms, and closing tabs.
- For an end-to-end check, use a disposable Chrome profile. Open several web
  tabs, pin one, choose 1 minute and close the popup. Reopen it after the
  alarm fires. The active and pinned tabs should be loaded and the other
  eligible tabs should show **RAM Freed**.
- `python3 tools/icons.py` regenerates all three PNGs using the standard library.
- Only `extension/` is loaded into Chrome. After editing it, click **Reload**
  on the extension card and reopen the popup.
