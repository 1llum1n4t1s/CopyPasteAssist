# 権限を伴う機能

[DESIGN.md](../../DESIGN.md) から分割した詳細です。

- ルーペは content script から background へ撮影を要求し、`captureVisibleTab` の JPEG を Blob URL に変換してレンズへ表示します。撤去時に Blob URL を解放します。
- Gemini Notebook 送信は content script が対象 URL を組み立て、background が NotebookLM との cross-origin RPC と送信後タブの生成を担当します。
- 問い合わせは popup の同梱 Web Component から `support.kagayoi.com` へ送信します。認証セッションは拡張オリジンの `localStorage` に、入力中の下書き（確認コードと認証トークンを除く）は `storage.session` に保持し、Firefox では本文送信前に optional の `personalCommunications` 許可を要求します。

## 設計判断: 問い合わせ部品は正本からローカル同梱する

共通 UI と API 契約は `@kagayoi/support-extension` に集約し、このリポジトリでは exact version と同期結果を保持します。これにより複数拡張の挙動を揃えつつ、MV3 のリモートコード禁止を満たします。代わりに package 更新時の同期漏れが生じうるため、専用 check と契約テストを置きます。
