# Privacy Policy — Vuora

Last updated: December 19, 2026

## Introduction

"Vuora" (formerly "Web Viewing Assist" / "Web Restriction Removal Helper", hereafter "the Extension") respects user privacy and is committed to protecting personal information. This Privacy Policy explains how the Extension handles data.

## Data we collect

Except for a contact form you submit yourself, the Extension does not collect any personal information. Only when you submit the form are the email address and message you typed sent to the developer's (Kagayoi) support desk (see "Exception 3: Contact form" below).

## Data stored locally

The Extension stores the following settings on the user's device (`chrome.storage.local`). See Exception 4 for optional settings sync:

- **`searchFixerEnabled`** (boolean): master toggle for the YouTube Enhancements (parent of all 42 sub-features including Shorts removal, comment hiding, live-chat hiding, and subscriptions enhancements).
- **`searchFixerFeatures`** (object): on/off state of each of the 42 YouTube Enhancements sub-features (Shorts removal / search-result noise / video-attribute filtering / highlight / watch-page cleanup including comment & live-chat hiding / layout / subscriptions enhancements).
- **`searchFixerGridItems`** (number): YouTube home grid column count (0=auto / 4 / 5 / 6).
- **`searchFixerBlockedChannels`** (array): the list of channels (handle or channel ID, plus display name) blocked via the channel-blocklist feature. Channels are registered with a button next to the channel name in search results; once blocked, their videos are removed from search results as well as YouTube feed pages (home, subscriptions, trending, etc.). Stored on-device by default; included in optional settings sync (Exception 4).
- **`searchFixerNgWords`** (array of strings, up to 300 lines): the words and regular expressions you type and save under "Blocked words". While enabled, they are only compared on your device with video titles and channel names (including the heading of the official panel in search results) on YouTube pages; the compared text is neither stored nor sent. Stored on-device by default; included in optional settings sync (Exception 4).
- **`amazonDeliveryTotalEnabled`** (boolean): whether the Subscribe & Save monthly-total feature on the Amazon recurring-delivery page is enabled.
- **`amazonRankingJumpEnabled`** (boolean): whether the "Go to this product's ranking" button on Amazon product pages is enabled. Default OFF.
- **`instagramCleanerEnabled`** (boolean): whether the Instagram cleaner is enabled.
- **`instagramCleanerFeatures`** (object): on/off state of each of the 12 Instagram cleaner sub-features (Remove Reels / Remove Explore / Hide Stories tray / Stories URL → home / Hide Threads promotion / Hide vanity counts / Block videos in posts / Hide comments / Hide Notes / Hide unread DM badge / Video seek bar and Space playback toggle / Image download button).
- **`tiktokCleanerEnabled`** (boolean): whether the TikTok cleaner is enabled.
- **`tiktokCleanerFeatures`** (object): on/off state of each of the 3 TikTok cleaner sub-features (Hide comments / Hide suggested accounts / Image download button).
- **`xCleanerEnabled`** (boolean): whether the X (formerly Twitter) cleaner is enabled. Default OFF.
- **`xCleanerFeatures`** (object): on/off state of each of the 10 X cleaner sub-features (Hide right pane / Hide trends / Hide who to follow / Hide messages dock / Hide promoted posts / Hide Premium upsells / Hide Grok / Hide engagement counts / Open Home on "Following" / Image download button). Image download requests are described in Exception 1; the other sub-features only apply local CSS visibility rules and select a tab.
- **`volumeBoosterEnabled`** (boolean): Volume Booster master toggle. Default OFF.
- **`volumeBoosterLastGain`** (number, 0–600): Volume Booster slider position (%). Default 100.
- **`volumeBoosterAntiClipEnabled`** (boolean): whether the Volume Booster's "Auto Distortion Guard" sub-toggle (a `DynamicsCompressor` followed by a `WaveShaper` that clamps only samples outside ±1) is enabled. Default OFF.
- **`volumeBoosterNightModeEnabled`** (boolean): whether the Volume Booster's "Night Mode" sub-toggle (a `DynamicsCompressor` that compresses dynamic range for night listening) is enabled. Default OFF.
- **`volumeBoosterBassCutEnabled`** (boolean): whether the Volume Booster's "Wall-Thump Guard" sub-toggle (a `BiquadFilterNode(type:"highpass")` that cuts low bass so it won't rumble through walls or floors) is enabled. Default OFF.
- **`volumeBoosterMutedEnabled`** (boolean): the Volume Booster mute toggle. When ON, the `GainNode` is ramped to 0 while the slider value and sub-toggle settings are preserved (the AudioContext is kept alive so unmute can restore the volume instantly). Default OFF.
- **`volumeBoosterEqEnabled`** (boolean): whether the Volume Booster's "10-band graphic equalizer" sub-feature (10 × `BiquadFilterNode(type:"peaking")` + a preamp `GainNode`) is enabled. Default OFF.
- **`volumeBoosterEqGains`** (number array, 10 elements, each -12 to +12 dB): per-band gain values. Band center frequencies: 32 / 64 / 125 / 250 / 500 / 1K / 2K / 4K / 8K / 16K Hz. Default all 0 dB (flat).
- **`volumeBoosterEqPreamp`** (number, -12 to +12 dB): equalizer preamp (overall gain correction). Default 0 dB.
- **`volumeBoosterEqPreset`** (string): selected preset id (`flat` / `bassBoost` / `trebleBoost` / `vocal` / `loudness` / `custom`). Default `flat`. Switches automatically to `custom` when sliders are adjusted manually.
- **`loupeEnabled`** (boolean): Loupe master toggle. Default OFF.
- **`loupeZoom`** (number): Loupe magnification. One of 1.5 / 2.5 / 4.0. Default 2.5.
- **`loupeSize`** (number, 150 – 1000 / 10 px step): Loupe lens diameter in px. Default 220.
- **`videoGammaEnabled`** (boolean): Video Gamma master toggle. Default OFF.
- **`videoGammaValue`** (number, 0.3–3.0): Video Gamma value. Default 1.0 (no correction).
- **`videoFillEnabled`** (boolean): Remove-video-black-bars master toggle. Default OFF.
- **`videoFillMode`** (string, `"zoom"` / `"stretch"`): display mode for black-bar removal (zoom / stretch).
- **`videoFillTarget`** (string): target-monitor aspect-ratio preset id for black-bar removal.
- **`videoCropEnabled`** (boolean): master toggle for game-screen zoom on non-YouTube videos. Default OFF.
- **`videoToolsEnabled`** (boolean): master toggle for the playback-speed and picture-in-picture (PiP) buttons on non-YouTube videos. Default OFF. The playback speed is not stored.
- **`colorPickerHistory`** (array, up to 20 items): history of colors picked with the color picker. Each entry is `{ hex, ts }` where `hex` is `#RRGGBB` and `ts` is the pick timestamp.
- **`colorPickerDefaultFormat`** (string, one of `"hex"` / `"rgb"` / `"hsl"`): default clipboard format for picked colors.
- **`colorPickerHexHash`** (boolean, default true): whether to include the leading `#` when copying in HEX format.
- **`memoVault`** (object): the Memo tab's note, encrypted with AES-256-GCM (version, key ID, revision, update stamp, IV, ciphertext). The plaintext is never stored. There is a single note, limited to 24,576 bytes of UTF-8 plaintext.
- **`memoKey`** (object): the random 256-bit key used to encrypt the note (generated by the Extension on first save) and its key ID. There is no passphrase or lock; the Memo tab is always open for editing. Because the key is kept in the same on-device `chrome.storage.local` as the ciphertext, this encryption only keeps the stored data from being read directly as plaintext; it is not protection against someone who can operate this device.
- **`_memoSyncState`**, **`memoSyncStatus`**, **`memoConflict`**: progress of the note's sync, the sync status shown in the UI, and the ciphertext of the losing side of a sync conflict, kept aside. They do not contain the note in plaintext, but `memoConflict` holds the kept-aside ciphertext together with the raw key (and key ID) needed to decrypt it. These are stored only in the on-device `chrome.storage.local` and are never synced.
- **`popupLastTab`** (string, one of `"tune"` / `"youtube"` / `"x"` / `"instagram"` / `"tiktok"` / `"picker"` / `"memo"` / `"settings"`): the last tab the popup had open. Used to restore the popup state on next launch. Legacy value `"assist"` is auto-migrated to `"tune"`.
- **`uiLanguage`** (string: `en` / `ja` / `zh_CN` / `zh_TW` / `ko` / `es` / `fr` / `de` / `pt_BR`) and **`uiMessages`** (object): the display language chosen in the popup header and that language's in-extension text (the bundled `_locales` content). Not stored while set to Auto. Kept on this device only and not included in settings sync or settings files. The popup's own `localStorage` also keeps a copy (`cpaUiLanguage`) so the language can be decided before rendering.

