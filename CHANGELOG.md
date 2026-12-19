# 変更履歴

Git のバージョン記録・コミット差分と既存の変更履歴をもとに、確認できた版ごとの変更点をまとめています。「Git 記録日」は公開日ではありません。番号の欠番だけから未確認のリリースは補っていません。

## [Unreleased]

## [1.2.7] — Git 記録日: 2026-12-19

- YouTube が左ナビを新しいレイアウトに変えたことへの追従。「左ナビに登録チャンネル一覧を差し込む」「ショート導線の非表示」が新しい左ナビでも動くようにしました。新しい左ナビでは、登録チャンネルの並べ替えの変更が反映されるまで最大 24 時間かかります。
- お問い合わせフォームで入力中の下書きを、ブラウザを閉じるまで一時的に保持するように変更。popup を閉じて開き直しても本文が消えず、送信後には消えます。
- お問い合わせフォームの画面で、入力欄の中で押したまま外側の背景で離したときに、フォームが閉じてしまう問題を修正。背景を押して離したときだけ閉じるようにしました。

## [1.2.6] — Git 記録日: 2026-12-15

- Instagram / TikTok の挿入・操作機能を見直し。Space が、ボタンやリンクにフォーカスがあるときに動画へ奪われる問題を直し、動画にフォーカスがあるときだけ効くように変更。シークバーの矢印キーは 5 秒刻みになり、再生中は操作がないと薄くなり、フォーカスの輪郭も見やすくしました。
- Instagram の「Reels 削除」「Explore 削除」が、共有された個別のリールやハッシュタグ・場所・検索のページまで飛ばしていた問題を修正。飛ばしたときは理由と「今回だけ開く」を示す通知を出します。
- 「投稿内の動画ブロック」が投稿全体を薄く覆っていた表示をやめ、動画の枠だけを置き換えて「この動画を再生」で 1 本ずつ解除できるように変更。
- 画像のダウンロードボタンで、保存の失敗と完了を表示し、処理中もフォーカスが外れないように変更。リンクの中に入れ子だったボタンの配置、タッチ端末での表示、動きを減らす設定、フォーカスの輪郭も直しました。
- popup の Instagram の機能を「隠す」「移動と再生を止める」「動画・画像の操作を足す」の 3 群に分けて折りたたみ式にし、各説明文を実装用語のない言葉に書き直しました。「ストーリーを開こうとするとホームへ戻す」が「ホームのストーリー段非表示」を含むことも表示します。
- Instagram の「新規メッセージカウンター非表示」で、英語・日本語以外の表示でも、メッセージの入口に付く数字だけのバッジを隠すように変更。
- Amazon の「ランキングへ移動」と「販売元・出荷元」を、商品名と著者の下の 1 行にまとめ直し、タイトルを押し下げないように変更。ランキングは橙色の購入ボタンに似たボタンをやめ、白地の補助リンク「売れ筋ランキング 2,518位 人工知能 ›」にして、Amazon のリンク色に上書きされて文字が読みにくくなる問題も修正。
- 「販売元・出荷元」の判定を見直し。Amazon 直販の書籍が「販売元未確定」になる誤判定を直し、色と絵文字だけだった判定を見出しの文字（Amazon 直販／マーケット出品・Amazon 出荷／マーケット出品／直販か確認できません）と単色アイコンでも伝えるように変更。出荷元が取れないときに販売元と同じだと推定して表示するのをやめた。
- 「定期おトク便の合計」の名前を実態に合わせて「配送ごとの合計」に変更。取得中・確定・推定を含む・失敗で見た目を分け、失敗時は再読み込みで再試行できると案内。前回価格で補った商品数も注記。
- 「Wikipedia デザイン変更」で、記事の題名の下に並ぶ「ページ」「ノート」「閲覧」などのボタンの文字が上に寄る問題を修正。文字がボタンの上下中央に収まるように

## [1.2.5] — Git 記録日: 2026-12-15

- 「Wikipedia デザイン変更」の暗い配色で、メインページやテンプレートに白い面が残る問題を修正。背景の画像は残したまま、面と文字の色を配色に合わせる
- 画像をクリックしたときは Wikipedia 標準の拡大表示を優先。自前の拡大表示には「ファイルページを開く」を追加。脚注のカードは標準の脚注プレビューが出ていないときだけ表示し、リンクも押せるように
- 長い基本情報は先頭だけを表示し、「すべて表示」で開けるように。表示範囲の設定で省いた図表は、その場のボタンで表示できる
- 印刷をどの配色でも白地に黒字にし、基本情報や幅の広い表が欠けないように
- ポップアップの Wikipedia の項目を並べ替え、「外観を既定に戻す」と、「記事の幅」が効かないときの理由の表示を追加。「表示設定」は「表示」に、項目のまとまり「表示」は「表・画像の表示」に名称を変更
- Wikipedia の調整を OFF にしたり配色を切り替えたりしたとき、ページへ加えた変更が元に戻るように

## [1.2.4] — Git 記録日: 2026-12-13

- 「ライブチャット欄非表示」をオンにしていると、YouTube 純正の「質問」（Gemini）を開いた直後に閉じられて使えない問題を修正。ライブチャット以外のパネルは閉じないように

## [1.2.3] — Git 記録日: 2026-12-12

- 「ゲーム画面拡大」で拡大している動画も、90 度回転できるように。これまでは拡大中に回転を押しても反映されず、拡大をやめるまで回らなかった（配信アーカイブなど、チャンネルの拡大範囲が自動で使われる動画で回転できないように見えていた）。拡大した範囲ごと、その中心を軸に回り、枠に収まる大きさに縮む
- お問い合わせフォームで、不具合の調査のためにブラウザ・OS の種類とバージョン、CPU アーキテクチャを送るように（Firefox では許可した場合のみ）。プライバシーポリシーに送信項目を追記

## [1.2.2] — Git 記録日: 2026-12-11

- YouTube の動画のオーバーレイに「動画の回転」（左へ 90° / 右へ 90° / 元に戻す）を追加。プレーヤー操作・ゲーム画面拡大・配信時刻のどれかがオーバーレイを出しているときだけ、同じ枠に並ぶ（回転だけでは出さないので、初期状態の表示は変わらない）
- ポップアップを閉じて開き直したとき、前回開いていたカテゴリ（「調整」など）を必ず開くように。YouTube・X などを開いているときにそのサイトのカテゴリへ切り替わり、前回の表示が忘れられたように見える問題を修正

