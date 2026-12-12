# 雛 (Hina) 機能地図

このファイルは、バグ報告や「あの機能」という言及から該当箇所へ辿り着くための地図である。
値は全て現行コード（`build/` および生成物 `index.html`）と実測から起こした。仕様の正は `docs/SPEC.md`、パラメータの正はコアの `PARAMS` スキーマ。

## 0. 構成（まずここを読む）

- `index.html` は**生成物**。`build/` の5ファイルを結合したものとバイト単位で一致する（確認方法は §5）。直接編集せず `build/` を編集する。
  - `build/00-head.html` — CSS と静的マークアップ（ヘッダー・ステージ・パネルの器、`<script id="hina-core">` の開始）
  - `build/10-core-a.js` — コア前半: 数学 `M` / パレット `PAL` / `PARAMS` / `PRESETS` / `I18N` / `ATLAS` / `RANKS` / 直列化
  - `build/11-core-b.js` — コア後半: 骨格 `HB`・`buildSkeleton` / ジオメトリ生成 `buildAvatar`（モーフ・スプリング含む）
  - `build/12-core-c.js` — `BinWriter` / `exportVRM` / `selfTest` / `HINA` 公開 API の束
  - `build/20-app.js` — UI と WebGL（タブ・スライダー・プレビュー・書き出し・保存）
- コア（`<script id="hina-core">` 内、`/*HINA-CORE-START*/`〜`/*HINA-CORE-END*/`）は DOM/WebGL/Canvas 参照禁止の純粋ロジック。Node から直接呼べる（§5）。
- UI の文言は全て `I18N`（ja/en 各229キー、`build/10-core-a.js`）。パラメータ追加時は `PARAMS`＋`I18N` 両方が必須。

## 1. 機能一覧

### 1.1 画面の骨格とヘッダー（`build/00-head.html` の静的要素＋`build/20-app.js`）

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| スクリーンショット保存 | ヘッダーの PNG ボタン／Ctrl・⌘+Shift+P | `#btnScreenshot`、`doScreenshot()` | Web Share 対応環境では共有シート、他は PNG ダウンロード。ファイル名は `safeName()` 経由 |
| かんたん／詳細モード切替 | ヘッダーのモードボタン／`M` キー | `#btnMode`、状態変数 `mode` | 詳細でのみ数値入力欄と `adv` パラメータ（5件）・表情エディタが出る |
| 言語切替（日英） | ヘッダーの EN/JA ボタン | `#btnLang`、`applyLang()`、状態変数 `lang` | 初回はブラウザ言語で決定（日本語以外→en） |
| バージョン・ショートカット一覧 | ヘッダーの `?` ボタン／`?` キー | `#btnAbout`、`#aboutDlg`、`openAbout()` | バージョン表示は `#aboutVer`（コア `VERSION` = 0.1.0） |
| 自動保存の表示 | ヘッダー右端に一時表示 | `#autoSaveBadge`、`saveState()` | localStorage が壊れている環境では起動時に警告を出す（`_probeLS()`、`#srStatus` 通知） |
| コンテンツへスキップ | Tab 押下で出現するリンク | `#skipLink` | 飛び先は `#tabBody` |
| エラー・状態の読み上げ | 画面には出ない（支援技術向け） | `#srStatus`（polite）/`#srAlert`（assertive）、`showErr()` | 操作結果・ランク変化・エラーはここへ集約される |