These values are normally stored on the device. When settings sync is enabled, the settings described in Exception 4 are also saved to browser sync storage.

When the YouTube Enhancements sub-feature "Show reverse button on playlists" (`playlistReverse`) is ON and you switch a playlist to reverse order with the button, its playlist ID (up to 50) is saved only in the `sessionStorage` of that tab. It is cleared when the tab is closed and is not included in settings sync, settings files, or anything sent to the developer. Reverse playback uses YouTube's in-page player API; the feature itself makes no network requests (switching videos is YouTube's own normal page loading).

When the YouTube Enhancements sub-feature "Show game-screen zoom button" (`gameCrop`) is ON and you drag over the video to select the game-screen area, the area (four numbers as fractions of the video, and the zoom on/off state) is saved on this device only, in the `localStorage` of `youtube.com` (key `__cpa_yt_game_crop_v1`, up to 100 channels), keyed by the uploading channel's identifier (`@handle` or `channel/UC…`). Video URLs, footage, and screenshots are not stored or sent. It is not included in settings sync, settings files, or anything sent to the developer, and is removed when site data is cleared. When the popup's "Game-screen zoom on videos" (`videoCropEnabled`) is ON, the same button also appears on videos on other websites, but an area selected there is kept only in memory while the page is open and is not stored anywhere.

