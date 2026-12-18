状態: 完了

済んだこと:
- 基点 8b5eb63 / ブランチ lane/hina-sanitizer-parity を確認。
- 3層を特定: sanitizeMeta（入力・状態）、exportVRM 内 str（VRM保存）、safeName（ファイル名・表示/保存名）。
- parity fixture を tests/run.js に追加。512コードポイント×3位置（中立/先端/末端）の1,536セル、3層計4,608判定を固定。
- 食い違いを全件分類: 位置非依存9件はファイル名禁止文字の keep/keep/replace、端依存19件は空白・ドット系の keep/keep/drop。いずれも safeName の役割差で説明可能な意図的な差。説明不能な食い違い0件、是正0件。
- C1（U+0080–U+009F）は3層一致で保持されることを契約外観察として記録し、是正しなかった。
- 既存テスト総数は基点 2207 passed, 0 failed から 2220 passed, 0 failed（+13件、減少なし）。
- index.html が build 結合結果と一致することを確認。
- REPORT.md を作成。

次:
- なし。