## [1.2.1] — Git 記録日: 2026-12-10

- 「ゲーム画面拡大」で、範囲を確定する前に調整できるように。囲んだ範囲の角・辺のハンドルを引っ張って大きさを、内側をドラッグして位置を変えられ、「確定」（Enter）で保存、「キャンセル」（Esc）で取り消す。動画の端の近くは端へ吸着するので、端まで囲みやすい。「範囲を変更」は保存済みの範囲から調整を始める
- ポップアップの「調整」→「映像」に「動画の再生速度・PiP」を追加（初期状態は OFF）。ON にすると、YouTube 以外のサイトの動画にポインターを置いたとき左上に、再生速度の変更（0.25〜4 倍）とピクチャー・イン・ピクチャーのボタンが出る。再生速度は保存しない。
- ポップアップの「調整」→「映像」に「動画のゲーム画面拡大」を追加（初期状態は OFF）。ON にすると、YouTube 以外のサイトの動画にポインターを置いたとき右上に「ゲーム画面」ボタンが出て、全画面でも使える（YouTube の「ゲーム画面拡大ボタンを表示」とは別の設定）。YouTube 以外では、指定した範囲はページを読み込み直すまでだけ保持し、保存しない
- 動画の回転とゲーム画面拡大が同じ動画に重なったとき、拡大中は回転を一時的に外し、拡大をやめると当て直すように
- ポップアップ上部のカテゴリ選択ドロップダウンを撤去。カテゴリの切り替えは左端のアイコンレール（と数字キー）だけになり、その分ポップアップの縦が約 56px 空く。カテゴリ名と稼働状況はボタンのツールチップと読み上げで確認できる
- ポップアップの「調整」→「映像」に「動画の回転」を追加。再生中の動画を、左へ・右へ 90 度ずつ回転できる（YouTube 以外のサイトでも使えます。ページを読み込み直すと元に戻ります）

## [1.2.0] — Git 記録日: 2026-12-10

- ポップアップの左端にアイコンレールを追加。上部のドロップダウンを開かなくても、アイコンを押すだけで 10 のカテゴリを切り替えられる（↑↓・Home・End キーや数字キーでも操作でき、動作中のカテゴリには印が付く）
- アイコンレールの追加に合わせてポップアップの幅を 460px から 496px に広げ、上部のカテゴリ選択の余白を詰めた

## [1.1.22] — Git 記録日: 2026-12-08

- YouTube に「ホームの未登録チャンネルを非表示」を追加（初期状態 OFF）。登録していないチャンネルの動画をホームで非表示にする
- ポップアップの「NG ワード」の入力欄を、「NG ワード」のスイッチのすぐ下へ移動
- ポップアップの「除外中のチャンネル」の欄を、「チャンネルブロックリスト」のスイッチのすぐ下へ移動し、長いチャンネル名があると画面が横にはみ出す不具合を修正

## [1.1.21] — Git 記録日: 2026-12-07

- YouTube に「NG ワード」を追加。タイトルかチャンネル名が一致する動画を一覧や終了画面で非表示にし、Shorts は次へ送り、自動再生の次の動画はキャンセル（初期状態 OFF。設定のバックアップと同期の対象）
- ポップアップを拡大表示したとき、右端が切れる問題を修正
- YouTube の「ゲーム画面拡大」で、動画の黒帯除去を併用すると拡大する範囲がずれる問題を修正（範囲の指定中と拡大中は黒帯除去を止めます）
- 「ゲーム画面拡大」で、チャンネル欄の読み込み前に指定した範囲が消える問題と、別の動画へ移った直後の操作が前のチャンネルの範囲を書き換えうる問題を修正

## [1.1.20] — Git 記録日: 2026-12-07

- ポップアップのカテゴリを「サイト別」「ツール」「設定」に分け、Amazon を「調整」から独立。数字キー（1〜9、0）で切り替えられ、動作中の機能数や音量も一覧に表示
- YouTube・X・Instagram・TikTok・Wikipedia・Amazon を開いているときは、ポップアップをそのサイトのカテゴリから表示するように変更
- YouTube の機能一覧を開閉式、Instagram の機能一覧を見出し付きの一覧に変更し、長い説明を「詳細」に収納
- 機能を ON にしても個別機能が 1 つも選ばれていないときに警告を表示。X の「右ペイン」の非表示に含まれる個別設定は、重ねて操作できないように変更
- 設定のインポート前に上書きする内容の確認を追加し、ファイルサイズ・JSON 形式・バージョンの誤りを区別して表示
- カラーピッカーの履歴をすべて削除したとき、5 秒以内なら元に戻せるように変更（カテゴリの切り替え、色の追加、ポップアップを閉じる操作で確定）
- 音量の上限、イコライザーとカラーパレットの現在値を数値で表示。音量ブースターが OFF のときは詳細設定を折りたたみ、操作結果の通知はスクロールしても下端に表示
- 操作できない設定やボタンの表示を、半透明から破線の枠に変更し、文字と枠を見分けやすく改善
- ポップアップの小さな文字を 12px 以上、操作できる範囲を 24px 以上に広げ、各言語の長いラベルの折り返しを調整
- カラーピッカーでコピーに失敗したときや入力した色の形式が誤っているときなどの通知が、画面に表示されなかった問題を修正（警告は 5 秒で消えます）
- 音量・動画ガンマ補正・ルーペのスライダーで名前と現在値を読み上げるようにし、元に戻すボタンに説明を関連付け
- キーボード操作のフォーカス枠を不透明にして見やすくし、Windows のハイコントラスト表示に対応
- 通知帯と空の注記の余白、「詳細」の押せる範囲を調整

## [1.1.19] — Git 記録日: 2026-12-05

- ポップアップの見た目を整理し、ルーペ・音量ブースター・設定適用のエラー表示から警告記号を外したほか、評価ボタンの文言を「Vuora を評価する」に変更

## [1.1.18] — Git 記録日: 2026-12-03