**On Chrome**, the Volume Booster's current per-tab gain value is held only in the offscreen document's memory and is not persisted. It is released immediately when the tab is closed, when the slider is reset to 100% with all sub-toggles and the mute toggle OFF, or when the Extension is disabled. **On Firefox**, the current gain value is held only in the in-page audio pipeline's memory (see "Tab audio access" below) and is likewise never persisted.

## Settings file export and import

Only when you operate the controls in **Settings**, the Extension saves feature settings, EQ, blocked channels, blocked words, color history and selected tabs as a JSON file on your device, or imports a file you choose. Authentication, destination accounts, caches, sync on/off and on-site overlay positions are excluded. The Memo tab's note (ciphertext and key) is not included in the file. The file is not sent to the developer or an external server. When settings sync is on, imported entries covered by Exception 4 are saved to the browser sync service.

## Tab audio access

When the Volume Booster slider is set to a value other than 100%, or when one of Auto Distortion Guard / Night Mode / Equalizer is enabled (even at 100%), the Extension uses the `chrome.tabCapture` API to obtain the active tab's audio stream and processes it through an `AudioContext` in the offscreen document for compression, amplification, and frequency-band adjustment before re-output. Audio data is never sent externally and is never recorded or stored. The stream is released immediately when the tab is closed, when the slider is reset to 100% with all sub-toggles OFF, or when the Extension is disabled.