### 1.2 ステージ（3Dプレビュー、`build/20-app.js`）

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| 3Dプレビュー | 画面左（モバイルでは上）のキャンバス | `#stage`、`#gl`、`renderFrame()` | WebGL トゥーン（2階調＋リム）。`poseAndSkin()` が呼吸・視線・ポーズを毎フレーム合成 |
| カメラ回転・パン・ズーム | ドラッグ／ホイール／キャンバスにフォーカスして矢印キー・Shift+↑↓・`+`/`-` | `#gl` の `pointerdown`/`pointermove`/`wheel`/`keydown` ハンドラ、状態 `camYaw`/`camPitch`/`camDist`/`camTarget` | ダブルクリックまたは `Home`/`0` で視点リセット。範囲は §4 |
| 視線追従 | ポインタをキャンバス上で動かす | 状態 `gazeX`/`gazeY`（`pointermove` で更新） | 両目のボーンへ反映。書き出しには影響しない |
| 自動まばたき | 常時（プレビュー） | 状態 `blinkT`/`blinkPhase`（`renderFrame()` 内） | `prefers-reduced-motion` では呼吸など自動アニメが止まる（`reduceMotion`） |
| 髪のプレビュー物理 | 常時（プレビュー） | `renderFrame()` 内の Verlet 更新、`build.springs` | 書き出しパラメータ（硬さ/重力/減衰）と同一係数で事前確認する用途 |
| 表情プレビュー | ステージ下部の丸いボタンバーをクリック | `#exprBar`、`.eBtn`（`data-expr` 属性）、`setExpr()`、`buildExprBar()` | `N`＝ニュートラル＋モーフ10種（あ/い/う/え/お/blk/joy/ang/ang は `EXPR_LABELS` 参照）。`Esc` で解除 |
| ランクバッジ | ステージ左上に常時表示 | `#rankPC`/`#rankQ`/`#rankQLim`、`updateStats()` | クリックで出力タブの統計へ（`goStats()`）。律速カテゴリを併記（`limitText()`） |
| 身長バッジ | ランクバッジの下 | `#heightBadge`/`#heightVal` | `height` パラメータの現在値を m 表示 |
| 操作ヒント | ステージ下部中央 | `#hint` | 状態に応じてドラッグ操作・保存完了・表情名などを差し替える |
| 自己診断の結果表示 | `?selftest` 付きで開いた時だけ右上に表示 | `#selftestBox`（§1.8） | 通常表示では `display:none` |

### 1.3 タブとパラメータ編集（`build/20-app.js`）

タブは8つ。定義は `TABS`（`['preset','body','face','hair','outfit','color','phys','out']`）、描画は `renderTabs()`／`renderBody()`。タブボタンは `#tab-<キー>`（例: `#tab-out`）、本体は `#tabBody`。数字キー `1`〜`8` とタブ上の矢印キーでも移動できる。

| タブ（キー） | 中身 | 識別子・備考 |
|---|---|---|
| プリセット（`preset`） | プリセット6体のカード＋ガチャ一式（§1.4） | `.preCard`、`renderBody()` の `activeTab==='preset'` 分岐 |
| 体格（`body`） | `PARAMS` のうち `tab:'body'` の9件 | スライダー行は `paramRow(k)` が生成（下記） |
| 顔（`face`） | 同8件＋表情エディタ（詳細モードのみ、§1.5） | `renderExprEditor(bd)` |
| 髪（`hair`） | 同5件 | |
| 服（`outfit`） | 同4件 | `skirtLen` 行はスカートを持つ衣装（`hasSkirt()`＝`onepiece`/`sailor`）の時だけ出る |
| 色（`color`） | 同8件（パレットのスウォッチ＋任意色） | `clothSub` 行はそのアトラス領域を実際に使う衣装（`usesClothSub()`＝現行 `shirts` のみ）の時だけ出る。`outline` ON 時は PC 限定の注記が出る |
| 物理（`phys`） | 同4件 | `springOff` ON の間は硬さ/重力/減衰の行が消え、注記（`note.springOff`／`note.quest`）が出る |
| 出力（`out`） | 書き出し・メタ・統計・JSON入出力・導入手順（§1.6） | `renderOut(bd)` |

- スライダー行: 識別子は `pr-<パラメータキー>`（例: `#pr-height`）。数値入力欄は詳細モードのみ（かんたんでは読み取り専用の値表示）。
- スライダーのリセット: ダブルクリック、またはフォーカス中に `Delete`/`Backspace` で既定値へ（`paramRow()` 内）。
- 条件で隠れる行があるため「スライダーが無い」という報告は、まず衣装・`springOff`・モードを確認する。

### 1.4 プリセットとガチャ（プリセットタブ）

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| プリセット適用 | カードをクリック | `.preCard`、コア `PRESETS`／`presetParams()` | 6体: `suzume`/`kohaku`/`aoi`/`tsumugi`/`minato`/`chibi`。変更中はカードに ● が付く |
| プリセットへ戻す | 変更時に出る「↺ ○○ に戻す」ボタン | `t('btn.revert')` のボタン（id なし、`renderBody()` 内） | |
| ガチャ（ランダム生成） | 「ガチャ」ボタン | `#gachaBtn`、`runGacha()`、コア `randomParams(seed)`（乱数は `rng()`＝mulberry32） | シードで完全再現可能。審美レンジで一部パラメータの範囲を絞る |
| ガチャのカテゴリロック | 「ロック対象」を開いてタブ単位でチェック | `#gachaLock-<タブキー>`、`GACHA_LOCK_TABS`（`body`/`face`/`hair`/`outfit`/`color` の5つ） | ロック使用時はシード再現が効かなくなるため `lastGachaSeed` は破棄される |
| シード入力・コピー・共有リンク | ガチャの下の入力欄とボタン2つ | 入力欄は `.numIn`（id なし）、コピーは `t('btn.copySeed')`／`t('btn.copyLink')` のボタン（id なし） | 共有リンクは `?seed=<番号>`。開いた側は `URLSearchParams` の `seed` を読んで再現する。範囲は §4 |

