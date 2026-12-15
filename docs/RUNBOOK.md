# Runbook — Vuora

本拡張機能のユーザー報告対応・リリースロールバック・Day-2 Ops 障害対応の初動ガイド。
詳細な実装パターンは [AGENTS.md](../AGENTS.md) の「Important Patterns」を参照。

> 本ドキュメントは /rere レビュー F-002 で初版作成。「障害が起きたとき気づける／切り分けられる／復旧できる」観点を集約。

---

## 1. 障害分類

| 種別 | 典型症状 | first 5 minutes |
|---|---|---|
| **音量ブースター無音化** | 「音量ブースター ON で 5 分後ぐらいから音が出ない」 | §2-A |
| **DOM 機能停止** | 「Amazon 配送ごとの合計が出ない」「Instagram から Reels が消えない」 | §2-B |
| **リリース失敗** | タグ vX.Y.Z の push で publish.yml が fail | §2-C |
| **storage 破損** | popup を開くと全 OFF に戻る | §2-D |
| **拡張機能リロード後の挙動** | 「拡張機能の更新後、機能が動かなくなった」 | §2-E |

---

## 2. 症状別 first 5 minutes

### 2-A. 音量ブースター無音化

1. ユーザーに依頼する確認:
   - 対象タブ URL / Chrome / Edge / Firefox のバージョン
   - 音量ブースタートグル ON か / スライダー値 / サブトグルの状態
   - DevTools (background SW) の console ログ。`[WebViewingAssist]` で grep してもらう
   - `chrome://inspect/#other` から `chrome-extension://<id>/src/offscreen/offscreen.html` を開き、offscreen のログも取得（`[WebViewingAssist]` prefix）
2. 切り分けフロー:
   - `AudioContext.resume() failed` のログあり → autoplay policy / user gesture 経路喪失
   - `createAudioState failed` のログあり → getUserMedia / chromeMediaSourceId 失効
   - `getUserMedia mandatory failed` のログのみ → flat 形式 fallback 動作中（実害ゼロ）
   - ログ無し → storage の volumeBoosterEnabled が false に戻っている可能性 → §2-D
3. 即時対応案: 「popup を開く → スライダーを別の値に変えてから 100% に戻す」で AudioContext 再構築を促す
4. 既知の依存: Memory Saver でタブが freeze されると tabCapture stream が止まる

### 2-B. DOM 機能停止

各サイトの DOM 変更が原因の可能性。[AGENTS.md](../AGENTS.md) の各機能セクションで使用 selector を確認:
- YouTube: `ytd-channel-renderer` / `ytd-live-chat-frame` / `ytd-shelf-renderer` 等
- Instagram: aria-label / role / data-pagelet ベース（難読化 class 非依存）
- TikTok: `[class*="RightPanelContainer"]` / `[class*="DivCommentListContainer"]`
- Amazon: 配送管理画面は `DELIVERY_SECTION_SELECTOR`（`[data-testid^="desktop-delivery-card-list-"]`）と `DELIVERY_PRICE_SELECTOR`（`[data-testid="product-price"]`）、明細・数量の検出を確認。従来画面は `SECTION_SELECTOR`（`[data-delivery-type]`）で検出するが、全明細の完全性・単価・数量を確認できないため合計を表示しない。

確認手順:
1. ユーザーから「該当ページのスクリーンショット」 + 「DevTools Elements パネルの該当 selector のスクリーンショット」を取得
2. 各 content script のセレクターと実際の DOM を照合する。Instagram / Amazon / TikTok / search-fixer に selector mismatch の自動警告はない
3. selector 修正は [AGENTS.md](../AGENTS.md) の各機能セクション + 過去のコミット履歴を参照

### 2-C. リリース失敗（publish.yml）

