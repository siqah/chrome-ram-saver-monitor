# Privacy policy — RAM Saver & Monitor

Applies to version 1.0.0, including the local build named Chrome RAM Saver & Monitor.

RAM Saver & Monitor processes browser information on your device to display
tab states and enabled extensions, protect sites you choose, and discard
eligible inactive tabs. No account is required.

## What the extension accesses

- **Tabs and browsing activity.** The extension reads open tab IDs, titles,
  URLs, icon information, and status flags such as active, pinned, audible
  and discarded. It uses these to display the monitor, identify protected
  sites and decide which tabs can be discarded. It does not read page
  contents, form fields, passwords, cookies or your browser history database.
- **Installed extensions.** While the popup is open, the extension reads the
  browser's installed-item list to display enabled extensions, their names,
  local icons and count. It does not modify other extensions.
- **Your choices.** The extension uses the delay and domain whitelist you
  choose to manage automatic and manual discards. If you enter a website
  URL, only its hostname is saved.

## What stays on the device

The extension stores your selected delay, whitelisted hostnames and cumulative
estimated RAM savings in `chrome.storage.local`. The estimate adds 150 MB
for each successful discard by the extension. It is not a log of sites or
individual tabs. The extension does not save tab titles, full URLs, browsing
history or a list of installed extensions.

Browser-managed alarms contain a tab ID and a scheduled time. They are
one-shot timers, cleared when a tab is closed or becomes ineligible, and
reconciled when the browser starts. The extension does not use cloud sync.

## Sharing and limited use

The extension does not send this information to the developer or third
parties. It does not sell, rent, share or use your data for advertising,
tracking, credit decisions or any purpose unrelated to the features above.
It contains no analytics services or remote code. When you reopen a discarded
tab, the browser may reload the website normally; the website's own privacy
practices still apply.

RAM Saver & Monitor's use of information received from browser APIs adheres
to the Chrome Web Store User Data Policy, including its Limited Use
requirements. See the [Chrome Web Store User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).

## Your controls and retention

Settings and the estimate remain in your browser profile until you change
them or uninstall the extension. Use **Manage** to view or remove protected
domains, **Reset** to clear the estimate, or **Auto-freeze after** to change
the delay. Disable the extension to stop its scheduled actions. Removing
the extension through `chrome://extensions` clears its local extension data.
There is no developer-side copy to delete.

For questions, use the developer contact on the extension's Chrome Web Store
listing.
