# ストア掲載・公開

公開は明示依頼時に限る。バージョンは `/vava` スキルのみ。正本は `.github/workflows/publish.yml` と `cws-submit.yml`。

## 起動と構成

- `publish.yml` は main のコミットに付けた軽量タグ `v<version>` の push で起動する（release branch は使わない）。`workflow_dispatch`（`target` と `expected_sha` 指定）は push の run が出なかったときや対象を指定した再開用。
- 公開 workflow は `queue: max` で直列化し、Dashboard や他の手動公開と並行しない。
- `.amo-metadata.json` は登録済み GUID の version 提出用。未登録 GUID は Developer Hub で初回登録する。`.cws-id` は公開ストア ID でありコミット対象。
- `webstore/` は掲載情報と画像の生成元。popup 撮影用の生成物は Git 管理しない。`zip.ps1` / `zip.sh` が提出用 ZIP / XPI を生成する。

## CWS のアップロードと申請の分離

`publish.yml` は検証済み ZIP を `-Stage Upload` で下書きとしてアップロードするだけで、審査へは申請しない。新ロケールの掲載画像欄はアップロード後でないと Dashboard に出ないため、申請は別 workflow `cws-submit.yml`（手動、`-Stage Publish`、`environment: chrome-web-store`）で行う。

1. `main` を push し、同じ commit に軽量タグ `vx.y.z` を付けて push する（アップロードされる）。
2. Dashboard で掲載画像などを整えて下書き保存する。
3. `gh workflow run cws-submit.yml -f version=x.y.z --ref vx.y.z` で申請する。

- `cws-submit.yml` は、実行 ref が軽量タグ `v<version>`（`main` の祖先）で manifest の版が入力と一致し、`publish.yml` の直近のアップロード成功 run（ステップ名 `Chrome Web Store にアップロード（下書き）`）が同じ commit・同じタグ起動の場合だけ `:publish` する。Dashboard で手動アップロードした下書きは申請されないため Dashboard から申請する。
- 同版が申請済み・公開済み（PENDING_REVIEW / STAGED / PUBLISHED / PUBLISHED_TO_TESTERS）なら再送せず成功終了。別版の審査中、より新しい版の存在、直近アップロードの進行中・失敗、状態不明は申請せず停止する。
- 両 workflow は同じ concurrency group で直列化する。申請中は Dashboard の操作を並行しない。
- CWS は `scripts/Publish-Cws.ps1`（PowerShell 7、API v2）。同期 upload 成功・応答 ID・manifest 版の一致を確認し、非同期 upload は版を確定できないため自動 publish せず停止する。

## AMO

最終 XPI を配布物検証へ通し、SHA-256・GUID・version を `scripts/Publish-Amo.ps1`（PowerShell 7.2 以上）へ渡す。JWT 認証・非公開 listed 版検査・upload 検証・GUID への PUT 提出の受付応答まで確認し、同一 snapshot で hash 検証と送信を行う。保存 UUID の再利用・重複・不明な受付結果は停止する。CI 成功は審査完了・ストア公開を意味しない。

## AMO 掲載情報の更新

AMO の掲載情報の更新は公開依頼時のみ、Edictora の `amo` で行う（手順は vava Skill の Firefox AMO 節）。対象と正本は `%APPDATA%\Edictora\config.json` の `amoAddons` にある `web-viewing-assist` の設定で、公開前に `edictora_amo_diff`（`edictora amo diff --item 'web-viewing-assist'`）で差分を確認する。`push` は下書きがなく即公開されうる。

掲載文の正本は `webstore/store-listing.firefox.{ja,en}.txt`。`■` 見出しと末尾の `=== END ===` は抽出範囲の目印なので形を変えない。スクリーンショットはこの設定の対象外で、AMO Developer Hub から手動でアップロードする。
