# 📖 Vuora

> [日本語版](README.md) もあります。

A Chrome / Firefox extension that consolidates **14 features for comfortable browsing** into a single popup.
All features start OFF — opt in only to what you need. Normal browsing assistance stays on-device; network requests run only for the features you explicitly enable or operate.
The interface follows your browser's UI language (9 languages: English, Japanese, Simplified Chinese, Traditional Chinese, Korean, Spanish, French, German, and Brazilian Portuguese; English otherwise). You can also switch to a different language with the selector next to the popup title.

---

## ✨ Features

| Feature | Description |
|---------|-------------|
| 🧹 **YouTube Enhancements** | Shorts removal / hide comments / hide live chat / subscriptions-as-grid / broadcast-time overlay (show original air time on stream archives) / hide channels from other countries / hide unsubscribed channels on Home / reduce live latency / quality, speed, and volume selection / reverse playlist playback / game-screen zoom / send to Gemini Notebook / blocked words (hide listed videos whose title or channel name matches) and more — **42 sub-features** |
| 🐦 **X cleaner** | Hide the right pane (widening the timeline into it) / trends / who to follow / promoted posts / Premium upsells / Grok / engagement counts + open Home on "Following" + save post images in original quality (**10 sub-features**) |
| 📦 **Amazon Subscribe & Save total per delivery** | Shows unit price × quantity totals, including future deliveries whose prices are not listed. Retrieves current subscription prices and labels reference totals; previous-order prices are identified when used as a fallback. Legacy monthly pages remain supported |
| 🏆 **Amazon jump-to-ranking button** | Consolidates Bestsellers links from the product detail section, one-click jump to the most specific subcategory |
| 📦 **Amazon seller / shipper badge** | Shows "Sold: XXX / Ships: YYY" at the top of the product page. Amazon-fulfilled = 🟢 green, marketplace = 🟠 orange warning |
| 📷 **Instagram cleaner** | Hide Reels / Explore / Stories tray / Threads promotion etc. + video seek bar + image download (**12 sub-features**) |
| 🎵 **TikTok cleaner** | Hide comments / suggested accounts + image download (**3 sub-features**) |
| 🔊 **Volume Booster** | Amplify tab audio 0–300%. Distortion guard / night mode / wall-thump guard (bass cut) / mute + **10-band graphic equalizer (with presets)** |
| 🎞️ **Video Gamma** | Adjust `<video>` brightness via slider (center 1.0 = no correction, left for darker, right for brighter) |
| 🖥️ **Remove video black bars** | Removes letterbox/pillarbox bars on ultrawide screens (zoom or stretch mode) |
| 🔍 **Loupe** | Cursor-following circular magnifier — perfect for pausing a video and inspecting fine details |
| 📖 **Wikipedia reading settings** | Rebuild Wikipedia articles around search, contents and reading. Adjust width, body and heading typefaces (including seven bundled fonts), size, line spacing and editor-inspired themes; use sticky contents, collapse article information, hide Appearance and reclaim its space, enlarge loaded images, and preview links and references. Switching off restores the original structure. No external viewer or new article fetches |
| 🎨 **Color Picker** | Pick a color from the screen and copy as HEX / RGB / HSL, with up to 20 history entries |
| 📝 **Memo** | A single note you can jot down in the popup (up to 24,576 bytes). Stored encrypted on this device; with settings sync ON, the ciphertext and its key are synced too, so anyone with access to your Google account can read it. Not included in settings export |

> 📥 **Image download** is provided as a sub-feature of the Instagram / TikTok / X cleaners (overlays a download button on hover for post photos and video thumbnails). For X, enable the master toggle and the image download option under "Extras" in the X tab to save post images in original quality. Not available on YouTube.

---

## 💾 Install

### Chrome / Edge