**The Firefox edition** cannot use `chrome.tabCapture`, so it uses **in-page Web Audio processing (MediaElementSource)** instead. Only while the Volume Booster is active, the audio output of `<video>` / `<audio>` elements in the page is routed through an `AudioContext` inside the same page for amplification, compression, and frequency-band adjustment. Everything stays inside that page (no offscreen document and no tab audio stream capture); audio data is never recorded, stored, or transmitted. Resetting the settings to neutral or turning the master toggle OFF stops all amplification, compression, and frequency adjustment immediately (audio is routed through unchanged); for technical reasons specific to Firefox, the underlying audio pipeline may remain attached in the background with no audible effect until the media element is removed from the page or the page is closed, since detaching it while media keeps playing is not possible in Firefox without interrupting audio output. This processing is not performed on DRM-protected video sites.

## Tab screen (screenshot) access

While the Loupe master toggle is ON, the Extension uses the `chrome.tabs.captureVisibleTab` API to obtain the **visible area of the active tab** as a JPEG snapshot and displays it as a magnifying lens in the content script DOM. The captured image is converted to a Blob URL and referenced only by the current tab's content script. It is never transmitted or stored outside the Extension's memory (no external server / no local file / no clipboard, etc.). When the master toggle is turned OFF, when the page is left-clicked, when the tab moves to the background, or when the Extension is disabled, the held Blob URL is released immediately via `URL.revokeObjectURL`. Re-capture is triggered automatically on user scroll, on large DOM changes, and on window resize, with a 500 ms debounce that fits within Chrome's official 2 fps rate limit.

## Data sharing

When settings sync is enabled, the settings and the Memo tab's note (ciphertext and key) described in Exception 4 are shared with the browser provider’s sync service. Data is not shared for advertising or analytics. What you submit through the contact form is handled solely by the developer's (Kagayoi) support desk in order to reply to you.

## Network communication

The Extension does not communicate with any external servers, with the six explicit exceptions listed below.

### Exception 1: Image download (Instagram / TikTok / X cleaner sub-feature)

When both the Instagram / TikTok / X cleaner master toggle and its "Show download button on images" sub-feature (opt-in, default OFF) are enabled, an image GET is issued only when the user clicks the download button, and only against the site's official CDN (Instagram: `scontent-*.cdninstagram.com` / `scontent-*.fna.fbcdn.net`; TikTok: `p<digits>.tiktokcdn.com` / `p<digits>.tiktokcdn-us.com`; X: HTTPS `pbs.twimg.com/media/`). For X, the image file path derived from the displayed post image URL, request information needed to obtain the original image (including `name=orig` and the image format), and the IP address are sent to X's image CDN. Requests use `credentials: "omit"` (no cookies), `redirect: "manual"` (redirects are rejected), and `referrerPolicy: "no-referrer"` (no referrer). Hosts outside the allowlist and X paths outside `/media/` are rejected (YouTube does not provide this feature). Downloaded images are saved locally via Blob URL + `<a download>`. Nothing is sent to the developer's servers, and the Extension does not fetch images before the download button is clicked.

### Exception 2: Send to Gemini Notebook (YouTube Enhancements sub-feature)

When the YouTube Enhancements' "Send to Gemini Notebook" sub-feature (`searchFixerFeatures.notebookLmSend`, opt-in, default OFF) is enabled, the Extension communicates with Google Gemini Notebook (`https://notebooklm.google.com`) as follows.

**Read-only requests** (issued on pages where the send button is shown, so the destination choices are ready before the user opens the popover; no watch data, video URL, or user identifier is ever sent):

- listing the signed-in Google accounts (to label the account selector with e-mail addresses; the result is cached on-device for up to 12 hours), and
- listing the user's notebooks (to populate the destination choices).

**Requests issued only when the user clicks send and picks a destination**:

- creating a new notebook (when "Create a new notebook" is chosen), and
- adding the selected YouTube video URLs as sources.

If you are signed in to multiple Google accounts, the destination account can be chosen from the `Google account` row in the popover (the choice is stored on-device as `notebookLmAccountIndex` and never transmitted). By default the primary signed-in account (authuser=0) is used.

**The only information transmitted is the YouTube video URLs the user selected at that moment** (normalized to `https://www.youtube.com/watch?v=...`) **and, when creating a notebook, its title** (derived from the page title or search query). No watch history is collected, no background transmission occurs, and no user identifier is attached. Gemini Notebook is the sole destination; the Extension does not operate any server of its own.

