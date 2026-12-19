# YouTube 系のテストファイル

概要は [test-files.md](test-files.md)。

| ファイル | 担当 |
|---|---|
| `test/subscriptions-relevant.test.js` | 登録フィード「関連が強い」欄の非表示と復元 |
| `test/youtube-guide-subs-main.test.js` | 左ナビ登録欄の MAIN world 読み取り（旧 guide の section と新 guide の折りたたみ欄の container・sectionIndex・sort・配信中・NEW の抽出と postMessage 契約） |
| `test/subs-leftnav-plan.test.js` | 登録チャンネルの guide payload の正規化と、左ナビの並び（配信中先頭・feed の追加分・不正項目の除去・第 3 引数 feedLive による guide 外の配信中の先頭寄せ）と `parseSubsFeedLive`（/feed/subscriptions の ytInitialData から配信中の ID・ハンドルを抽出） |
| `test/subs-leftnav-render.test.js` | 左ナビの自前コンテナの描画・冪等性・OFF 復元・応答待ちと遷移・登録欄の特定・ytInitialData の採否・配信中の取得（/feed/subscriptions 1 ページ目: OFF・条件外で要求 0、3 分 TTL、同時 1 本、遷移後の古い結果の破棄、OFF での中止、失敗時の待ち、guide 外の配信中の描画） |
| `test/youtube-ng-words.test.js` | NG ワードの content script（一覧・終了画面の非表示と復元、自動再生のキャンセル、Shorts の送り） |
| `test/youtube-unsubscribed-home.test.js` | ホームの未登録チャンネル非表示の content script（隠す／戻す、一覧を確定できないときの非適用、取得とキャッシュの条件、自動読み込みの停止と再開） |
| `test/youtube-playlist-reverse.test.js` | 再生リスト逆順再生の MAIN 側判定と heartbeat 途絶時の撤去 |
| `test/youtube-game-crop.test.js` / `crop-core.test.js` / `youtube-game-crop-render.test.js` | ゲーム画面拡大の純粋な計算（共有部品 `__cpaCrop` の正規化・変換と YouTube 固有の GAME_CROP）/ ハンドルでの調整の計算（resize・move・吸着・当たり判定）/ 本番ソースを vm で動かした描画（render / applyToVideo）と範囲の指定・調整・確定の流れ。YouTube 以外のサイト用の `video-crop.js` は vm 試験を持たず、実ブラウザで確認する |
| `test/video-crop.test.js` | YouTube 以外の動画のゲーム画面拡大（`video-crop.js`）の有効化の切り替え（保存値・通知・OFF→ON で範囲を当て直す）、範囲の確定から映像への適用と復元、黒帯除去・回転を外す目印、送信元の検証、YouTube 本体の除外 |
| `test/video-tools.test.js` | YouTube 以外の動画の再生速度・PiP チップ（`video-tools.js`）の有効化の切り替え、速度の段階と両端、PiP の出し分け、送信元の検証、OFF での撤去、YouTube 本体の除外 |
| `test/video-rotate.test.js` | 動画の回転の適用・復元（元の inline 値の退避）、対象動画の選び方、送信元の検証、ページ破棄での復元、ゲーム画面拡大の間の transform での回転と復帰（倍率の計算は `actions-video.test.js`） |
| `test/live-chat-collapse` / `video-adjustments` / `loupe-bodyless` / `loupe`（`.test.js`） | ライブチャット折りたたみ、ガンマ補正・黒帯除去の OFF 時非接触と復元、body 無し文書でのルーペ起動、ルーペのライフサイクル・キャプチャ・Blob URL 管理 |
| `test/youtube-broadcast-clock` / `youtube-player-overlay` / `youtube-rotate-chip` / `youtube-player-controls` / `youtube-player-controls-main`（`.test.js`） | 配信時刻オーバーレイの描画追従と撤去、プレイヤー操作・ゲーム画面拡大・配信時刻が共有する表示先（登録の通知）と、そこへ相乗りする動画の回転チップ、isolated world の橋渡しと設定パネル、MAIN world のプレーヤー操作エンジン |
| `test/youtube-playlist-reverse-ui` / `youtube-shorts` / `youtube-early`（`.test.js`） | 再生リスト逆順の isolated world 側、Shorts 関連 content script、ライブチャット枠の先制非表示 |
| `test/youtube-notebooklm-{lifecycle,load,page,panel,send}.test.js` / `actions-notebooklm.test.js` / `background-notebooklm.test.js` | NotebookLM 連携（YouTube 側の寿命・読み込み・ページ判定・パネル・送信、設定の正規化、background の一覧・送信・アカウント列挙と送信元検証） |
| `test/actions-color-picker` / `actions-image-downloader` / `actions-loupe-volume` / `actions-normalizers` / `actions-video` / `actions-youtube`（`.test.js`） | actions の機能別の正規化・既定値・マージの境界値（`actions.test.js` の分割分） |