- YouTube の左メニューの登録チャンネル欄で、YouTube が配信中の情報を返す上位100件に入らない配信中チャンネルも先頭寄りに表示するため、登録フィードの1ページ目を読み取って補うように変更（ON で名前順以外の並べ替えのときだけ、3分に1回まで）。あわせて設定名を変更。OFF の挙動は変わりません

- ポップアップに「メモ」タブを追加。複数行のメモを 1 つ書き留められ、端末内では暗号化して保存します。設定同期を ON にするとメモも同期され、別の端末と同時に編集して競合したときは、退避した内容を末尾に追加するか破棄するかを選べます

## [1.1.17] — Git 記録日: 2026-11-30

- YouTube の左メニューに全件表示する登録チャンネルを、登録チャンネル一覧の並べ替え（関連度順・新しいアクティビティ順・名前順）に合わせて並べるように変更
- ライブ配信中のチャンネルを左メニューの一覧の先頭に表示し、配信中の印を付けるように変更
- 左メニューの現在のページとマウスを乗せたときの表示を YouTube 本来の見た目に近づけ、YouTube をライトテーマ・OS をダークにしているときに文字が見えにくくなる問題を修正

## [1.1.16] — Git 記録日: 2026-11-18

- 表示言語の切り替えを、他の Kagayoi 拡張機能と共通の仕組みに統一
- アイコンをガラス調の新しいデザインに変更
- ストア掲載の説明文と画像を9言語分用意

## [1.1.15] — 2026-11-15

- YouTube に「再生リストを逆順で再生」を追加しました。Part10 → Part1 のように逆向きに登録された再生リストを、再生リスト欄の「逆順: ON/OFF」ボタンや再生リストページの「逆順で再生」から、最後の動画から順に再生できます。次へ・前へ・自動再生も逆向きになり、並びも逆に表示します。
- YouTube に「ゲーム画面拡大」を追加しました。配信者が画面の一部にゲーム映像を置いている配信で、ドラッグで囲んだ範囲だけをプレイヤー全体に拡大します。範囲はチャンネルごとに端末内へ保存し、同じチャンネルの動画で自動的に使います。
- 表示言語を 9 言語（英語・日本語・中国語〈簡体字・繁体字〉・韓国語・スペイン語・フランス語・ドイツ語・ポルトガル語〈ブラジル〉）に増やしました。ブラウザの言語に合わせて切り替わるほか、ポップアップのタイトル横で選ぶこともできます。
- Wikipedia 閲覧調整の新しい記事レイアウトを作り直しました。「表示」パネルは折りたたみの「表示設定」にまとめ、基本情報が長い記事でも下の内容と重ならないようにしました。
- 拡張機能の無効化・更新の後に TikTok・X の表示調整が残る、Instagram のいいね数が後から表示されると隠れない、本文のない文書でルーペが起動したまま固まる、などの問題を修正しました。

## [1.1.14] — 2026-11-13

- YouTube のプレイヤー上の操作を作り直しました。画質・音量・速度・ライブ指標・配信時刻を操作バー直上の小さなチップに1行で並べ、動画を大きく覆わないようにしました。
- その他の設定は歯車ボタンから上に開くパネルにまとめ、開いている間も画質などを切り替えられます。Esc キーやパネル外のクリックで閉じ、狭いプレイヤーでは表示を自動で詰めます。
- ライブ指標を設定の中からツールバーへ移し、すぐ確認できるようにしました。
- 一時停止の直前に配信時刻の表示が古い時刻のまま残ることがある問題を修正しました。
- 拡張機能の更新・無効化後に、YouTube 登録チャンネルの並べ替えラベル修復処理が残り続けないようにしました。
- Firefox 版で 1.1.13 の提出が完了していなかったため、1.1.13 の変更を含めて配信します。

## [1.1.13] — 2026-11-06

- Web ページで読み込む共通定義を必要なものに絞り、動画ガンマ補正・黒帯除去が OFF のときの不要な処理を省きました。
- チャンネル除外リストの解除操作後も、キーボードフォーカスを同じ項目や次の項目へ引き継ぐようにしました。
- Gemini Notebook 送信パネルで、一覧の更新や読み込み失敗によって操作中の項目がなくなったとき、フォーカスを次の操作先へ戻すようにしました。
- ストア掲載の機能数と初期 OFF の説明を現行仕様に合わせ、紹介画像のポップアップや拡大表示が切れる箇所を修正しました。
- 配信時刻オーバーレイを含む YouTube の追加取得について、通信条件や送信情報、キャッシュの扱いをプライバシーポリシーに追記しました。

## [1.1.12] — 2026-11-03

- 「Wikipedia 閲覧調整」を追加しました。検索・目次・記事・基本情報を中心にページを組み直し、配色、本文／見出しの書体、記事幅、文字サイズ、行間などを調整できます。7書体を同梱し、外部からフォントを取得せず利用できます。
- Wikipedia の固定目次、基本情報の折りたたみ、読込済み画像の拡大、リンク／脚注プレビューに対応しました。機能は初期状態で OFF、無効化すると元のページ構造へ戻ります。設定同期と JSON バックアップにも対応します。
- X クリーナーに投稿画像をオリジナル画質で保存する機能を追加し、全10サブ機能になりました。保存ボタンを押したときだけ画像を取得します。
- ポップアップ上部を8カテゴリのドロップダウンへ変更しました。キーボードでもカテゴリを選択でき、最後に使ったカテゴリとサブカテゴリを保持します。
- 設定保存に失敗した場合に、対象の操作を保存済みの値へ戻す処理を改善しました。

## [1.1.11] — 2026-10-30

- YouTube の画質・音量・再生速度を1行の選択欄にまとめ、速度候補を0.25〜2倍に整理しました。
- 動画ページの設定を1つのアコーディオンに集約し、一般設定は2列、ライブ遅延軽減の詳細は全幅の段組みにしました。配信時刻は引き続き外側に表示します。
- 音声設定の適用処理を共通化し、プレイヤー表示とカラーピッカーの不要な処理を削減しました。

## [1.1.10] — 2026-10-30

- YouTube のライブ配信アーカイブを再生リストから切り替えたとき、ライブチャット非表示が適用されず展開されたままになる問題を修正しました。手動でのチャット再表示は引き続き利用できます。
- お問い合わせ部品を更新しました。

