# Chrome RAM Saver & Monitor

Version 1.1.0 · Manifest V3 · Chrome 111 or later

Monitor open tabs and enabled extensions, protect important sites and discard
inactive tabs to free memory. The extension runs locally without dependencies,
a build step, analytics or a network service. See [Privacy](PRIVACY.md).

## Load unpacked in Developer mode

**Save your work first.** Automatic discarding starts with a two-minute
delay when the extension is loaded, even if the popup stays closed. Use a
separate profile for testing.

1. Open `chrome://extensions` in Chrome and switch on **Developer mode**.
2. Choose **Load unpacked** and select the `extension/` folder containing `manifest.json`.
   If you downloaded a release ZIP, extract it first and select the folder
   containing `manifest.json`, not the ZIP or the project root.
3. Open **Chrome RAM Saver & Monitor** from the Extensions menu. Select a state
   next to the chart to filter the list; select it again to show all tabs.
4. Use **Reload** on the extension card after changing files. To stop all
   automatic discards by this extension, disable it on `chrome://extensions`.

The popup listens for changes while open. **In front** is the selected tab in
each window. **Still loaded** means a background tab has not been put to sleep.
**Sleeping** means Chrome reports the tab as discarded. These are states,
not measured memory usage. Click a tab row to open that tab. **Enabled
extensions** includes this extension, whether or not its worker is awake.
Only local icons are used; remote favicons fall back to initials. The two
lists scroll independently and share space when both are expanded.

The toolbar badge shows how many tabs are sleeping. **Aa** switches the light
or dark theme. The choice is saved on this computer. Until you pick one, the
popup follows the system theme.

## Freezing tabs

- Turn **Sleep unused tabs** off to stop automatic sleeping. **Pause** holds
  it for 15, 30, or 60 minutes. The delay can be 1, 2, 5, or 10 minutes, or
  a custom value from 1 to 120. Changing the delay starts a fresh countdown.
- **Sleeps in** marks a background tab with a pending alarm. Returning to it
  cancels its timer without resetting other tabs. Chrome can deliver alarms
  late after sleep.
- **Sleep background tabs** skips the delay across all windows.
  **This window** does the same for the current window only. A tab stays in
  the tab strip and reloads when selected. **Save unfinished work first.**
- Only inactive HTTP(S) and file tabs are candidates. Active, discarded,
  pinned, audible, grouped, navigating (`pendingUrl`), internal and
  non-discardable tabs are skipped. Media protection uses Chrome's `audible`
  flag; silent video isn't detected. Sites you keep loaded are also skipped.
- **Close duplicate tabs** closes extra copies of the same exact address.
  It keeps the tab in front, and it leaves pinned or audible copies open.
- Keyboard shortcuts: Alt+Shift+R opens the popup, Alt+Shift+S sleeps
  background tabs, and Alt+Shift+P pauses or resumes automatic sleeping.
  Right-click a page to sleep this tab, wake it, or keep the site loaded.
  A notification appears when tabs are put to sleep.

The service worker uses one-shot `chrome.alarms` named `tab_freeze_<tabId>`.
It rechecks each tab before discard and reconciles timers on startup and
installation. It stores no titles, full URLs, or history. Chrome limits the number
of active alarms per extension; tabs without an alarm have no countdown.

## Domain whitelist

- Select **Keep this site loaded** on a web page to protect its hostname and
  subdomains. **Sites** opens the editor: enter a domain or HTTP(S) URL,
  select **Add**, or use the × on a tag to remove it.
- `localhost` and `127.0.0.1` are kept loaded by default. You can remove either
  or both. The `whitelist` array survives restarts and updates, even when empty.
  The delay, site list, minimum tab count, and per-site delays are also saved
  in `chrome.storage.sync` when Chrome sync is available.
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
a tab doesn't subtract from it. At 1,024 MB it switches to GB. The popup also
shows today's estimate. Daily totals are kept for 14 days in `savingsByDay`.
**Reset** clears the lifetime total and the daily history, not settings or
timers. The popup listens for storage changes, so the total updates even when
an alarm fires while the popup is open.

