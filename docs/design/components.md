# 主要コンポーネントと責務

[DESIGN.md](../../DESIGN.md) から分割した詳細です。

| コンポーネント | 責務 | 境界 |
|---|---|---|
| `src/popup/` | 10タブの設定 UI、設定の復元・保存、即時適用、カラーピッカー、メモ帳、問い合わせ導線 | サイト DOM は直接操作せず、設定と操作要求を storage または background へ渡す |
| `src/lib/actions-core.js` / `actions-video.js` / `actions-loupe.js` / `actions-volume.js` / `actions.js` | 共通の Actions・StorageKeys、用途別の機能定義・純粋関数、SettingsSchema の単一情報源 | ブラウザ固有ライフサイクルを持たない。DOM 操作は、2 つの content script が共有する挿入行 `AmazonProductBar`（`document` を引数で受け取る）だけの例外とする |
| `src/background/background.js` | popup / content script の sender 検証、設定配布、ルーペ撮影、Chrome 音量処理の調停、Gemini Notebook RPC、設定移行 | UI とサイト DOM を持たず、権限が必要な処理を集約する |
| `src/content/` | サイト別 DOM / CSS 適用、動画要素処理、HUD、画像ダウンロード | 対象 URL とフレームを manifest で限定し、機能 OFF または context 失効時に状態を戻す |
| `src/lib/memo-crypto.js` / `src/background/memo-service.js` / `src/background/memo-sync.js` | メモ帳の暗号（`MemoCrypto`）、popup との port `vuora-memo` 経由の暗号化保存、`storage.sync` との同期 | 平文は popup と service worker のメモリ内だけに置く。port は `SenderCheck.isFromPopup` で検証（[メモ帳](memo.md)） |
| `src/offscreen/` | Chrome の tabCapture 音声ストリームと AudioContext / DSP graph の維持 | Chrome 専用。Firefox manifest からは offscreen / tabCapture を除外する |
| `src/lib/audio-pipeline.js` | Chrome / Firefox で共有する DSP graph 構築と設定適用 | キャプチャ方法とメディア要素検出は呼び出し側が担当する |
| `src/lib/scan-runner.js` / `src/lib/cleaner-core.js` / `src/content/early-framework.js` | DOM 監視、設定購読、document_start の先制非表示に共通するライフサイクル | サイト固有セレクタと表示内容は各 content script に残す |
| `src/shared/kagayoi-support-*` | 問い合わせフォームと評価導線 | `@kagayoi/support-extension` の exact 固定版から同梱するコピー。製品固有の配置・配色だけを popup 側で与える |
| `_locales/<9 言語>/` | popup と注入 UI の利用者向け文言 | `chrome.i18n` を経由し、未対応言語は英語へフォールバックする。popup のヘッダーで選んだ言語は `Localizer`（共通モジュール `src/shared/ui-localizer.js`）が `chrome.i18n` を差し替えて優先し、選択（`uiLanguage`）・辞書（`uiMessages`）・作成時の版（`uiMessagesVersion`）は端末内にだけ置く（同期・バックアップ対象外）。更新後は辞書を作り直す |
| `test/` | 純粋関数、公開定数、機能件数、構文、manifest 差分、DSP、問い合わせ契約の drift 検知 | 実サイト DOM の時点依存挙動は手動・実ブラウザ確認で補う |
| `../vps-web/lp/privacy/` | `https://privacy.kagayoi.com/vuora`（LP は撤去済み。プライバシーページのみ集約） | Cloudflare Workers Static Assets の `vps-web-lp` が配信し、拡張の API backend にはならない（[製品ページの配信先](lp-hosting.md)） |

## popup

アイコンレール、数字キー、サイトへの追従、通知と Undo などの画面仕様は [popup の画面構成](popup-layout.md) を、動き・角丸・フォーカス枠などの共通値は [popup のデザイントークン](popup-design-tokens.md) を参照してください。