## [1.1.9] — 2026-10-30

- YouTube の動画ページ設定をプレイヤーのオーバーレイから変更できるようにしました。画質・再生速度・音量の全候補を表示し、コメント欄・ライブチャット・配信時刻の設定もすぐ切り替えられます。
- オーバーレイをプレイヤー全体の広さに合わせるレスポンシブな配置にし、動画が透ける黒いデザインへ変更しました。
- ライブ遅延軽減の初期値を見直し、ライブ配信の接続モニター機能を削除しました。保存済みの設定と過去の設定バックアップは引き続き読み込めます。
- TikTok で投稿画像がアバターなどに再利用されたとき、画像保存ボタンが残る問題を修正しました。

## [1.1.8] — 2026-10-29

- YouTube の再生位置を含む URL をコピーした際、余分な改行と時刻の文字列が付かないよう修正しました。

## [1.1.7] — 2026-10-28

- 自動歪み防止を有効にしても、音量 3 倍と 1 kHz の持ち上げで出力ピークがフルスケールを少し超えていた問題を修正しました。範囲内の音量はそのままで、超えたサンプルだけを揃えます。
- YouTube のライブ遅延軽減をプレイヤー上から設定できるようにし、設定項目を分かりやすい表現にしました。埋め込み動画での設定保存とプレイヤー操作も修正しました。
- 登録チャンネル一覧の検索や並べ替え、動画の取得・表示を改善しました。
- Instagram のコメント非表示で本文や連続するコメントを正しく扱い、設定 OFF 時に表示を復元するよう修正しました。
- 設定同期と各サイトの表示処理を見直し、遅れて届いた設定による表示や保存の競合を修正しました。

## [1.1.6] — 2026-10-27

- YouTube の画質・再生速度・音量の操作に分類名と設定値、区切りを表示し、接続モニターとアーカイブの配信時刻も同じオーバーレイへ統合しました。
- YouTube プレイヤーのボタン設定は、プルダウン内の「無効」で表示を切り替えられるようにしました。プレイヤー操作スクリプトの読み込みと接続モニターの通信経路も修正しました。
- 設定の読み込みが遅れた際に新しい OFF 操作が巻き戻る問題、画像保存ボタンの読み込み待ち処理の残留、不正な同期値による設定バックアップの失敗を修正しました。Notebook 送信パネルのアクセシビリティ情報も調整しました。
- Amazon 定期おトク便で、注意表示がある配送カードの合計金額欄が縦長に崩れる問題を修正しました。

## [1.1.5] — 2026-10-26

- YouTube 機能拡張に「ライブ遅延軽減」「画質切替ボタン」「再生速度ボタン」「プレイヤー音量ボタン」を追加し、全39サブ機能になりました。ライブ追従や情報表示、表示するボタンと値を個別に設定でき、ブラウザの拡張機能設定からショートカットも割り当てられます。
- YouTube プレイヤーの詳細設定は、画質や数値をプルダウンから選択できます。設定は端末に保存され、設定同期を有効にした場合のPC間同期と設定JSONのバックアップにも対応します。
- 登録チャンネルのサムネイル取得で、一時的な通信失敗を「画像なし」と保存してしまう問題を修正しました。
- お問い合わせフォームの案内・入力エラー・送信結果を英語表示に対応させました。

## [1.1.4] — Git 記録日: 2026-10-22

- Amazon 定期おトク便で、来月以降の価格が表示されない配送も現在の定期便価格を取得して参考合計を表示。現在価格を取得できない商品に前回注文価格を使った場合は、その旨を明記します。
- 商品が揃うまで一部だけの合計を出さず、配送の切替・数量変更・再読み込みに追従。合計欄が配送カードの高さに隠れる問題も修正しました。
- Chrome / Firefox の配布物から各ブラウザで使わない音声処理ファイルを除き、パッケージを小さくしました。

## [1.1.3] — Git 記録日: 2026-10-21

- Amazon 定期おトク便の新しい配送管理画面に対応し、単価×数量の合計を表示。価格のない一覧では管理画面へ案内し、商品が揃っていない間は不完全な合計を表示しません。
- Gemini Notebook のアカウント切替時に古いノートブック一覧が混在する問題を修正。読み込み中や再描画後もキーボード操作のフォーカスを保持します。
- Firefox の音量ブースターで、複数の動画・音声要素が一時的に取り除かれた際の復帰猶予を統一しました。
- 旧YouTube設定の移行に失敗しても設定を失わず、次回の更新時に移行を再試行できるようにしました。
- YouTube 登録チャンネルのサムネイル取得条件をプライバシーポリシーに明記し、リファラを送らない指定を統一しました。

## [1.1.2] — Git 記録日: 2026-09-20

- 利用者向け機能の変更はありません。依存関係の安全性と開発環境を更新しました。

## [1.1.1] — Git 記録日: 2026-09-17

- Instagram に動画シークバーのオプションを追加。有効時はスペースキーで動画を閉じずに再生・一時停止できます。
- Instagram のコメント非表示による本文の巻き込みを抑え、動画ブロック・未読通知の非表示・設定 OFF 時の復元を改善。
- Instagram / TikTok の画像保存ボタンを画像ごとに管理し、複数画像の保存先取り違えや削除済み画像のボタン残留を修正。
- お問い合わせ部品を共通パッケージへ移行。
- 既知の制限: TikTok の写真ビューアでは画像保存ボタンが閉じるボタンと重なる場合があります。動画が表示されない事象は、実ページで別の拡張機能によるレイアウト変更との競合を確認しています。

## [1.1.0] — Git 記録日: 2026-09-09

- 「07 設定」タブを追加し、PC 間同期と JSON のエクスポート・インポートを集約。機能設定・EQ・除外チャンネル・採色履歴・表示タブを別のPCやブラウザへ移せます。
- 生成り・葡萄酒・金の配色を保ちながらポップアップの彩度・明度・角丸・余白を整理。光沢や常時点滅を撤去し、タブ切り替えを短いフェードに変更。

## [1.0.63] — Git 記録日: 2026-09-08

