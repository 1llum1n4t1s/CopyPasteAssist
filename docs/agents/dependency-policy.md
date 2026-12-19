# 依存パッケージの運用

- `package.json` の overrides / trustedDependencies が依存制約とビルド許可の正本。公開後 24 時間の待機と検証済み版の例外は `bunfig.toml`（`minimumReleaseAge = 86400`。検証済みの正確な版だけ `minimumReleaseAgeExcludes` に追加）。
- 依存の固定復元は `bun run deps`。lock 欠落・破損を拒否し、`[run] bun=true` 経由で postinstall も Bun で実行する。通常の `bun install` を直接使う経路へ戻さない。
- `web-ext` 配下の推移依存の修正は overrides で維持する。新規 advisory は `bun why <package>` で経路と修正版を確認する。ローカルの `bun audit` で lock 全体を監査できる。bun audit の警告は除外・成功扱いにしない。
- `@kagayoi/support-extension` は exact 固定。`bun --bun run sync:support` で `src/shared/kagayoi-support-*` を同期し、同梱コピーへ製品固有の変更を加えない。正本一致は `bun --bun run kagayoi-support-sync --check`。
- GitHub Actions は SHA ピン + タグコメント運用。Dependabot は SHA だけ更新しコメントの version 表記を直さないので、bump PR 取り込み後に `gh api repos/<owner>/<repo>/git/matching-refs/tags` で SHA → タグを引き直してコメントを合わせる。
- 依存更新の正規ルートは `/deps` スキル（バージョン番号には触れない）。自動修正・自動マージは行わず、Dependabot PR は Dependency validation で検証する。

## 暫定セキュリティ修正

- css-what は web-ext > addons-linter > cheerio 経由の 6.2.2 に GHSA-4x64-245j-54h4 / GHSA-2xp8-p559-r942 / GHSA-9j36-46c5-8qff があり、cheerio-select 2 系が ^6 のままなので 8.1.0 以降へ override（web-ext lint で互換を確認済み。上流が 8 系へ上がったら撤去）。
- minimatch は 11.0.8 以降、multimatch は named import 対応の 8 系へ override。cross-spawn は 7.1.1 未満（Windows の引数注入）を 7.1.2 以降へ override（eslint が ^7 を要求するので 8 系へは上げない）。
- semver は web-ext > update-notifier（と package-json、jsonwebtoken）の bun.lock の依存記録が 7.8.5 固定のまま上がらず（実際の要求は ^7.x）、GHSA-rfgr-cjwv-66j6 があるため、7.8.6 以降へ override（override なしで lock が 7.8.6 以上に解決されたら撤去）。
- ESLint 設定の ESM 経路は @eslint/eslintrc@3.3.7 と @eslint/config-array@0.21.2 の最小 import patch で互換性を保つ。
- web-ext は 10.9.0 で FileFilter の windowsPathsNoEscape が本体に入ったため、旧パッチ（10.8.0 用）は撤去した。
- CVE-2026-93753（GHSA-gcqx-w48m-w2h4）の deepmerge 4.3.1 は公式修正版が未公開のため、`patches/deepmerge@4.3.1.patch`（patchedDependencies）で戻り値への書込みを own データ属性にし `__proto__` 経由の prototype 汚染を防ぐ。`bun run test:dependencies` で検証し、公式修正版の採用時に要否を再確認する。