### 1.5 表情エディタ（顔タブ・詳細モードのみ）

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| 表情ミックス編集 | 顔タブ下部の「表情エディタ」で、喜/怒/悲/楽ごとに素材モーフのスライダー | `renderExprEditor(bd)`、コア `EXPR_EDITABLE`（`joy`/`angry`/`sorrow`/`fun`）/`EXPR_INGREDIENTS`（10種） | 母音5種とまばたきは編集不可（リップシンク/自動まばたき用に固定） |
| 表情リセット | 各表情の「デフォルトに戻す」ボタン | `#exprReset-<表情キー>` | 重みは 0–100 の整数。プレビュー（§1.2 の表情バー）にも書き出しにも同じミックスが使われる |

### 1.6 出力タブ（`renderOut(bd)`）

| 機能 | UI での到達方法 | 識別子 | 備考 |
|---|---|---|---|
| VRM書き出し | 最上部の主ボタン／Ctrl・⌘+S | `_exportBtn`（id なし）、`doExport()`→コア `exportVRM()` | Chrome/Edge では保存先ダイアログ（File System Access）、他はダウンロード。ファイル名はタイトル由来（§4） |
| メタ情報編集 | 「メタ情報」の入力欄・プルダウン | テキスト: `#meta-title`（他に `#meta-version`/`#meta-author`/`#meta-contact`/`#meta-reference` を `txt()` が `'meta-'+キー` で動的生成）、選択: `#sel-allowed`/`#sel-violent`/`#sel-sexual`/`#sel-commercial`/`#sel-license`（`selRow()` が `'sel-'+キー` で動的生成）、Other 時のみ `#meta-licenseUrl` 行 | 選択肢の正はコア `META_ENUMS`。既定は最も保守的（`OnlyAuthor`／`Disallow`×3／`Redistribution_Prohibited`）。ファイル名プレビューは `#fnPreview` |
| 統計 | 「統計」表 | `statEls`（`tris`/`bones`/`mat`/`skinned`/`pbComp`/`pbTrans`/`texMB`/`approxBytes`/`rkPC`/`rkQ`）、`updateStats()` | 三角形・ボーンには Quest Excellent 閾値を併記 |
| Quest Excellent にする | 統計の Quest 行に、ランクが Excellent でない時だけ出るボタン | `t('btn.questFix')` のボタン（id なし、`updateStats()` 内） | 実体は `springOff` を ON にするだけ（元に戻すは Ctrl+Z） |
| パラメータ保存（JSON） | 「パラメータ保存 (.json)」ボタン／Ctrl・⌘+Shift+S | `#btnSaveJson`、`saveJson()`、コア `serialize()` | 拡張子 `.hina.json`。中身は `params`/`meta`/`exprMix` |
| JSON のコピー／貼り付け | 「クリップボードにコピー」「クリップボードから貼り付け」ボタン | id なし（`renderOut()` 内）、コア `deserialize()` | 貼り付けはブラウザがクリップボード読み取りに対応しない場合、ファイル読込への案内文に切り替わる |
| パラメータ読込 | 「パラメータ読込」ボタン（ファイル選択）、または `.hina.json` を画面へドラッグ＆ドロップ | `renderOut()` 内の隠し file 入力、`document.body` の `drop` ハンドラ | 上限 2 MB（§4）。形式が違う・大きすぎる場合は理由を `#srAlert` へ出す |
| 初期化 | 「初期化」ボタン（2回押しで確定、3秒で解除） | id なし（`renderOut()` 内） | パラメータ・メタ・表情ミックスを既定へ。Ctrl+Z で戻せる |
| VRChat導入手順 | 出力タブ下部の「VRChat導入手順」 | `GUIDE_URLS`、i18n キー `guide.*` | 本体はアプリ内に自己完結（単一HTMLだけでも読める）。詳細版は `docs/UPLOAD_GUIDE.md` |

### 1.7 保存・履歴・その他（`build/20-app.js`）