Authentication relies on the Google login session (cookies) already present in the browser. The Extension does not read, store, or forward Google credentials to any destination. If the user is not signed in to Gemini Notebook, the send fails and only a sign-in prompt is shown.

Because Gemini Notebook has no public API, the Extension uses the internal endpoint that the Gemini Notebook web app itself calls. That interface may change without notice at Google's discretion, in which case this feature may temporarily stop working.

When the sub-feature is OFF or the YouTube Enhancements master toggle is OFF, the send button is not rendered and **none of these requests are issued**.

### Exception 3: Contact form

Only when you press "Contact support" at the bottom of the settings popup and submit the form does the Extension send the following to Kagayoi Support (`https://support.kagayoi.com`). No such request happens unless you press the button.

- The email address, optional name, inquiry category, subject, and message you entered
- Product ID, extension version, and locale
- Browser type and version, OS type and version, and CPU architecture (used to investigate issues and respond to inquiries; on Firefox, only if you allow it)

On first use, the six-digit code delivered by email is sent to Kagayoi Support to verify you. After verification, Kagayoi Support stores the inquiry and replies so that you and support staff can access them. The contact authentication session (access token, email address, expiry) is kept in the extension's `localStorage`; the verification code itself is never stored. So that you can continue where you left off if the popup closes while you check your email for the code, your unsent draft is kept in the extension's `storage.session` (an in-memory area): the name, email address, category, subject, and message you entered, the email address and time for which a code was requested, the email address of the verified account, and an identifier that prevents duplicate submissions. The draft is deleted when the inquiry is sent, when you clear the name, email address, subject, and message, or when a different account has been verified, and it also disappears when the browser closes or the extension is reloaded. It is not included in settings sync or settings files. The URL or content of pages you browse, captured images, and your extension settings are never sent.

### Exception 4: Settings sync across PCs

“Sync settings across PCs” is OFF by default. When enabled on each PC, feature toggles, sub-features, audio/equalizer, video/loupe settings, blocked channels, blocked words, and color copy format are stored in the browser’s storage.sync. If browser sync is enabled, the browser provider (Google for Chrome, Mozilla for Firefox) shares them with PCs using the same browser and account. Nothing is sent to the developer’s server. Authentication, destination accounts, account caches, color history, selected popup tabs, HUD positions, browsing URLs, page content, audio, and images are excluded. Update timestamps, logical counters, a randomly generated extension device ID, and deletion records are also synced to resolve conflicts. The ID is not derived from hardware names or account information and is not used for advertising or analytics. The opt-in switch and applied-state bookkeeping remain local. Turning sync off stops this PC from sending or applying settings, but does not delete data already in browser sync storage.

While this settings sync is ON, the Memo tab's note is synced as well. It is stored in `storage.sync` as ciphertext encrypted with AES-256-GCM, together with the encryption key (a random 256-bit key), key ID, revision, and update stamp (key prefix `vuora.memo.v1.`; split into several chunks because of quota limits). **Because the key is stored in the same sync location, anyone with access to the browser provider account (the Google account for Chrome) can decrypt and read the note.** The key is synced only while settings sync is ON; while it is OFF, neither ciphertext nor key is sent. On-device encryption only keeps stored data from being read directly as plaintext. Nothing is sent to the developer's server. On a sync conflict the newer update wins, the losing side's ciphertext is kept aside on the device, and you choose "Append" or "Discard". If sending fails or exceeds the quota, the on-device copy is kept and the status is shown. The update stamp includes a timestamp and logical counter for conflict resolution, plus the random device ID described above. Turning settings sync off does not delete the note's ciphertext and key already in browser sync storage.

### Exception 5: Additional YouTube page and image retrieval (YouTube Enhancements sub-features)

The following read-only retrieval occurs only while the YouTube Enhancements master toggle and the relevant sub-feature are ON (each sub-feature is opt-in and defaults to OFF).