- PC 間の設定同期を OFF にしたとき、処理中の同期によって現在の設定が消える問題を修正。
- YouTube の登録チャンネルページで「関連が強い」を非表示にするオプションを追加。

## 旧開発版 1.1.0 — Git 記録日: 2026-04-18

- v1.1.0 単一トグル化・強制ペースト/コピーを右クリックメニューに集約 (#1)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/fcc8507d06aa1c88ccf44cfbbc1d260d45ad523a) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/728adecec37d6a447c88e5891268dfed8f897d37...fcc8507d06aa1c88ccf44cfbbc1d260d45ad523a)。

## [1.0.62] — Git 記録日: 2026-09-05

- PC 間の設定同期と項目単位の競合解決を追加。
- 問い合わせ用の共通部品と Firefox 同期スクリプトを更新。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/e7ecb8bb35993cec93eaa0d7996a19c5a4518abb) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/e58ae9cd4eebba35651b383eff4b27b1534be8da...e7ecb8bb35993cec93eaa0d7996a19c5a4518abb)。

## [1.0.61] — Git 記録日: 2026-08-30

- 依存関係と問い合わせフォームを更新する
- YouTubeの案内取得失敗時の再試行制御を修正する
- プライバシーポリシーにお問い合わせフォームの取り扱いを追記
- 設定画面に Kagayoi Support のお問い合わせフォームを追加
- Node依存関係を更新 (#46)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/e58ae9cd4eebba35651b383eff4b27b1534be8da) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/3c88fad338ca6d06b15a8d0c6b96cca8def423be...e58ae9cd4eebba35651b383eff4b27b1534be8da)。

## [1.0.60] — Git 記録日: 2026-08-15

- 音量処理とYouTube非同期処理を堅牢化
- eslint を 10.8.1 に更新 (patch)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/3c88fad338ca6d06b15a8d0c6b96cca8def423be) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/5b5a01eade758644d042ae9841fc57a8bbd06f26...3c88fad338ca6d06b15a8d0c6b96cca8def423be)。

## [1.0.59] — Git 記録日: 2026-08-06

- ポップアップで最後に開いたサブタブと NotebookLM のアカウント選択を記憶。
- 海外チャンネル除外の取得回数制御を修正し、依存パッケージの脆弱性へ対応。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/5b5a01eade758644d042ae9841fc57a8bbd06f26) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/7131af9240b27eb97bc3c03be84905fa0cbdfcdc...5b5a01eade758644d042ae9841fc57a8bbd06f26)。

## [1.0.58] — Git 記録日: 2026-08-04

- 壁ドン対策モードの highpass Q 値修正

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/7131af9240b27eb97bc3c03be84905fa0cbdfcdc) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/776cc638c59542089e3d29a976b522fe554545df...7131af9240b27eb97bc3c03be84905fa0cbdfcdc)。

## [1.0.57] — Git 記録日: 2026-08-01

- ダークテーマの地を墨寄りに調整

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/776cc638c59542089e3d29a976b522fe554545df) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/ac0a3ad4ddc8e57aa92e466b424ec61f60ceca5e...776cc638c59542089e3d29a976b522fe554545df)。

## [1.0.56] — Git 記録日: 2026-08-01

- popup を高級感テーマへ全面刷新 / カラーピッカー強化
- ランディングページを追加

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/ac0a3ad4ddc8e57aa92e466b424ec61f60ceca5e) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/801428e97348e4677f0b953e2683026ab73ffc5f...ac0a3ad4ddc8e57aa92e466b424ec61f60ceca5e)。

## [1.0.55] — Git 記録日: 2026-07-29

- X の空枠修正 / ボタン文言短縮 / 音量 ±10% ボタン

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/801428e97348e4677f0b953e2683026ab73ffc5f) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/596cbe8d9edbcb6abea760a7a1c31732ccc56ede...801428e97348e4677f0b953e2683026ab73ffc5f)。

## [1.0.54] — Git 記録日: 2026-07-29

- X（旧 Twitter）クリーナーを追加
- puppeteer 25.4.0 / chrome-webstore-upload-cli 4.0.1 更新
- Bump globals from 17.7.0 to 17.8.0 (#42)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/596cbe8d9edbcb6abea760a7a1c31732ccc56ede) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/a5d54d139a4e0aab50965c61bcb1ce24852dd50a...596cbe8d9edbcb6abea760a7a1c31732ccc56ede)。

## [1.0.53] — Git 記録日: 2026-07-27

- Gemini Notebook 送信と海外チャンネル除外を追加
- eslint 10.8.0 更新と brace-expansion 脆弱性の override 追加

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/a5d54d139a4e0aab50965c61bcb1ce24852dd50a) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/623d6f2d0cf4afb342bf44aeeb9b341cefd1c779...a5d54d139a4e0aab50965c61bcb1ce24852dd50a)。

## [1.0.52] — Git 記録日: 2026-07-24

- 配信時刻オーバーレイの改善と音量ブースターの popup 起動時適用
- web-ext配下のtransitive脆弱性3件をpnpm overridesで修正
- OAuthレスポンスのログ露出を防止

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/623d6f2d0cf4afb342bf44aeeb9b341cefd1c779) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/ee261d34f7079511c62dd327d6138d50ac97a0c6...623d6f2d0cf4afb342bf44aeeb9b341cefd1c779)。

## [1.0.51] — Git 記録日: 2026-07-16

- 音量処理と拡張機能の安定性を改善

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/ee261d34f7079511c62dd327d6138d50ac97a0c6) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/1a432e8ed2ba9a4f1bc438e996897ebcc6d4779b...ee261d34f7079511c62dd327d6138d50ac97a0c6)。

## [1.0.50] — Git 記録日: 2026-07-14

- 音量ブースターに壁ドン対策モード（低音カット）を追加
- Bump web-ext from 10.4.0 to 10.5.0 (#38)
- Bump eslint from 10.6.0 to 10.7.0 (#39)
- pnpm action-setup を厳密バージョン固定して自己更新クラッシュを回避

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/1a432e8ed2ba9a4f1bc438e996897ebcc6d4779b) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/3b6610f5d72d59ef0d7cd2ee2da56e55b5592c8d...1a432e8ed2ba9a4f1bc438e996897ebcc6d4779b)。

## [1.0.49] — Git 記録日: 2026-07-13