Search for **"Vuora"** on the [Chrome Web Store](https://chrome.google.com/webstore).

### Firefox (142 or later)

Search for **"Vuora"** on [addons.mozilla.org](https://addons.mozilla.org/).

> **All 14 features work on Firefox.** The Volume Booster runs on a Firefox-only in-page audio pipeline (MediaElementSource): settings apply to all tabs automatically without opening the popup, and no tab-sharing banner appears. The only limitation: it has no effect on DRM-protected video sites (Netflix, Prime Video, DAZN, Disney+, etc.) — those videos still play normally.

---

## 🚀 How to use

1. Click the toolbar icon to open the popup.
2. **Turn ON only the master toggles you need** (everything is OFF by default).
3. Tune each feature in the popup (the 42 YouTube Enhancements sub-features, Volume Booster slider, etc.).
4. Settings are persisted across sessions.

The YouTube watch-page category includes live-latency reduction and controls for quality, playback speed, and player volume. When enabled, quality, volume, and speed can be selected in the shared overlay; speed choices range from 0.25 to 2 times. Other settings appear in a collapsible section, with detailed live-latency settings below. Assign shortcuts in your browser's extension settings.

Archive broadcast time appears outside the settings section in the same overlay. Each feature can be enabled independently, including broadcast time on its own. Scroll within the shared overlay when needed.

### Popup tabs

Use the category dropdown at the top to switch between ten tabs. On a supported site, the popup opens that site's tab; elsewhere, it shows the tab you used last. Your subcategory is remembered.

- **Tune**: Audio / Video features and their settings
- **Amazon**: Amazon features and their settings
- **YouTube**: 42 YouTube Enhancements sub-features
- **X**: 10 X cleaner sub-features
- **Instagram**: 12 Instagram cleaner sub-features
- **TikTok**: 3 TikTok cleaner sub-features
- **Wikipedia**: Reading settings toggle, themes, typefaces, article display, and reading aids
- **Color Picker**: Pick, enter, adjust, and copy colors + history
- **Memo**: One encrypted note, always available (no master toggle)
- **Settings**: Settings sync across PCs + settings export / import

The YouTube / X / Instagram / TikTok / Wikipedia master toggles are in their respective tabs.

---

## 🔒 Privacy

- **Normal processing stays on-device** — external communication is limited to six exceptions: Instagram / TikTok / X image retrieval, Send to Gemini Notebook, the contact form, optional settings sync, subscription channel thumbnails, and same-origin Amazon price retrieval for deliveries whose prices are not listed.
- **Personal information only for support** — the email address and message entered in the contact form are sent to Kagayoi Support only when you submit it.
- **Opt-in by design** — everything is OFF on install; only what you enable runs.
- **Open source** — code is published in this repository for anyone to inspect.

See the [Privacy Policy](docs/privacy-policy.en.md) for details.

---

## 🛡️ Permissions

| Permission | Why |
|------------|-----|
| `activeTab` | Manipulate the active tab from the popup (Volume Booster, Loupe, etc.) |
| `storage` | Persist settings (`chrome.storage.local`) |
| `offscreen` | Keeps the Volume Booster's AudioContext / GainNode chain alive outside the Service Worker |
| `tabCapture` | Captures tab audio for the Volume Booster to amplify 0–300% (all sites) |
| `host_permissions: <all_urls>` | Lets the Loupe keep capturing the screen after popup auto-close / SPA navigation. Effective access scope is the same as the existing content_scripts injection into all http(s) pages |

---

## 🐛 Troubleshooting

| Symptom | Action |
|---------|--------|
| **A setting doesn't take effect** | Close and re-open the popup. If still failing, reload the extension via 🔄 |
| **YouTube sidebar still shows Shorts** | Check that all 4 Shorts sub-toggles (shelf / chip / sidebar / button) under the YouTube Enhancements are individually ON |
| **Volume Booster has no effect (Chrome)** | Boost starts the moment you open the popup on the active tab (user gesture required — works on all sites including EME video like Netflix). Open the popup while the video is playing and adjust the volume. Boosted tabs show a "This tab is being shared" banner (a tabCapture behavior) |
| **Volume Booster has no effect (Firefox)** | The Firefox edition uses in-page processing (MediaElementSource) and applies to all tabs automatically without opening the popup. On DRM-protected video sites (Netflix, Prime Video, DAZN, Disney+, etc.) it cannot work by design — those videos still play normally. If a change does not take effect, reload the page |

---

## 🛠️ For developers

Build / test / CI / architecture details are in [CONTRIBUTING.md](CONTRIBUTING.md).
LLM-oriented working conventions are in [AGENTS.md](AGENTS.md), and the design source of truth is [DESIGN.md](DESIGN.md).

---

## 📄 License

[MIT License](LICENSE)

## Export and import settings

Open **Settings** to enable browser settings sync or export/import a JSON file. The file includes all feature settings, EQ, blocked channels, blocked words, color history and selected tabs, and can be transferred between Chrome and Firefox. Import overwrites the entries included in the file and preserves missing entries.

Sync on/off, Gemini Notebook destination accounts, authentication, caches and on-site overlay positions remain on each device. Imported feature settings sync to other PCs when sync is on. Invalid files and files larger than 5 MB are rejected.