- **Hide foreign channels** (`hideForeignChannels`): on supported search and feed pages, when the home region is known but titles and channel names do not establish the origin, the Extension retrieves the channel's `/@handle/about` or `/channel/UC…/about` page to read its publicly listed country. Concurrency, total fetches per session, and request duration are limited.
- **Use Vuora's Subscriptions list in the left navigation** (`subsLeftnavInjectAll`): while OFF, the Subscriptions section is left unchanged and none of the retrieval below occurs. While ON, when the subscriptions section is available and no usable cache exists, the Extension retrieves `/feed/channels` to read channel names, links, avatar URLs, and channel IDs. If that page is already open, it uses the current page instead; if the current page cannot be read reliably, it retrieves the page with the same GET request. It also reads in-page data of the left navigation (the sort type, when the in-page data includes it, and which channels are live) on the device; this causes no additional requests. However, only when the sort order cannot be identified as by name (including when the in-page data has no sort type) and some subscribed channels are not in the left navigation's in-page data (which carries live information for the top 100 only), the Extension retrieves `/feed/subscriptions` once with a same-origin GET to determine which channels are live, at most once every 3 minutes; it does not fetch further pages or send POST requests. If `/feed/subscriptions` is already open and the current page can be read reliably, the current page is used instead. It reads only the channel IDs and handles of channels that have a live video, keeps them in page memory only, and they disappear when the page is closed. Avatars added to the left navigation are loaded as ordinary images from HTTP(S) URLs found in the page data (`//` is completed to HTTPS). Image hosts are not restricted to a fixed CDN; cookies and referrers follow normal browser and page controls.
- **Grid layout for subscribed channels** (`subsChannelsGrid`): on `/feed/channels`, to choose thumbnails for cards near the visible area (including preloading up to 300 pixels beyond the viewport), the Extension retrieves `/@handle/videos` without a usable cache entry and also retrieves `/@handle/streams` if the videos page does not reveal a live broadcast.
- **Hide unsubscribed channels on Home** (`hideUnsubscribedHome`): on Home (`/`), when no usable cache exists, the Extension retrieves `/feed/channels` to read the channel IDs and handles of subscribed channels and information that distinguishes the account, then compares them on the device with the channels of the videos on Home. If `/feed/channels` is already open, the current page is used. Requests time out after 15 seconds, and a body larger than about 48 MB is not used. Nothing is hidden when you are not signed in, retrieval fails or is redirected, the list cannot be read to the end (including when not a single handle can be read), the account does not match, or the list is being loaded for the first time. While the list for the same account is being retrieved again, the previous list stays in use, so a channel you have just subscribed to remains hidden until that retrieval completes. If it fails, the previous list is discarded and hidden videos are shown again. After a failed retrieval, the same page does not retry for 10 minutes (unless a subscribe or unsubscribe button is pressed).

- **Broadcast time overlay** (`broadcastClock`): In a top-frame `/watch` or `/live/<video ID>` page with a valid video ID and player video, when no usable cache exists, the Extension retrieves `/watch?v=<video ID>` to read broadcast information. Requests time out after 15 seconds.

These page requests are GETs to the current YouTube page's origin. They use `credentials: "same-origin"` and therefore include YouTube authentication cookies. `redirect: "manual"` prevents fetching redirect destinations. No `referrerPolicy` is specified; referrers follow browser and page controls. YouTube receives the requested channel path, access to the subscriptions list or subscriptions feed, video ID, authentication information, and the IP address required for the connection. These requests do not change subscriptions, account settings, or watch history. The Extension does not read the values of authentication cookies.

For grid thumbnail selection, the Extension sends HEAD requests to `https://i.ytimg.com/vi/<video-ID>/maxresdefault.jpg` or `hqdefault.jpg`, using `credentials: "omit"`, `redirect: "manual"`, and `referrerPolicy: "no-referrer"`. Selected images are displayed through ordinary image requests to the same CDN, falling back to `mqdefault.jpg` if loading fails. Displayed images also use `no-referrer`. The CDN receives the video ID and IP address; cookies for displayed images follow normal browser controls.