## Settings page

Open the sliders button in the popup. You can choose a conservative, balanced,
or aggressive preset, set a minimum number of open tabs before automatic
sleeping starts, and give a site its own delay. **Save settings file** and
**Load settings file** export or restore the delay, site list, and per-site
rules. The RAM estimate is not included. **Show this computer’s RAM** asks for
optional `system.memory` access and shows memory used by the whole computer.

## Build the Chrome Web Store ZIP

Run these commands from the project root (Node.js 22+ and Python 3.9+,
standard libraries only; neither is needed to run the extension):

```sh
node --test tests/background.test.mjs tests/memory.test.mjs tests/backup.test.mjs
python3 tests/test_package.py
python3 tools/package.py
```

The packaging script verifies the manifest, icons and archive contents. It
produces two ZIPs. They have the same permissions and functionality:

- **`dist/ram-saver-monitor-1.1.0-store.zip`** — upload this file. Its name,
  toolbar title and popup document title are **RAM Saver & Monitor** to
  avoid using a browser trademark as part of the product name. See Google's
  [branding guidelines](https://developer.chrome.com/docs/webstore/branding).
- **`dist/ram-saver-monitor-1.1.0-local.zip`** — exact unpacked files,
  preserving the name **Chrome RAM Saver & Monitor**. Use this for local testing.

Each ZIP has `manifest.json` at the root alongside the popup, settings page,
worker scripts, and the three PNG icons.
Don't zip the project root, upload a source archive, or include test data,
developer tools, private keys or a CRX. Release ZIPs are generated locally
and are not committed. On Windows, `py -3` can replace `python3`.

### Submission checklist

1. Extract the store ZIP into a fresh folder. Test **Load unpacked** with
   that folder. Don't enable both variants in the same test profile; they
   have separate settings and could compete to discard the same tabs.
2. Review [PRIVACY.md](PRIVACY.md), host its contents at a public HTTPS URL
   that does not require sign-in, and keep the link available to users.
   A local-only extension still requires data-use disclosures. See the
   [User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).
3. In the [Developer Dashboard](https://chrome.google.com/webstore/devconsole),
   create a new item or select your existing item and upload the **store ZIP**.
   For an update, first increase `version` in `extension/manifest.json`,
   rebuild, and use the new version's ZIP. The dashboard derives the
   extension name and short description from that manifest.
4. Provide the listing description, category, language, support contact,
   the 128px icon and at least one **1280×800** or **640×400** screenshot
   without personal data. Use the listing and privacy text below. Enter the
   public policy URL, review all data-use disclosures and certifications,
   and choose the intended distribution settings.
5. Submit for review when ready. Building these files does not upload,
   publish, sign or guarantee acceptance of the listing.

References: [Prepare your extension](https://developer.chrome.com/docs/webstore/prepare),
[images](https://developer.chrome.com/docs/webstore/images) and
[privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy).

## Pack a local `.crx` (optional)

The Web Store signs its own package. A self-packed `.crx` is **not** the
store upload format. For normal development use **Load unpacked**; installing
self-hosted CRXs is restricted on Windows and macOS outside managed environments.

1. On your own machine, open `chrome://extensions`, enable **Developer mode**
   and click **Pack extension**.
2. Under **Extension root directory**, select the absolute path to the
   `extension/` folder with `manifest.json`. Leave **Private key file**
   empty for the first package.
3. Click **Pack extension**. Chrome writes `extension.crx` and
   `extension.pem` next to the folder. The PEM is a private signing key.
   Move it to secure storage outside the project, back it up privately,
   and never share, commit, upload or bundle it.
4. For an update to that self-packed extension, increase the manifest
   version, select the same root folder, and supply the original `.pem`
   in **Private key file** before packing to retain the extension ID.

See [Chrome's local packing instructions](https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux).

## Chrome Web Store listing text

**Description**

RAM Saver & Monitor helps free memory without closing your tabs. See open
tabs and enabled extensions, sleep unused background tabs after a delay you
choose, or sleep them now. You can sleep only the current window, close extra
copies of the same page, and keep chosen sites loaded.

Active, pinned, audible, grouped and internal browser tabs are skipped.
Sleeping pages reload when selected, so save unfinished work. The savings
counter is an estimate of 150 MB per successful discard, not a measurement
of RAM use. A toolbar badge shows how many tabs are sleeping.

Tab titles, URLs, activity states and extension information stay on the
device. Delay, site list and per-site rules can sync with Chrome if you use
Chrome sync. No browsing data is sent to the developer or third parties.

## Chrome Web Store privacy justifications

**Single purpose**

Help users manage browser memory by showing tab states and enabled extensions
and discarding eligible inactive tabs on a user-controlled schedule or on demand.

**`tabs`**

The popup uses tab titles and local icons to identify open tabs. The extension
uses URLs to recognize internal pages, match protected domains and whitelist
the current site. It checks activation, pinning, audio and discard state
before discarding an eligible background tab. Tab metadata is processed
locally; no full URLs, titles or browsing history are saved or transmitted.

**`management`**

The Active Extensions section reads the installed item list via
`chrome.management.getAll()`, filters it to enabled extensions, and shows
their names, local icons and count. Management events refresh the list while
the popup is open. The extension never installs, disables, removes or changes
another extension. The inventory is neither stored nor transmitted.

**`alarms`**

One-shot alarms wake the Manifest V3 service worker to recheck inactive tabs
after the chosen delay without polling or keeping a background page alive.
Alarm names contain only a fixed prefix and a local tab ID, never a site URL
or title. No alarm information is transmitted.

**`storage`**

`chrome.storage.local` saves the delay, protected hostnames, cumulative
estimate and daily history. The delay, site list, minimum tab count and
per-site delays are also written to `chrome.storage.sync` so they can follow
a signed-in Chrome profile. The extension does not send this data to the
developer.

**`contextMenus`**

The page menu offers Sleep this tab, Wake this tab, and Keep this site loaded.
The menu does not read page contents.

**`notifications`**

A notification says how many tabs were put to sleep. It does not include tab
titles or addresses.

**`system.memory` (optional)**

If the user turns on the RAM reading on the settings page, the extension
reads total and available memory for the whole computer. The reading is not
stored or transmitted.

**Remote code: No.** All executable code ships inside the extension. It
loads no remote scripts, libraries or executable content.

**Data use and limited use**

The extension handles browsing activity (open tab URLs, titles, states
and user-selected domains) and installed-extension metadata only on the
device for the features described above. It sends no user data to outside
servers, sells or shares none, and uses none for advertising, credit
decisions or unrelated purposes. See [Privacy](PRIVACY.md) for retention,
deletion and Limited Use details.

## Development

- `node tools/preview.mjs` (Node 22+) serves a local **sample-data** preview
  at `http://127.0.0.1:43173`. The controls simulate freezing sample tabs
  only. Reload the preview to restore the sample tabs. Sample settings and
  savings persist separately from the extension.
- The worker tests simulate restarts, late alarms, domain matching,
  concurrent resets, tabs closing during a discard and API failures.
  The Python test builds both ZIPs and checks their titles, permissions,
  file lists and runtime assets.
- For an end-to-end check, use a disposable Chrome profile. Open several web
  tabs on different domains, whitelist one, pin another, choose 1 minute
  and leave the popup open. After the alarm fires, check that the active, pinned
  and protected tabs stayed loaded. Each eligible tab should show **RAM
  Freed** and contribute 150 MB to the estimate without a manual refresh.
  Repeat with the popup closed to test service-worker wakeup.
- `python3 tools/icons.py` regenerates all three PNGs using the standard library.
- Only `extension/` is loaded into Chrome. After editing it, click **Reload**
  on the extension card and reopen the popup.
