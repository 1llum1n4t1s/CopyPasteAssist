# サイト別・メディア機能のテストファイル

概要は [test-files.md](test-files.md)。

| ファイル | 担当 |
|---|---|
| `test/instagram-cleaner.test.js` / `instagram-video-controls.test.js` | Instagram のコメントと本文の分離・動画再生抑止と個別解除・リダイレクト通知・Space/repeat とシーク操作、OFF・context 失効時の復元 |
| `test/image-downloader.test.js` | TikTok の挿入先、共有コンテナ内の画像別ボタンの所有・URL・位置・撤去 |
| `test/vitrina-checks` / `vitrina-compose` / `vitrina-config` / `vitrina-png`（`.test.js`） | `webstore/vitrina/lib/` の純粋関数: 画像の検査（フォント不一致・UI 欠け・寸法）、テンプレート差し込みとスライド本文、設定の検証と文言解決、PNG の RGB 変換と JPEG 寸法（差し込み値に別のプレースホルダーが含まれる場合の希望挙動は `it.skip` で記録） |
| `test/wikipedia-reader-layout` / `wikipedia-reader-parts` / `wikipedia-reader-render`（`.test.js`） | wikipedia-reader.js の新レイアウトの移設と復元、目次・参照プレビューなどの部品、render と後始末 |
| `test/wikipedia-reader-surfaces.test.js` | テーマと食い違う面の置換、省略した図表のボタン、サイトの明暗指定の同期、脚注カードのリンク組み直しと表示の譲り合い |
| `test/amazon-delivery-total` / `amazon-product-badges` / `x-tiktok-cleaner` / `x-tiktok-early` / `instagram-early` / `volume-booster-mes`（`.test.js`） | 定期おトク便の配送合計、ランキング移動と販売元バッジ、X・TikTok のクラス付与と pre クラス、Instagram の先制リダイレクトと非表示、Firefox 専用 MediaElementSource 方式の音量ブースター |
| `test/image-downloader-source` / `image-downloader-host` / `image-downloader-download`（`.test.js`） | 対象にできる画像の判定（srcset の既知不具合は `it.skip` で記録）、画像とボタン挿入先の判定、ダウンロード処理 |
| `test/background-apply-settings` / `background-loupe-capture` / `background-messages` / `background-volume`（`.test.js`） | APPLY_SETTINGS とショートカット、ルーペの captureVisibleTab 中継、保存系メッセージの送信元・入力・世代検証、音量ブースター制御 |
