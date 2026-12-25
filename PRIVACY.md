# Privacy policy — RAM Saver & Monitor

Applies to version 1.3.0, including the local build named Chrome RAM Saver & Monitor.

RAM Saver & Monitor processes browser information on your device to display
tab states, protect sites you choose, and discard eligible inactive tabs.
No account is required.

## What the extension accesses

- **Tabs and browsing activity.** The extension reads open tab IDs, titles,
  URLs, icon information, and status flags such as active, pinned, audible
  and discarded. It uses these to display the monitor, identify protected
  sites and decide which tabs can be discarded. It does not read passwords,
  cookies or your browser history database.
- **Form fields, if you turn that rule on.** After you grant optional site
  access, the extension can check whether a page field differs from its
  starting value. It uses that yes-or-no result to keep the tab loaded. It
  does not save or transmit the typed text.
- **Your choices.** The extension uses the delay, domain whitelist, regex
  rules, schedule, battery rule and window profiles you choose. If you enter
  a website URL for the keep-loaded list, only its hostname is saved. A
  regex rule stores the pattern you typed.

## What stays on the device

The extension stores your selected delay, whitelisted hostnames, pause state,
theme, Pro rules, window profiles and saved workspaces in
`chrome.storage.local`. A workspace keeps the URLs and titles of the tabs you
asked it to save. The delay, site list, minimum tab count, per-site delays,
regex rules, schedule, battery rule and profiles are also saved in
`chrome.storage.sync` when Chrome sync is available, so they can follow your
signed-in Chrome profile. Workspaces stay on this device. Aside from saved
workspaces, the extension does not keep tab titles, full URLs or browsing
history. On a managed Chrome install, the organization can supply an admin
site list and locked settings through Chrome’s managed storage.

Browser-managed alarms contain a tab ID and a scheduled time. They are
one-shot timers, cleared when a tab is closed or becomes ineligible, and
reconciled when the browser starts.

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

Settings remain in your browser profile until you change them or uninstall
the extension. Use **Sites** to view or remove protected domains, or the
delay menu to change when tabs sleep. Disable the extension to stop its
scheduled actions. Removing the extension through `chrome://extensions`
clears its local extension data. Chrome may also keep synced settings with
your Google account until you remove them there. There is no developer-side
copy to delete.

For questions, use the developer contact on the extension's Chrome Web Store
listing.