- チャンネルブロックリストの登録ボタン非表示バグ修正
- Bump sharp from 0.35.2 to 0.35.3 (#35)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/3b6610f5d72d59ef0d7cd2ee2da56e55b5592c8d) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/b9563221edc9c9db02577f70544d54c501ab6dd9...3b6610f5d72d59ef0d7cd2ee2da56e55b5592c8d)。

## [1.0.48] — Git 記録日: 2026-07-11

- YouTube のセクション除去を統合し、チャンネルのブロックリストを追加。
- チャンネル名の専用要素がないカードでも登録ボタンを表示し、既存設定の移行判定を修正。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/b9563221edc9c9db02577f70544d54c501ab6dd9) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/4197ac7a0b6e45a058171e60a7f7d7e974756973...b9563221edc9c9db02577f70544d54c501ab6dd9)。

## [1.0.47] — Git 記録日: 2026-07-05

- 設定保存失敗のエラーログ追加 (handleApplySettings / onInstalled)
- APPLY_SETTINGS の並行呼び出し直列化
- YouTube content_scripts エントリ統合で actions.js 二重ロード解消
- 音量ブースター UNITY 判定を VolumeBooster.isUnityRelease に一本化 (per-browser drift 解消)
- volume-booster-mes.js の detached 要素チェックに再試行上限を追加
- Bump globals from 17.6.0 to 17.7.0 (#31)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/4197ac7a0b6e45a058171e60a7f7d7e974756973) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/156836661a35d0f8dc1e01a89ea347af511a3d14...4197ac7a0b6e45a058171e60a7f7d7e974756973)。

## [1.0.46] — Git 記録日: 2026-07-03

- 音量ブースターの接続失敗時に無音になる問題への防御を追加し、一時停止中の接続処理と取得後の資源解放を修正。
- 依存パッケージを更新。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/156836661a35d0f8dc1e01a89ea347af511a3d14) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/7e3715603d201102097ab07490187b0706f9815a...156836661a35d0f8dc1e01a89ea347af511a3d14)。

## [1.0.45] — Git 記録日: 2026-06-29

- 配信時刻オーバーレイの日付時刻間スペースの可視化を修正
- bump sharp from 0.35.1 to 0.35.2

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/7e3715603d201102097ab07490187b0706f9815a) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/f4c983cdd986bdac1877c66fd641131085b89021...7e3715603d201102097ab07490187b0706f9815a)。

## [1.0.44] — Git 記録日: 2026-06-27

- 配信時刻オーバーレイ + 音量線形化/上限300% の整合
- 音量ブーストを線形化して表示%と実倍率を一致させる
- 配信時刻オーバーレイの表示幅を固定（等幅フォント化）
- 配信アーカイブに配信時刻オーバーレイを追加

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/f4c983cdd986bdac1877c66fd641131085b89021) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/5327f4ce06bbb2af0c6ffd4870372950c5f38030...f4c983cdd986bdac1877c66fd641131085b89021)。

## [1.0.43] — Git 記録日: 2026-06-21

- 音量ブースターの最大ブーストを 300% → 600% に引き上げ
- ROG HUD テーマを全体的にフラットデザイン化

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/5327f4ce06bbb2af0c6ffd4870372950c5f38030) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/514d8a442c4255ef9c0d68e2d6dab446a83f08fb...5327f4ce06bbb2af0c6ffd4870372950c5f38030)。

## [1.0.42] — Git 記録日: 2026-06-19

- 音量ブースターに 10 バンドグラフィックイコライザを追加 (#27)
- 音量ブースターの自動音量正規化サブ機能を撤去
- bump web-ext from 10.3.0 to 10.4.0 (#25)
- bump sharp from 0.34.5 to 0.35.1 (#26)
- bump eslint from 10.4.1 to 10.5.0 (#24)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/514d8a442c4255ef9c0d68e2d6dab446a83f08fb) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/d70b8ded5c72433a4674d15db59d11eebb59f3be...514d8a442c4255ef9c0d68e2d6dab446a83f08fb)。

## [1.0.41] — Git 記録日: 2026-06-09

- video-gamma を video-fill 同型 lifecycle に統一

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/d70b8ded5c72433a4674d15db59d11eebb59f3be) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/9b87abf0665d81d912422c8ae8727f5f68295173...d70b8ded5c72433a4674d15db59d11eebb59f3be)。

## [1.0.40] — Git 記録日: 2026-06-07

- 音量正規化チューニング戻し + Amazon 新 layout 対応 + バナー誤爆修正
- Node.js を v20 → v22 に上げて pnpm v11.5.2 の最小要件を満たす

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/9b87abf0665d81d912422c8ae8727f5f68295173) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/70b74869f369f44d79bb597d69e4cb3213e93d07...9b87abf0665d81d912422c8ae8727f5f68295173)。

## [1.0.39] — Git 記録日: 2026-06-06

- silence gate 二重判定 + 接続モニター追加 + 撤去機能 trace 削除

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/70b74869f369f44d79bb597d69e4cb3213e93d07) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/fece30875838ee4008011c8790cce4e22f51f81d...70b74869f369f44d79bb597d69e4cb3213e93d07)。

## [1.0.38] — Git 記録日: 2026-06-04

- アプリ名を Vuora に改名 + 音量正規化の効き改善 + ストア画像刷新

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/fece30875838ee4008011c8790cce4e22f51f81d) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/e9f20f77071082e89ca4285eb7543957fc056950...fece30875838ee4008011c8790cce4e22f51f81d)。

## [1.0.37] — Git 記録日: 2026-06-03

- YouTube 情報の取得時に外部へのリダイレクトを拒否し、クリーナーの共通処理と不要コードを整理。
- 開発・配布用の依存パッケージを更新。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/e9f20f77071082e89ca4285eb7543957fc056950) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/6a2a818ebdad31a5e8a7acf222c14989d8edec12...e9f20f77071082e89ca4285eb7543957fc056950)。

## [1.0.36] — Git 記録日: 2026-06-02

