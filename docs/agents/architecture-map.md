# アーキテクチャの入口

設計の正本は [DESIGN.md](../../DESIGN.md)、機能別の実装詳細は [references/architecture.md](../../references/architecture.md)、変更時の落とし穴は [references/patterns.md](../../references/patterns.md)（Firefox 対応、設定配信、メッセージング、Observer、外部 fetch、ロケール、テストと既知の課題）。変更対象の節だけ読む。

## 触る対象と読む節（references/architecture.md）

| 触る対象 | 読む節 |
| --- | --- |
| ポップアップ UI、設定トグル | Popup |
| Wikipedia 閲覧調整 | Wikipedia 閲覧調整 |
| Service Worker、メッセージング、設定配信 | Background |
| 音量ブースター（Chrome 経路） | Offscreen / 音量ブースター (tabCapture 経路) |
| YouTube Shorts 除去 | YouTube Shorts Removal |
| YouTube 検索・DOM 系 | YouTube 機能拡張 |
| 動画のガンマ補正 / 黒帯除去 / 回転 | 動画ガンマ補正 / 動画の黒帯除去 / 動画の回転 |
| ルーペ | ルーペ |
| Amazon 系 | Amazon 各節 |
| Instagram / TikTok / X のクリーナー | 各クリーナー節 |
| Gemini Notebook 送信 | Gemini Notebook 送信 |
| 配信時刻オーバーレイ / 再生リスト逆順再生 / ゲーム画面拡大 | 同名の節 |

## 設定キーと保存経路

設定キーや保存経路を変更するときは、DESIGN.md の[任意の PC 間同期](../../DESIGN.md#任意のpc間同期)と[手動の設定バックアップ](../../DESIGN.md#手動の設定バックアップ)を読み、`src/background/settings-sync.js` の同期対象・競合解決単位と `src/lib/settings-backup.js` の許可リスト・既定値・検証規則を確認する。メモ帳（`memoVault` / `memoKey`）は許可リスト方式のバックアップに含めず、設定同期とは別系統の `src/background/memo-sync.js`（`vuora.memo.v1.`）が扱う（[docs/design/memo.md](../design/memo.md)）。共有スクリプトの追加時は Chrome の `importScripts` と Firefox manifest の `background.scripts` の読み込み順を照合する。

## Instagram

非表示・動画操作・画像保存を変更するときは [DESIGN.md のサイト内 DOM と操作 UI の所有境界](../../DESIGN.md#サイト内-dom-と操作-ui-の所有境界)を確認する。`bun --bun run test` に加え、実ブラウザで投稿詳細・モーダル・SPA 遷移、入力中とボタン・リンクにフォーカスがあるときの Space、リダイレクト後の通知と「今回だけ開く」、動画ブロックの個別解除、機能 OFF 時の復元を確認する。DOM fixture の成功だけで実サイトの操作性を検証済みとしない。

## popup と設定・ローカライズ

- popup は 10 カテゴリを左端のアイコンレール（`#categoryRail`。ボタンが `TAB_REGISTRY` のタブそのもの。矢印キー対応、稼働中は点）で切り替える。幅は 496px。順序は `PopupTabs.ALL`、最後のタブは `POPUP_LAST_TAB` に永続化。サブタブは調整の オーディオ / 映像だけで、YouTube / Instagram / X / TikTok のカテゴリは見出し付きの縦の群（`_buildAccordionCategories`。YouTube と Instagram は見出しを開閉ボタンにし、開閉は保存しない。群が 1 つだけなら見出しなし）。親が ON のとき実装上含まれる子機能（X の右ペイン、Instagram のホームのストーリー段）は popup が子を disabled にして理由を添える。サブタブは `POPUP_LAST_SUBTAB`（親タブ id → サブタブ id）に永続化し、`PopupTabs.normalizeSubTabs` で形を正規化、保存済み id が無ければ先頭にフォールバック。1 キーに複数タブ分が相乗りするので書き戻し前に storage の現在値を再取得してマージする。
- 設定は `chrome.storage.local` の boolean / 数値キー。UI は Chrome i18n API で 9 言語（en / ja / zh_CN / zh_TW / ko / es / fr / de / pt_BR。合う言語が無ければ英語）。`_locales/<言語>/messages.json`（`en` が正本）が単一情報源で、popup 静的テキストは `data-i18n`、動的テキストと content script の注入テキストは `chrome.i18n.getMessage()`、言語選択は `Localizer`（`src/shared/ui-localizer.js`）が担う。コードコメント / `console.log` は日本語のまま。