- Chrome publish が fail だが Firefox publish が success → Chrome 側のみ問題（両 publish job は `package` だけに依存し、互いの結果に依存しない）
- Chrome で upload 成功後に Publish API が fail → CWS Dashboard でアップロード済み版と審査状態、失敗ログを確認する。同 version の自動再 upload・再申請は行わない
- Chrome の pre-flight は同 version、version 不明、upload 状態不明を検出すると停止する。`ITEM_NOT_UPDATABLE` 等のエラーは Dashboard とログの `crxVersion` / `uploadState` を照合する
- Firefox は認証付きで listed version の全ページを確認し、既存 version があれば提出せず非ゼロ終了する。`Version * already exists` の場合も AMO の登録版と審査状態、失敗ログを確認する
- workflow の再実行（`github.run_attempt > 1`）では package job が実行されない。未確認の提出状態を再実行やガードの無効化で迂回しない。自動の同 version 再提出・復旧経路は用意されていない
- 版タグ `vX.Y.Z` は動かさず、削除・付け替え・force push もしない。runner・外部障害・secret・Environment の許可 ref など修正が要らない原因は、ストア側の状態を確認して解消したうえで `gh workflow run publish.yml --ref vX.Y.Z -f target=<chrome|firefox> -f expected_sha=<タグの完全な SHA>` で対象を指定して再開する。コード・workflow の修正が要る場合は patch を 1 つ上げて新しい版タグで公開し直す（/vava）

#### ロールバック手順

**Chrome Web Store**:
- CWS Dashboard → アイテム選択 → 「以前の version を公開」（自動ロールバックは CI 未対応）
- 旧 ZIP の再 upload は手動。`web-viewing-assist-chrome.zip` の過去 build artifact が GitHub Actions に 90 日保持される

**Firefox AMO**:
- AMO Developer Hub → アドオン管理 → 「version 履歴」から旧 version を再公開
- AMO は version 取り下げが手動申請

**マイグレーション不可逆性に注意**: `src/background/background.js` の `chrome.runtime.onInstalled` listener で legacy storage key を `chrome.storage.local.remove` するため、**新 version で削除された key は旧 version に戻しても復元されない**。例:
- v1.0.18 で `copyPasteSettings` / `enabled` / `contextMenuAllowDomains` を削除
- v1.0.27 で `ytShortsRemovalEnabled` を `searchFixerFeatures.removeShorts` に転写してから削除

ダウングレード時はユーザーが該当機能を再 ON する必要がある。

### 2-D. storage 破損

- popup 起動時の `src/popup/popup.js` にある `INSTALL_SENTINEL` チェックで、値が消えていれば自動で console.warn + 再書き込み
- ユーザーから「設定が全部 OFF に戻っている」報告を受けたら sentinel チェックの console.warn を確認してもらう
- 復旧: ユーザーが該当トグルを再 ON する。`chrome.storage.local` 全体の破損は Chrome 側のバグでない限り起きない

### 2-E. 拡張機能リロード後の挙動

extension reload / 自動更新で content script が orphan 化する。`chrome.runtime?.id` が undefined になり、MutationObserver / setInterval が止まらず CPU を消費し続けるリスク → [AGENTS.md](../AGENTS.md)「PATTERN SYNC」記載の対象ファイルで対策済み。

Firefox の音量ブースターは、旧 content script sandbox が即時 cleanup できない場合も、AudioContext timeline に予約した dry/wet lease により最大約 20 秒で通常音量の dry bypass へ戻る。旧 MES は新 sandbox から再制御できないため、ブーストを再開するには対象タブの再読み込みが必要。

ユーザー報告が来たら:
1. 該当タブを reload してもらう（content script を再注入）
2. それでも治らなければ拡張機能を一度 OFF/ON
3. それでも治らなければ Chrome / Firefox を再起動

---

## 3. 既知の依存サービス断と対処