- youtube-early.js: /live URL 対応 + frameObserver の orphan guard + OFF 時 disconnect + visibility 併用
- amazon-merchant-info: isInternal 欠落フォールバック時の誤緑バッジを中立グレー化
- loupe / image-downloader: pagehide cleanup 追加

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/6a2a818ebdad31a5e8a7acf222c14989d8edec12) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/8e88eb4da18694b98b4792ffd9c9a641616b2bbe...6a2a818ebdad31a5e8a7acf222c14989d8edec12)。

## [1.0.35] — Git 記録日: 2026-06-01

- 音量ブースターを tabCapture 一本に戻す (MES 経路撤去)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/8e88eb4da18694b98b4792ffd9c9a641616b2bbe) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/7c3efe358c114f71f03035a4261ac4dc72c4ada7...8e88eb4da18694b98b4792ffd9c9a641616b2bbe)。

## [1.0.34] — Git 記録日: 2026-05-29

- YouTube のチャンネルバナーの点滅と、ページを離れた後に表示変形が残る問題を修正。
- DOM の再走査をまとめ、動画読み込みの監視と後始末を改善。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/7c3efe358c114f71f03035a4261ac4dc72c4ada7) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/59c7fbc201696dc1b4ca1ab3ef0e594f17540484...7c3efe358c114f71f03035a4261ac4dc72c4ada7)。

## [1.0.33] — Git 記録日: 2026-05-27

- popup ROG リライト + セッション維持全タブ共通化 + Amazon 取扱開始日表示 + ルーペ `<all_urls>` 修正
- bump web-ext from 10.1.0 to 10.2.0 (#14)
- MediaElementSource 経路追加で popup レス自動適用 + AMO warning 8→0 件化

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/59c7fbc201696dc1b4ca1ab3ef0e594f17540484) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/4bdaa778c99d360659754915042b8af942ea8b0a...59c7fbc201696dc1b4ca1ab3ef0e594f17540484)。

## [1.0.32] — Git 記録日: 2026-05-22

- Amazon ランキングへ移動ボタン追加 + 動画の黒帯除去 + サブタブ番号バッジ撤去
- Firefox AMO の timeout exceeded を warning + exit 0 に変換

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/4bdaa778c99d360659754915042b8af942ea8b0a) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/4d4d4f1cc27a107c8b6e41c1856ac856502b2070...4bdaa778c99d360659754915042b8af942ea8b0a)。

## [1.0.31] — Git 記録日: 2026-05-19

- 一部の設定だけを保存したときに、ほかの設定が無効になる問題を修正。
- セッション維持の対象サイトを再読込し、複数のポップアップからの操作による上書きを防止。保存済みサイト数の表示も追加。
- ESLint と globals を更新。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/4d4d4f1cc27a107c8b6e41c1856ac856502b2070) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/ce621fbfbaccd4bec62e9cbaa70a0155e4798052...4d4d4f1cc27a107c8b6e41c1856ac856502b2070)。

## [1.0.30] — Git 記録日: 2026-05-16

- RTX 動画強化を設定画面から有効にできない問題を修正。
- 拡張の再読み込み後の監視停止、音声処理の初期化競合、ルーペのキャプチャ応答を修正。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/ce621fbfbaccd4bec62e9cbaa70a0155e4798052) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/1ab5c4c551f6f762b26fe33765b3473dbfad29b1...ce621fbfbaccd4bec62e9cbaa70a0155e4798052)。

## [1.0.29] — Git 記録日: 2026-05-13

- 動画ガンマ補正・ルーペ・TikTok・画像ダウンロードのメッセージ経路と、画面のトグル構成を開発文書へ反映。
- 拡張再読み込み時の監視停止と、ルーペの自動復帰・重複実行防止の仕様を記録。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/1ab5c4c551f6f762b26fe33765b3473dbfad29b1) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/33b195c0f1e7fc84ff0d79f2a9dd4a2383022146...1ab5c4c551f6f762b26fe33765b3473dbfad29b1)。

## [1.0.28] — Git 記録日: 2026-05-10

- TikTok クリーナーと、Instagram・TikTok 共通の画像ダウンロードを追加。
- 音量ブースターの設定永続化、ナイトモード、ライブチャット非表示、登録チャンネル表示を改善。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/33b195c0f1e7fc84ff0d79f2a9dd4a2383022146) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/e9a6d3144fbcc8ab60a7f6901c858ebb065e6750...33b195c0f1e7fc84ff0d79f2a9dd4a2383022146)。

## [1.0.27] — Git 記録日: 2026-05-08

- 登録チャンネルのグリッド表示と左側ナビゲーションを拡張し、Shorts の設定を分割。
- サムネイル取得後の状態確認、表示の後始末、音量処理の重複予約を改善。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/e9a6d3144fbcc8ab60a7f6901c858ebb065e6750) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/be9802c38b4af6a3598e82d01d316367a6d87c35...e9a6d3144fbcc8ab60a7f6901c858ebb065e6750)。

## [1.0.26] — Git 記録日: 2026-05-06

- 動画ガンマ補正の追加と popup の 4 タブ再編
- クリーナー詳細アコーディオンの開閉状態を chrome.storage.local に永続化

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/be9802c38b4af6a3598e82d01d316367a6d87c35) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/3c8c702cbf123d7b0cfbac61e6793d056b86b01d...be9802c38b4af6a3598e82d01d316367a6d87c35)。

## [1.0.25] — Git 記録日: 2026-05-06

- YouTube のライブチャット非表示を CSS 主体の方式へ変更し、閉じるボタンの読み込み時刻に依存する不具合を解消。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/3c8c702cbf123d7b0cfbac61e6793d056b86b01d) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/d37cf01c3d8ed918f7185c56acedfef4b9444d7a...3c8c702cbf123d7b0cfbac61e6793d056b86b01d)。

## [1.0.24] — Git 記録日: 2026-05-06

- 機能拡充とテスト整備、ドキュメント統合

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/d37cf01c3d8ed918f7185c56acedfef4b9444d7a) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/37e1444fd1773ab6aea225a400188b6ff4a9ac45...d37cf01c3d8ed918f7185c56acedfef4b9444d7a)。

## [1.0.23] — Git 記録日: 2026-05-05

- ライブチャット欄非表示の空白を修正

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/37e1444fd1773ab6aea225a400188b6ff4a9ac45) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/bc885b71349fa198dac323f1ff8eba4495d42012...37e1444fd1773ab6aea225a400188b6ff4a9ac45)。

