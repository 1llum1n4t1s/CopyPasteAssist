# 主要ファイルと維持する境界

- `manifest.json` / `manifest.firefox.json`: Chrome / Firefox の MV3 設定。Firefox は `offscreen` / `tabCapture` を除き、専用の `volume-booster-mes.js` を追加する。両 manifest の script 読込順を保つ。
- `src/lib/actions-core.js` / `actions-video.js` / `actions-loupe.js` / `actions-volume.js` / `actions.js`: 依存順に分割した設定・公開定数の正本。各注入エントリで共通→必要な定義を読み込み、全サイトにはサイト用定義を載せない。公開名は `test/actions.test.js` の `required` 配列で検証。`scan-runner.js`、`cleaner-core.js`、`audio-pipeline.js` は走査、設定購読、音声処理を共有する。
- `src/lib/memo-crypto.js` / `src/background/memo-service.js` / `src/background/memo-sync.js`: メモ帳の暗号（`MemoCrypto`）・port `vuora-memo` 経由の暗号化保存・`storage.sync` 同期。平文は storage・ログに出さず、port は `SenderCheck.isFromPopup` で検証、同期は `settings-sync.js` と独立（`vuora.memo.v1.`）。`importScripts`（background.js）と Firefox `background.scripts` に `memo-crypto.js` → `memo-service.js` → `memo-sync.js` を settings-sync.js の後・background.js の前に同順で置く。仕様は [docs/design/memo.md](../design/memo.md)。
- `src/content/crop-core.js`: ゲーム画面拡大の範囲の計算と範囲エディタの共有部品（`globalThis.__cpaCrop`）。YouTube 用（`youtube-game-crop.js`）と YouTube 以外の全サイト用（`video-crop.js`）の両方の注入エントリで、利用するスクリプトより先に読み込む（サイト用定義の `actions.js` は全サイトへ載せないため、ここに置く）。二重に読み込まれても再評価しない。
- `src/content/early-framework.js` と各サイトの early script は、master と対象機能が明示的に ON と確認されるまで表示を変更しない。X のセレクタはロケールで変わる aria-label の文言に依存しない。
- `src/background/background.js`: 送信元検証、設定配信と音量制御。Chrome の音量処理は `src/offscreen/`、Firefox は `src/content/volume-booster-mes.js`、DSP は共有。Firefox の DRM 保護メディアと bypass の注意点は [references/patterns.md](../../references/patterns.md) の音量ブースターのパターン。
- `src/shared/kagayoi-support-*`: `@kagayoi/support-extension` の exact 固定版の逐語同期物。MV3 のためリモート JavaScript は実行せず、配置・配色は popup 側で行う。

## 旧呼称 drift check

旧称は `docs/privacy-policy.en.md` の `formerly` 表記・`docs/privacy-policy.md` の「旧称:」表記（意図的な改名履歴）以外に残さない。

```bash
rg -i "WEB閲覧アシスト|Web Viewing Assist|Web Restriction Removal Helper" -g '!node_modules' -g '!*.lock'
```