| 機能 | 到達方法 | 識別子 | 備考 |
|---|---|---|---|
| 自動保存 | 操作のたびに自動 | `saveState()`/`loadState()`、localStorage キー `hina.v1`（検証用プローブは `hina.probe`） | 保存内容: params/meta/lang/mode/activeTab/activePresetId/lastGachaSeed/gachaLocks/exprMix。ページを離れる時は `pagehide`／`visibilitychange` で緊急保存（`_emergencySave()`） |
| 元に戻す／やり直す | Ctrl・⌘+Z／Ctrl・⌘+Shift+Z | `captureUndo()`/`doUndo()`/`doRedo()`、`MAX_UNDO` | 最大20段。1.5秒以内の連続編集は1段にまとまる。対象は params/meta/exprMix/プリセットID/ガチャシード |
| グローバルショートカット | キーボード | `document` の `keydown` ハンドラ | `?`＝このアプリについて、`M`＝モード切替、`1`〜`8`＝タブ切替、`Esc`＝表情解除。入力欄にフォーカス中は無効 |
| WebGL喪失時の案内 | コンテキスト喪失時に自動 | `#gl` の `webglcontextlost` ハンドラ、`_glLost` | 復帰時は自動保存して再読み込みする |

### 1.8 コア（`HINA` 公開 API、`build/12-core-c.js` 末尾の束）

| 機能 | 入口 | 備考 |
|---|---|---|
| パラメータ定義・検証 | `PARAMS`／`defaults()`／`sanitize()` | 範囲外・型違いは黙って既定/範囲内に寄せる（全38件は §4 の表） |
| アバター生成 | `buildAvatar(p)`（内部で `buildSkeleton(p)`） | ジオメトリ・モーフ12種・スプリング・コライダを返す。骨格は `HB`（Humanoid 21本） |
| Rank推定 | `estimate(build, p)`／`rank(stats, platform)`／`RANKS` | 基準値の出典は creators.vrchat.com「Performance Ranks」2026-04-21版。改定時は `RANKS` のみ更新 |
| VRM書き出し | `exportVRM(build, p, meta, pngBytes, thumbPngBytes, exprMix)`／`BinWriter` | GLB（VRM 0.x）をバイト列で返す。BlendShape グループ17件（§4） |
| JSON直列化 | `serialize()`／`deserialize()`／`sanitizeMeta()`／`sanitizeExprMix()` | `app:'hina'` と `version` を検査。現行より新しい版のファイルは読み込まない |
| 自己診断 | `selfTest()` | 22項目（生成・骨格・GLB構造・安全番号相当の整合など）。UI 側は `?selftest` |

### 1.9 配布形態と開発用ツール

| 機能 | 入口 | 備考 |
|---|---|---|
| デスクトップ版 | `desktop/main.js`（Electron 殻）、`npm start`／`npm run dist:win`・`dist:mac`・`dist:linux` | 中身は無改造の `index.html`。外部遷移・新規ウィンドウを遮断し、http(s) は OS のブラウザへ渡す |
| テスト | `node tests/run.js` | Node 標準のみ。コアを `index.html` から抽出して実行（GLB自己バリデータ内蔵） |
| 仕様適合チェック | `node tools/spec-check.js` | 公式 Khronos glTF-Validator＋three-vrm で書き出しバリエーションを検証（要 node_modules） |
| 描画回帰チェック | `node tools/render-check.js` | 実際に描画してピクセルを見る検査（データ検査で捕まらない見た目の欠陥用） |

## 2. 核の流れ（最初の成功 = VRMファイルを書き出す）

初回起動時は最初のプリセット（`suzume`）とブラウザ言語が自動で選ばれるため、開いた時点で書き出し可能な状態にある。

| # | 操作 | 識別子 |
|---|---|---|
| 1 | （任意）プリセットタブでカードを1つ選ぶ | `.preCard` |
| 2 | 「出力」タブを開く | `#tab-out`（または数字キー `8`） |
| 3 | 「VRM 書き出し」ボタンを押す → `.vrm` が保存される | `_exportBtn`、`doExport()` |

- 操作数は **3**（プリセットを選ぶ場合）。既定のままなら 2（タブ→書き出し）。これは `docs/SPEC.md` §2 の「3クリックでVRM取得」という**設計上の値**であり、実ブラウザでの操作数の実測は**未検証**。
- 書き出しの先（VRChat へのアップロード）は製品の外: Unity＋UniVRM＋VRM Converter for VRChat 経由のみ。手順は出力タブ内蔵ガイドと `docs/UPLOAD_GUIDE.md`。

## 3. 上限と定数

