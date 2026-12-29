# AGENTS

- Premature Optimization is the Root of All Evil
- If it hurts, do it more often
- Don't live with broken windows
- 一切妥協をしないこと
- 一切忖度しないこと
- 常に日本語を利用すること
- 全角と半角の間には半角スペースを入れること
- 絵文字を使わないこと
- コメントは全て日本語にすること
- ログメッセージは全て英語にすること
- テストのログメッセージは全て日本語にすること
- コメントはしっかり入れること
- テストはコメントを重視すること
- モックやスタブは絶対に利用しないこと
- `/tmp` （macOS の `/private/tmp` を含む）は使用しないこと
- 一時的な検証スクリプトやベンチマークをリポジトリへ追加しないこと。検証は既存のコマンドや標準入力を使い、ファイルを残さずに行うこと
- `examples/react/scripts/` を作成・再追加しないこと。一時的な検証用の npm scripts や実行手順も `package.json`・ドキュメントに追加しないこと
- PR は合意した変更単位で分けること。コミット前にステージ済み差分を確認し、別の機能・一時的な検証ファイルを混在させないこと

- 凝集度、結合度を意識したクラス設計、ディレクトリ構成にする。

-  Run [`deslop-please`](https://github.com/deterministic-machines/deslop-please) to check for sloppy code structure.
-  Errors flagged by `deslop-please` must be fixed from first principles, don't do mechanical moves to hide them.
    - `module-cycle` & `tangle`: what is the indented layer of abstraction? Which module should be at which layer?
    - `field-leak` & `shallow-module`: Why we have these fields/functions at all? What are the patterns of use? Can they be hidden behind a narrow interface? Don't fix each leak one at a time, fix them holistically.
    - `time-in-test`: what is the test waiting for? Wait for that itself, or pass the clock in and let the test set it.
    - Draw a diagram to help user understand the before and proposed after structure.