## [1.0.22] — Git 記録日: 2026-05-05

- ライブチャット欄非表示を追加

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/bc885b71349fa198dac323f1ff8eba4495d42012) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/d68d46b295e4a012c705970e070c7a8873479105...bc885b71349fa198dac323f1ff8eba4495d42012)。

## [1.0.21] — Git 記録日: 2026-05-04

- 音量ブースター 設計矯正 (チェーン順序 + UNITY release 条件)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/d68d46b295e4a012c705970e070c7a8873479105) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/359fde6e577c4ea517654c123e48045cf8df3d90...d68d46b295e4a012c705970e070c7a8873479105)。

## [1.0.20] — Git 記録日: 2026-05-04

- 音量ブースターのスライダー UX 改善 (対数マッピング + gain ramp)

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/359fde6e577c4ea517654c123e48045cf8df3d90) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/53a1352c867fc37bb82d5d45411b6087747bb157...359fde6e577c4ea517654c123e48045cf8df3d90)。

## [1.0.19] — Git 記録日: 2026-05-04

- COLOR_PICKER_HEX_HASH を get リストに追加（毎更新で false→true に強制リセットされるバグ修正）
- ensureOffscreenDocument の Promise キャッシュ化で並行作成 race を解消
- setVolumeBoosterGain TOCTOU でタブクローズ時のエラーメッセージを翻訳追加
- popup footer に拡張バージョン表示を追加（観測性向上）
- setVolumeBoosterGainDirect を分離して getContexts 重複呼び出しを削減
- isVolumeBoosterActive で OPEN 時 getContexts スキップ

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/53a1352c867fc37bb82d5d45411b6087747bb157) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/830cdba6ba2902fa56a1ccad6156ffc0eb6d2189...53a1352c867fc37bb82d5d45411b6087747bb157)。

## [1.0.18] — Git 記録日: 2026-05-04

- Chrome 140 以降を対象とし、音量ブースターの無限再予約と音声資源の解放を修正。
- 自動歪み防止と自動音量正規化を追加し、ポップアップ表示を CSP に適合させるよう変更。

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/830cdba6ba2902fa56a1ccad6156ffc0eb6d2189) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/d07c42dbcdd11ea25cad1ac3ff8587f2164d2c9c...830cdba6ba2902fa56a1ccad6156ffc0eb6d2189)。

## [1.0.17] — Git 記録日: 2026-05-03

- YouTube Shorts 削除（独立オプトイン、URL リダイレクト + DOM 削除）
- YouTube クリーナー / Search Fixer（19 サブトグル + グリッド列数 select）
- Amazon 定期おトク便 月別合計表示（vanilla JS で軽量再実装）
- 音量ブースター（0-600%、tabCapture + offscreen の AudioContext）
- 全マスタートグルをデフォルト OFF 化（オプトイン方針徹底）
- Popup を 380px 幅 / 和紙ベージュ × 茜の editorial デザインへ全面リファイン

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/d07c42dbcdd11ea25cad1ac3ff8587f2164d2c9c) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/0728d6323acab15260b40c0f24d0eb0dcffc003d...d07c42dbcdd11ea25cad1ac3ff8587f2164d2c9c)。

## [1.0.16] — Git 記録日: 2026-04-23

- セッション維持機能を強化
- bump puppeteer from 24.40.0 to 24.42.0

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/0728d6323acab15260b40c0f24d0eb0dcffc003d) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/f79bb129ee1e9ab323c958fb49c7ac8740d1afb7...0728d6323acab15260b40c0f24d0eb0dcffc003d)。

## [1.0.15] — Git 記録日: 2026-04-20

- カスタム右クリック許可リスト追加・セキュリティ強化・offscreen 改修

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/f79bb129ee1e9ab323c958fb49c7ac8740d1afb7) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/f90a7369000a6f2200dbeae214d25dc25be8cf44...f79bb129ee1e9ab323c958fb49c7ac8740d1afb7)。

## [1.0.14] — Git 記録日: 2026-04-20

- セッション維持機能を追加（SharePoint / Box 等のタイムアウト緩和）

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/f90a7369000a6f2200dbeae214d25dc25be8cf44) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/a19a6cb51dcb6ed893ebdc6c1ef5d70123b211ec...f90a7369000a6f2200dbeae214d25dc25be8cf44)。

## [1.0.13] — Git 記録日: 2026-04-19

- SPA サイトでリンクをダブルクリックした際のフルリロードを防止

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/a19a6cb51dcb6ed893ebdc6c1ef5d70123b211ec) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/cf5b140825471c6f80d1d322b95984b996c58536...a19a6cb51dcb6ed893ebdc6c1ef5d70123b211ec)。

## [1.0.12] — Git 記録日: 2026-04-18

- セキュリティ強化・パフォーマンス最適化・ドキュメント刷新

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/cf5b140825471c6f80d1d322b95984b996c58536) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/fcc8507d06aa1c88ccf44cfbbc1d260d45ad523a...cf5b140825471c6f80d1d322b95984b996c58536)。

## [1.0.10] — Git 記録日: 2026-03-26

- v1.0.10 6機能削除・4機能構成へ簡素化・パフォーマンス最適化

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/728adecec37d6a447c88e5891268dfed8f897d37) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/d8f6ee788d1df684b264543a349faaf797c1a15a...728adecec37d6a447c88e5891268dfed8f897d37)。

## [1.0.6] — Git 記録日: 2026-03-24

- v1.0.6 ペースト制限解除強化・パフォーマンス最適化・コード簡潔化
- コード最適化・UI赤系カラー統一・ストア申請資材更新

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/d8f6ee788d1df684b264543a349faaf797c1a15a) / [変更差分](https://github.com/1llum1n4t1s/WebRestrictionRemoval/compare/534700d79afa2512063eced2991cf2b203f7e78d...d8f6ee788d1df684b264543a349faaf797c1a15a)。

## [1.0.0] — Git 記録日: 2026-03-22

- WEB制限解除サポート Chrome拡張機能を作成

出典: [版の記録](https://github.com/1llum1n4t1s/WebRestrictionRemoval/commit/534700d79afa2512063eced2991cf2b203f7e78d)。
