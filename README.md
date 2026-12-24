# Chrome RAM Saver & Monitor

Milestone 1 is a read-only Manifest V3 monitor. No build, installation of
dependencies, or network service is required.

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

This milestone doesn't discard tabs, set alarms, or store browsing data.
The manifest declares `alarms` and `storage` as requested for later milestones.

## Development

- `node tools/preview.mjs` (Node 22+) serves a local **sample-data** preview
  at `http://127.0.0.1:43173`. It does not access your browser's tabs.
- `python3 tools/icons.py` regenerates all three PNGs using the standard library.
- Only `extension/` is loaded into Chrome. After editing it, click **Reload**
  on the extension card and reopen the popup.