### 3.1 パラメータ全38件（正は `build/10-core-a.js` の `PARAMS`）

| キー | タブ | 項目 | 範囲／選択肢 | 既定 | 備考 |
|---|---|---|---|---|---|
| `height` | body | 身長 (m) | 0.8–2（刻み 0.01） | 1.45 | |
| `headRatio` | body | 頭の比率 | 0.18–0.36（刻み 0.005） | 0.24 | |
| `shoulderW` | body | 肩幅 | 0.14–0.34（刻み 0.005） | 0.21 | |
| `hipW` | body | 腰幅 | 0.14–0.34（刻み 0.005） | 0.215 | |
| `bust` | body | 胸 | 0–1（刻み 0.01） | 0.25 | |
| `armLen` | body | 腕の長さ | 0.8–1.2（刻み 0.01） | 1 | |
| `legLen` | body | 脚の長さ | 0.8–1.2（刻み 0.01） | 1 | |
| `armTh` | body | 腕の太さ | 0.7–1.5（刻み 0.01） | 1 | 詳細のみ |
| `legTh` | body | 脚の太さ | 0.7–1.5（刻み 0.01） | 1 | 詳細のみ |
| `eyeSize` | face | 目の大きさ | 0.6–1.4（刻み 0.01） | 1 | |
| `eyeY` | face | 目の高さ | 0–1（刻み 0.01） | 0.5 | |
| `eyeGap` | face | 目の間隔 | 0–1（刻み 0.01） | 0.5 | |
| `eyeShape` | face | 目の形 | round / tare / tsuri / jito | round | |
| `irisSize` | face | 瞳の大きさ | 0.6–1.2（刻み 0.01） | 0.92 | 詳細のみ |
| `browType` | face | 眉 | soft / straight / arch | soft | |
| `mouthW` | face | 口の幅 | 0.6–1.5（刻み 0.01） | 1 | |
| `blush` | face | 頬紅 | 0–1（刻み 0.01） | 0.45 | |
| `hairStyle` | hair | 髪型 | short / bob / long / twin / pony | twin | |
| `bangs` | hair | 前髪 | full / see / center | full | |
| `hairLen` | hair | 髪の長さ | 0.7–1.4（刻み 0.01） | 1 | |
| `hairVol` | hair | ボリューム | 0.8–1.3（刻み 0.01） | 1 | |
| `ahoge` | hair | アホ毛 | ON/OFF | true | |
| `outfit` | outfit | 衣装 | onepiece / sailor / shirts / hoodie | sailor | |
| `skirtLen` | outfit | スカート丈 | 0.6–1.6（刻み 0.01） | 1 | スカート衣装のみ表示 |
| `sleeves` | outfit | 袖 | long / short | long | |
| `socks` | outfit | ソックス | ON/OFF | true | 詳細のみ |
| `skinTone` | color | 肌 | パレット skin 8色＋任意色 | #ffd6bd | |
| `hairColor` | color | 髪 | パレット hair 12色＋任意色 | #5d4a7a | |
| `eyeColor` | color | 瞳 | パレット eye 8色＋任意色 | #3d5a80 | |
| `clothMain` | color | 服メイン | パレット cloth 10色＋任意色 | #2f3a52 | |
| `clothSub` | color | 服サブ | パレット accent 6色＋任意色 | #f2f2f2 | `shirts` のみ表示 |
| `clothAccent` | color | アクセント | パレット accent 6色＋任意色 | #d9534f | |
| `shoeColor` | color | 靴 | パレット cloth 10色＋任意色 | #384048 | |
| `outline` | color | アウトライン | ON/OFF | false | 詳細のみ。PC版のみ表示（Quest非対応） |
| `springOff` | phys | 揺れ物オフ (Quest Excellent) | ON/OFF | false | |
| `hairStiff` | phys | 髪の硬さ | 0–1（刻み 0.01） | 0.65 | |
| `hairGrav` | phys | 重力 | 0–1（刻み 0.01） | 0.05 | |
| `hairDrag` | phys | 減衰 | 0–1（刻み 0.01） | 0.4 | |

### 3.2 書き出し（VRM）の構成値（実測: 既定6プリセットを `buildAvatar()`＋`estimate()` で測定）

