# Chrome RAM Saver & Monitor

Milestone 3 adds a domain whitelist and a cumulative RAM savings estimate
to the Manifest V3 monitor. No build, dependencies, or network service is required. Automatic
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
  video isn't detected. Whitelisted sites are also skipped.

The service worker uses one-shot `chrome.alarms` named `tab_freeze_<tabId>`.
It rechecks each tab before discard and reconciles timers on startup and
installation. It stores no titles, full URLs, or history. Chrome limits the number
of active alarms per extension; tabs without an alarm have no countdown.

## Domain whitelist

- Select **Whitelist Current Site** on a web page to protect its hostname and
  subdomains. **Manage** opens the editor: enter a domain or HTTP(S) URL,
  select **Add**, or use the × on a tag to remove it.
- `localhost` and `127.0.0.1` are protected by default. You can remove either
  or both. The `whitelist` array in `chrome.storage.local` survives restarts
  and updates, even when empty.
- The editor strips ports, paths and protocols. Internationalized names use
  the browser's ASCII form (Punycode). `github.com` covers `docs.github.com`
  but not `notgithub.com`. Adding `docs.github.com` does not cover its parent.
- **Protected** tabs are excluded from both timers and manual freezes. Adding
  a domain cancels matching timers. Removing it starts new timers on eligible
  tabs without changing other deadlines. This does not override Chrome's own
  memory management or reload previously discarded tabs.

## Estimated RAM saved

The counter adds **150 MB** per confirmed discard by this extension, whether
automatic or manual. Skips, failures and discards by Chrome itself don't count.
The cumulative estimate is not a measurement of current RAM use. Reopening
a tab doesn't subtract from it. At 1,024 MB it switches to GB. **Reset**
clears only `totalSavedMB` in `chrome.storage.local`, not settings or timers.

## Development

- `node tools/preview.mjs` (Node 22+) serves a local **sample-data** preview
  at `http://127.0.0.1:43173`. The controls simulate freezing sample tabs
  only. Reload the preview to restore the sample tabs. Sample settings and
  savings persist separately from the extension.
- `node --test tests/background.test.mjs` exercises the worker with simulated
  Chrome events, including restarts, late alarms, domain matching and resets.
- For an end-to-end check, use a disposable Chrome profile. Open several web
  tabs on different domains, whitelist one, pin another, choose 1 minute
  and close the popup. After the alarm fires, check that the active, pinned
  and protected tabs stayed loaded. Each eligible tab should show **RAM
  Freed** and contribute 150 MB to the estimate.
- `python3 tools/icons.py` regenerates all three PNGs using the standard library.
- Only `extension/` is loaded into Chrome. After editing it, click **Reload**
  on the extension card and reopen the popup.