| 依存先 | 失敗時の挙動 | mitigation |
|---|---|---|
| YouTube `/feed/channels` | subs グリッドのチャンネルリスト取得失敗 | exponential backoff 2s→60s（`subsListFetchBackoffMs`） |
| YouTube channel HTML (videoId 抽出) | 該当チャンネルのサムネが mqdefault.jpg にフォールバック → 全失敗で空 | sessionStorage 24h cache でヒット時はネット不要 |
| Amazon DOM 変更 | 配送ごとの合計が表示されない（silent fail） | F-003 余地（DOM mismatch 検知未実装） |
| Instagram DOM 変更 | 該当機能だけ silent fail | Elements パネルでセレクターと DOM を照合 |
| TikTok DOM 変更 | 該当機能だけ silent fail | F-003 余地（DOM mismatch 検知未実装） |
| chrome.tabCapture user gesture 要件 | 新規タブで音量ブースター初回適用失敗 | popup を開く操作が user gesture になる |
| chrome.tabs.captureVisibleTab 2fps 上限 | Loupe で再キャプチャ間隔 500ms に強制 | 仕様内、ユーザー UX 影響軽微 |
| Memory Saver でタブ freeze | 音量ブースターが停止 | 復帰でユーザーが popup 再操作 |

---

## 4. Firefox AMO 初回登録

初回は AMO Developer Hub（https://addons.mozilla.org/developers/）の「Submit a New Add-on」から、検証済みFirefox XPIを登録する。`manifest.firefox.json` のGUIDを維持し、categoriesは `other`、licenseはMITとする。共通PowerShell publisherは登録済みGUID専用で、未登録の404では停止する。

初回登録後はCIの `publish-firefox` が最終XPIを検証し、verifier receiptのSHA-256と同じsnapshotだけをネイティブHTTPで提出する。受付応答を確定できない通信断・不正応答・重複は失敗として止める。承認待ちを成功化する処理はなく、CI成功は人手レビュー承認・ストア公開と区別する。

---

## 5. AMO listing 更新の注意

API 経由で送る `<ul>` 等の HTML は `&lt;ul&gt;` としてエスケープ保存される（plain text 化）。リッチ HTML 表示は AMO Dashboard のリッチテキストエディタ経由のみ可能。

`webstore/store-listing.firefox.{ja,en}.txt` は絵文字 + `・` 等で plain text 構造化済み。

---

## 6. テストの単一情報源

`test/actions.test.js` の「FEATURES 件数の固定アサート」テスト群が **ドキュメント整合性の単一情報源**。件数を増減する場合は以下を必ず同時更新する:

1. `src/lib/actions.js` の FEATURES 配列
2. `_locales/{en,ja}/messages.json` の label/desc
3. `test/actions.test.js` のアサート値
4. `AGENTS.md` の Architecture / Important Patterns / Key Files 記述
5. `README.md` / `README.en.md` の機能列挙
6. `docs/privacy-policy.{md,en.md}` の storage 説明
7. `webstore/store-listing.{,en,firefox.ja,firefox.en}.txt` の機能リスト
8. `webstore/store-assets.json` の件数表記（14 機能・YouTube 42 サブ機能・カラー履歴 20 件。スクリーンショット生成で焼き込まれる。`test/actions.test.js` が正本と照合する）

`bun --bun run test` で件数 drift を CI 検知できる。

---

## 7. インシデント記録

過去のインシデントは `memory-bank/WebRestrictionRemoval/progress.md` と `activeContext.md` を参照。重大なものは本ファイルに追記。

### 既知の事故事例

- **新機能追加時の永久 OFF 化バグ防止 (歴史的教訓)**: 過去に `normalizeSettings` / `toStorageRecord` / `notifyContentScripts` / popup の `chrome.storage.local.get` リスト / `APPLY_SETTINGS_KEYS` のいずれかへの追加忘れで、popup から ON にしても storage に書き戻されず永久 OFF 固定になる事故があった。新機能追加時は [AGENTS.md](../AGENTS.md)「設計の起点」と「APPLY_SETTINGS 経路の partial payload 防御」の 6 ポイントチェックリストを必ず通す。`test/actions.test.js` の SettingsSchema / popup get list drift 検知で構造的に防御済み。