Broadcast information is saved per video ID in `sessionStorage`: broadcast start/end times and live status, or an indication that the video is not a broadcast. Live broadcasts and failed requests are not cached. There is no explicit expiry; data stays within the tab session and is not deleted when the feature is turned OFF. Requests are canceled when the master or broadcast-time sub-feature is turned OFF, on normal page exit (`pagehide`), when extension context invalidation is detected while observing DOM changes, and when another video ID is detected together with a player video. Cancellation does not occur on every SPA navigation. If no DOM change occurs and invalidation is not detected, retrieval may continue until it completes or times out. This data is not sent through settings sync or to the developer's server.

Country classifications are cached in page memory and `sessionStorage` (stored entries are accepted for seven days when read); subscription lists and thumbnail information are cached in `sessionStorage` (valid for 24 hours). Cached information includes classifications, channel names, links, avatar URLs, channel IDs, the sort type, thumbnail URLs, and retrieval timestamps. It stays on the device and is not sent through settings sync or to the developer's server. Turning a feature OFF does not delete saved caches. Turning the master OFF cancels its page requests. Turning the left-navigation or grid sub-feature OFF also cancels its corresponding requests. After the foreign-channel sub-feature is turned OFF, no new lookups start; remaining requests are canceled at the next queue-processing step, so an already started lookup may finish. Country lookups are also canceled on navigation to an unsupported page, and grid retrieval on leaving the channel list. On normal page exit or when extension context invalidation is detected, ongoing page requests for country classification, the full left navigation list, and the subscription grid, as well as grid HEAD requests, are canceled.

For hiding unsubscribed channels on Home, the channel IDs and handles of subscribed channels, information that distinguishes the account (a hash made from the session index, delegated session ID, and data sync ID found in the YouTube page; the IDs themselves are not saved), and the retrieval time are cached in `sessionStorage` (`__cpa_subs_keys_v1`, valid for 10 minutes). It stays on the device and is not sent through settings sync or to the developer's server. A cache for a different account is not used, and pressing a subscribe or unsubscribe button in the same tab deletes the saved cache, cancels any ongoing retrieval, and causes the list to be retrieved again at the next check. Turning the feature OFF does not delete the saved cache. Ongoing retrieval is canceled when the master or this sub-feature is turned OFF, on normal page exit, or when extension context invalidation is detected.
### Exception 6: Amazon Subscribe & Save price retrieval

While "Amazon Subscribe & Save totals" is ON (opt-in, default OFF), if the list at `https://www.amazon.co.jp/auto-deliveries` has no prices, the Extension automatically reads the linked delivery management pages to total unit price × quantity. If a management page also omits an item's price, as can happen for next month's and later deliveries, it reads the subscription information to find the product link, then checks the product page's current Subscribe & Save price against the item's discount rate. Only for individual products whose current price is also unavailable, it reads that subscription's delivery history and previous order details, then multiplies the same product's previous unit price by the upcoming delivery quantity. Order totals and other products' prices are not used. Delivery prices take priority. Current-price estimates are labeled "Estimated total (current prices)"; estimates using a previous price are labeled "Estimated total (includes previous prices)". The billed amount may change and coupons are not included. If the history or product cannot be verified, or prices and quantities are not available for every item, no partial total or substitute zero is shown.

Requests are read-only GETs limited to delivery management, subscription information, product pages, delivery history, and order details on the same `https://www.amazon.co.jp` origin. Amazon authentication cookies are sent only to Amazon; Amazon receives delivery, subscription, history, and order identifiers, product URLs, and the IP address required for the connection. Other origins and redirects are rejected, and no referrer is sent. The Extension does not change orders, make purchases, or change deliveries, and sends nothing to the developer's server.

Retrieved pages may contain addresses or payment information. The Extension does not save, log, or display those details; it extracts only the necessary product identifiers, prices, and quantities. At most two requests run concurrently, and duplicate requests are shared. Results are held only in the current page's memory. Turning the feature OFF or navigating away cancels requests and discards results; reloading fetches them again. They are not saved to files or settings sync.