| 項目 | 値 | 根拠 |
|---|---|---|
| メッシュ／マテリアル | 1／1（固定） | `estimate()` の `skinned:1, mat:1` |
| Humanoid ボーン | 21本 | `HB`（視線ボーン2本を含む） |
| 総ボーン数 | 21–30本（プリセット実測） | 21＋スプリング分の骨。Quest/PC Excellent 閾値 75 以下 |
| 三角形数 | 1,645–1,849（プリセット実測、最悪 `suzume` 1,849） | Quest Excellent 閾値 7,500 以下 |
| モーフターゲット | 12種 | `buildAvatar()` の `morphs.names`: a/i/u/e/o/blink/blink_l/blink_r/joy/angry/sorrow/fun |
| BlendShape グループ | 17件 | `exportVRM()` の出力（上記12＋neutral＋look系4件は空バインド） |
| スプリングチェーン | 0–3本（各3–4ボーン） | 髪型依存の実測: short/bob＝0、pony＝1、twin＝2、long＝3。コライダは頭部球1つ |
| テクスチャ | 1024×1024 アトラス1枚（`TEX`/`ATLAS`）、メモリ推定 5.3 MB | `estimate()` の `texMB` |
| Rank の帰結 | 揺れ物 OFF→Quest Excellent（全プリセット実測）。ON→チェーンがある髪型では Quest Good が上限 | §5 の再測定手順で確認可能 |

### 3.3 その他の上限・定数

| 項目 | 値 | 識別子・場所 |
|---|---|---|
| ガチャのシード | 0–4,294,967,295（uint32） | `clampSeed()`、`?seed=` |
| 元に戻す履歴 | 最大20段／1.5秒以内の連続編集は1段 | `MAX_UNDO`、`captureUndo()` |
| JSON 読込サイズ | 2 MB 以下（ファイル・貼り付け・ドラッグ共通） | `renderOut()`／`drop` ハンドラの `2*1024*1024` |
| メタの自由文字列 | 256字で切り詰め（制御文字除去つき） | `sanitizeMeta()`、入力欄 `maxlength=256` |
| 書き出しファイル名 | 題名部分は最大100字。Windows 予約名（CON 等）は自動回避 | `safeName()`、`fnameStem()` |
| 表情ミックスの重み | 0–100 の整数 | `sanitizeExprMix()` |
| カメラ | 距離 0.6–8／縦回転 −0.5–1.25 rad／パン対象の高さ 0–身長×1.1 | `#gl` の `keydown` ハンドラ |
| バージョン | 本体 0.1.0 | コア `VERSION`。`.hina.json` はこれより新しい版を読み込まない |
| Rank 基準値 | 全値は `RANKS`（`build/10-core-a.js`）が正 | 代表: Quest Excellent＝三角形 7,500／ボーン 75／マテリアル 1／スキンメッシュ 1／揺れ物部品 0。PC Excellent＝三角形 32,000／ボーン 75 |

## 4. 確かめ方

- **テスト全走**: `node tests/run.js`（この地図の追加時点で 2181 passed / 0 failed。件数が減っていたら弱体化を疑う）。
- **結合の一致**: `cat build/00-head.html build/10-core-a.js build/11-core-b.js build/12-core-c.js build/20-app.js | sed 's/\r$//' > /tmp/concat.html && diff /tmp/concat.html index.html` が無差分であること（`build/` は LF 統一が前提）。
- **数字の再測定**: `tests/run.js` と同じ抽出（`index.html` から `/*HINA-CORE-START*/`〜`/*HINA-CORE-END*/` を切り出して Node で評価）で `HINA` を読み、`PARAMS`／`PRESETS`／`buildAvatar()`／`estimate()`／`rank()` を直接呼ぶ。§3.2 の表はこの方法で測った。
- **自己診断**: ブラウザで `index.html?selftest` を開き、`#selftestBox` に 22/22 項目 OK と出ること。
- **書き出しの正しさ**: `node tools/spec-check.js`（公式バリデータ。node_modules が要る）。見た目は `node tools/render-check.js`。
- **識別子の実在**: 地図中の要素 id・関数名は `grep -rn "<識別子>" build/ index.html` で両方に当たること（`index.html` は結合生成物なので、片方だけに在る識別子は地図の誤り）。

## 5. 未確認・未検証

- 核の流れ（§2）の操作数 3 は設計値。実ブラウザでの初回操作数の実測は未検証。
- デスクトップ版（Electron）の実機起動での表示・書き出しは、この地図の作成環境では未検証（コード上の到達方法のみ確認）。
- Rank 基準値（`RANKS`）と VRChat 公式の現行値との突き合わせは未実施（テーブル内の出典注記は 2026-04-21 版＋2026-09 再確認の記録。公式改定の検知は地図の範囲外）。
