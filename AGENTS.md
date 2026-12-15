# AGENTS.md

This file provides guidance to Codex when working in this repository.

## Project Overview

Vuora は Chrome / Firefox 拡張機能 (Manifest V3)。Web ブラウジングを快適にする 14 機能を提供する。利用者向けの機能一覧は [README.md](README.md)、設計の正本は [DESIGN.md](DESIGN.md)。

## 全作業に効く規則

- **デフォルト OFF オプトイン**: 12 機能に 14 個のマスタートグルがあり、全てデフォルト OFF（カラーピッカーとメモ帳は popup タブとして常時利用可）。インストール直後は全マスタートグル OFF で、音量ブースターもマスター OFF かつ全サブトグル OFF（完全に無処理）。サイト挙動を勝手に書き換えない。
- **外部通信ゼロ + 6 例外**: 機能はクライアントサイドの DOM/CSS 操作と Chrome 標準 API のみで、既定では外部通信ゼロ。例外の番号・条件・送信情報は `docs/privacy-policy.{md,en.md}` の見出しと一致させ、独自番号を作らない。正本は privacy-policy。
- **バージョン**: 更新は `/vava` スキル経由のみ。コード変更コミットで `manifest.json` / `manifest.firefox.json` / `package.json` の `version` に触れない。
- **テスト**: コード変更後は `bun --bun run test`（構文 check + 純粋関数テスト + drift 検知）。Lint は `bun --bun run lint`。件数は出力サマリを正とする。
- **依存復元**: `bun run deps`（`bun install` を直接使わない）。更新は `/deps` スキル。
- **Chrome を起動するスクリプトはシード必須**: puppeteer.launch・chrome-launcher・Chrome の直接起動は、起動前に user-data-dir の `Local State` をシードする（`scripts/chrome-profile-seed.mjs`）。userDataDir 未指定の起動は作らない。理由は Windows アカウントのロック防止。
- **popup / i18n**: popup は 10 タブ（`PopupTabs.ALL`）。UI は Chrome i18n で 9 言語、`_locales/en/messages.json` が正本。コードコメント / `console.log` は日本語。
- **配信**: main のコミットに付けた軽量タグ `v<version>` の push で `publish.yml` が起動する。公開は明示依頼時に限る。
- **旧呼称**: 「WEB閲覧アシスト」等の旧称を privacy-policy の改名履歴以外に残さない。

## 詳細ドキュメント（変更前に読む）

- 機能数・マスタートグル数・公開定数などの数字を変更する前に [docs/agents/feature-counts.md](docs/agents/feature-counts.md) を読む。
- 外部通信・privacy-policy を変更する前に [docs/agents/privacy-exceptions.md](docs/agents/privacy-exceptions.md) を読む。
- ビルド・デバッグ・Chrome 起動スクリプトを変更する前に [docs/agents/build-commands.md](docs/agents/build-commands.md) を読む。
- テストを追加・変更する前に [docs/agents/test-files.md](docs/agents/test-files.md) を読む。
  - 共通部品・設定・popup・background のテストは [docs/agents/test-core-files.md](docs/agents/test-core-files.md)、YouTube は [docs/agents/test-youtube-files.md](docs/agents/test-youtube-files.md)、search-fixer は [docs/agents/test-search-fixer-files.md](docs/agents/test-search-fixer-files.md)、サイト別・メディア機能は [docs/agents/test-site-files.md](docs/agents/test-site-files.md)、共有ヘルパー・テスト外の検証は [docs/agents/test-helpers.md](docs/agents/test-helpers.md) を読む。
- 依存・overrides・Dependabot を変更する前に [docs/agents/dependency-policy.md](docs/agents/dependency-policy.md) を読む。
- ストア提出・公開 workflow・CWS 申請を変更する前に [docs/agents/store-publishing.md](docs/agents/store-publishing.md) を読む。
- CI の中間成果物（R2）を変更する前に [docs/agents/ci-artifacts.md](docs/agents/ci-artifacts.md) を読む。
- 機能・popup・設定キー・保存経路・Instagram を変更する前に [docs/agents/architecture-map.md](docs/agents/architecture-map.md) を読む。
- manifest・actions-*.js・background・early script を変更する前に [docs/agents/key-files.md](docs/agents/key-files.md) を読む。