## Permission usage

- **activeTab**: used to access information about the current tab (e.g. determining the target tab for the Volume Booster) when the user changes settings via the popup.
- **storage**: used to save and restore the keys listed in "Data stored locally" on the device, and, when settings sync is enabled, to save the target settings and the Memo tab's note (ciphertext and key) to browser sync storage. It is also used to temporarily keep an unsent inquiry draft in `storage.session` (in memory).
- **offscreen** (Chrome edition only; not present in the Firefox manifest): used to host an offscreen document (extension context) so the Volume Booster's `AudioContext` can be maintained outside the Service Worker lifecycle.
- **tabCapture** (Chrome edition only; not present in the Firefox manifest): used to capture the active tab's audio stream for amplification, compression, frequency-band adjustment, or muting in the `AudioContext` when the Volume Booster slider is not at 100%, or when any sub-toggle / mute / equalizer is enabled at 100%. No recording, storage, or external transmission is performed.
- **`<all_urls>` host permission**: used by the Loupe feature to call `chrome.tabs.captureVisibleTab` against the active tab and display the visible region as a magnified JPEG image in a circular lens. The `activeTab` permission alone is sometimes revoked early after the popup closes or when SPA pages trigger internal navigations, which blocks the capture. The `<all_urls>` host permission ensures the Loupe runs reliably. Captured images are held as Blob URLs locally and released with `URL.revokeObjectURL` as soon as the lens DOM is removed. No external transmission or storage is performed. Note: this extension already injects content scripts on all http(s) sites for DOM/CSS-only operations, so adding the `<all_urls>` host permission does not change the effective access scope. Requests to the contact form's destination `https://support.kagayoi.com` are also covered by this permission.

## Notable changes through v1.0.18 (already applied)

The "restriction removal" features ("right-click unblock / text-selection unblock / force paste / force copy / custom right-click allowlist") that prior v1.0.x versions provided have been removed. The associated storage keys (`enabled` / `contextMenuAllowDomains` / `volumeBoosterEnabled`) and permissions (`clipboardRead` / `clipboardWrite` / `contextMenus` / `scripting`) have likewise been removed. Legacy keys are removed via `chrome.storage.local.remove` during automatic update.

The Instagram cleaner (`instagramCleanerEnabled` / `instagramCleanerFeatures`) was added at the same time. Both are default OFF (opt-in); Instagram is unaffected unless the user enables them. Instagram cleaner operations are limited to client-side DOM manipulation and CSS application, with no external transmission. For the Reels / Explore URL redirect, the feature name and original path are kept in that tab's `sessionStorage` for at most 30 seconds right before returning to the home page, and the original path is kept for 10 minutes when the user presses "Open this time" (it disappears when the tab is closed, is never transmitted, and is not included in settings sync).

The YouTube Shorts removal feature was integrated as a YouTube Enhancements sub-feature `searchFixerFeatures.removeShorts`, and the legacy `ytShortsRemovalEnabled` storage key was removed. On update, users with the legacy key set to `true` have it automatically migrated to `searchFixerFeatures.removeShorts = true` and `searchFixerEnabled = true` before the legacy key is removed, so Shorts removal continues to work.

Since v1.0.18, a "Hide comments" sub-feature has been added to the YouTube Enhancements (`searchFixerFeatures.hideComments`), the Volume Booster has gained Auto Distortion Guard / Night Mode sub-toggles (`volumeBoosterAntiClipEnabled` / `volumeBoosterNightModeEnabled`), and an `EyeDropper` API based color picker has been added (`colorPickerHistory` / `colorPickerDefaultFormat` / `colorPickerHexHash`). All new keys default to OFF or to safe-side defaults; site behavior is unaffected until the user interacts with them.

## Contact

For questions about this Privacy Policy, please contact us via the Chrome Web Store support page.

## Changes

This Privacy Policy may be changed without prior notice. When changes are made, this page will be updated.
