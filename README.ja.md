<div align="center">

<img src="web/public/logo.png" alt="UtaBox Logo" width="96" height="96" />

# UtaBox — セルフホスト型 AI カラオケスタジオ & 自宅カラオケ

**YouTube・ニコカラ・Bilibili・手元の曲に、漢字の上のふりがな／ピンイン同期歌詞、ローカル AI ボーカル除去、ブラウザで使えるスマホリモコンをまとめた自宅カラオケアプリ。**

[English](README.md) | 日本語 | [中文](README.zh.md)

[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2F%20Intel-000000?logo=apple&logoColor=white)](#option-a-macos-デスクトップアプリ推奨)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](#option-b-ソースコードから起動macos--linux)
[![React](https://img.shields.io/badge/React-18%20%2B%20Vite-61DAFB?logo=react&logoColor=black)](#技術スタック)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

macOS・Linux 向け。サブスクリプション不要、ローカル完結で使える **KaraFun** / **Youka** のオープンソース代替。

[macOS アプリを入手](#option-a-macos-デスクトップアプリ推奨) · [UtaBox を作った理由](#utabox-を作った理由) · [主な機能](#主な機能) · [クイックスタート](#クイックスタート) · [FAQ](#よくある質問faq) · [クレジット](#クレジット謝辞)

</div>

<p align="center">
  <img src="docs/screenshots/tv-stage.png" alt="UtaBox TV 画面（MV 背景＋漢字の上にふりがな表示）" width="840" />
</p>

### スマホリモコン（モバイルブラウザ）

<p align="center">
  <img src="docs/screenshots/mobile-remote.png" alt="UtaBox スマホリモコン画面" width="320" />
</p>

### ホーム & QR コード接続

<p align="center">
  <img src="docs/screenshots/home.png" alt="UtaBox ホーム画面と QR コード接続" width="840" />
</p>

### 曲庫 & フォルダスキャン

<p align="center">
  <img src="docs/screenshots/library.png" alt="UtaBox 曲庫とフォルダスキャン画面" width="840" />
</p>

---

## UtaBox を作った理由

既存のカラオケソフトの多くは、日本語の歌詞を「漢字のまま」表示するか「すべてローマ字」に置き換えてしまい、漢字の上にふりがな（ルビ）を振れるものがほとんどありません。UtaBox はこの点を解決するために作りました。**漢字の上にふりがな**（中国語では**漢字の上にピンイン**）をリアルタイム同期表示し、テレビ向けのフルスクリーン画面、ブラウザで使える**スマホリモコン**、リアルタイムのキー変更、ローカル AI によるボーカル除去を組み合わせています。

AI による音源分離を毎回待っているとテンポが悪くなるため、UtaBox は音声処理を2段階に分けています。

| ステージ | 処理内容 | 待ち時間 | 向いている用途 |
|---|---|---|---|
| **Stage 1（即時再生）** | HTTP Range ストリーミングとブラウザ上の Web Audio DSP（Mid-Side ボーカル除去・180Hz 以下の低音保持・`AudioWorklet` によるキー変更）で再生します。 | 数秒 | すぐに歌いたいとき・曲探し |
| **Stage 2（Studio AI）** | バックグラウンドでローカルの **Demucs** による伴奏・ボーカル分離、**faster-whisper** による単語単位の歌詞同期、音程ガイド抽出*（音程ガイド・採点機能は開発中）*を行います。 | バックグラウンド処理 | きれいな伴奏での歌唱・練習 |

---

## 主な機能

### 漢字の上のふりがな・ピンイン表示と歌詞同期
- `fugashi` と `unidic_lite` を使い、日本語歌詞の漢字の上にふりがな（必要に応じてローマ字も）をルビ表示します。辞書だけでは外れやすい曲特有の読み方は、オプションの LLM 補正で整えられます。
- 中国語の歌詞には `pypinyin` で声調付きピンインを漢字の上に表示します。
- 同期歌詞（LRC）の自動取得、曲ごとのタイミング微調整、Whisper による単語単位ハイライトに対応しています。

### テレビ画面とスマホリモコン（アプリ不要）
- `/tv` をテレビやモニターにフルスクリーン表示すると、ルビ付き歌詞・ボーカル切り替え、および音程ガイド／採点オーバーレイ*（開発中）*が表示されます。
- 同じ Wi-Fi 上のスマホで QR コードを読み取るだけで、ブラウザから `/remote`（スマホリモコン）を使えます（ローカルネットワークでは `_karaoke._tcp.local.` の mDNS で自動広告されます）。アプリのインストールなしで選曲、キュー編集、キー変更、再生操作が可能です。
- 再生状態やキューは WebSocket で全端末に即時同期されます。

### 複数ソース検索とリージョン切り替え
- **Global モード**では、楽曲検索（iTunes + YouTube MV）、YouTube 直接検索、ニコカラ（off vocal / on vocal）に対応しています。
- **China モード**では iTunes CN と Bilibili での検索・再生に切り替わります。
- 動画 URL の直接入力に加え、設定画面から HTTP/SOCKS プロキシ、Netscape 形式の `cookies.txt` アップロード、アプリ内での独立した YouTube ログインを設定できます。

### ボーカル除去・キー変更・マイク録音
- カスタム `AudioWorklet` により、テンポを変えずにリアルタイムでキー（ピッチ）を上下できます。
- **Demucs** をローカルで動かすため、クラウドのアップロード制限や課金なしで伴奏とボーカルを分離できます。
- マイク入力の DSP 処理と、歌唱パフォーマンスの録音・書き出しにも対応しています。リアルタイムの音程検出と採点機能は現在**開発中（WIP）**です。

### ローカル曲庫とフォルダ自動スキャン
- **Settings → Cache directory** に任意のフォルダを指定して **Scan folder** を押す（または起動時に自動スキャンする）と、UtaBox のキャッシュフォルダと手元のメディアファイル（`.mp4` / `.mkv` / `.webm` / `.mov` / `.m4v` / `.mp3` / `.m4a` / `.wav` / `.flac` / `.ogg`、同名の `.lrc` ファイル含む）を自動で取り込みます。
- お気に入り登録した曲を保護する LRU キャッシュ容量管理、再生履歴、ハイスコア記録を `/library` で管理できます。

---

## クイックスタート

### Option A: macOS デスクトップアプリ（推奨）

静的ビルドの `ffmpeg` を同梱したメニューバー常駐アプリ（`UtaBox.app`）とインストーラー（`UtaBox.dmg`）を用意しています。

1. [GitHub Releases](https://github.com/12amcoffee/UtaBox/releases/latest) から `UtaBox.dmg` をダウンロードします（下のコマンドでソースからビルドすることもできます）。
2. **UtaBox** を **Applications** フォルダへドラッグして起動します。
3. テレビ画面を開き、スマホで QR コードを読み取ってスマホリモコンを接続します。

> **ダウンロードサイズについて:** 現在の DMG にはローカル AI 機能（Demucs / faster-whisper）が同梱されています。Stage 1 のリアルタイムボーカル除去だけ使いたい方向けに、AI モデルを同梱せずファイルサイズを大幅に小さくした **Lite 版 DMG** を現在開発中です。

macOS アプリと DMG をソースからビルドする場合：

```bash
./build_mac_app.sh
```

完了すると `dist/UtaBox.app` と `dist/UtaBox.dmg` が生成されます。

### Option B: ソースコードから起動（macOS / Linux）

必要な環境：**Python 3.11 以上**、**Node.js 20 以上**、[uv](https://docs.astral.sh/uv/)、`ffmpeg`、`yt-dlp`

```bash
brew install ffmpeg yt-dlp
```

依存パッケージのインストール：

```bash
cd server && uv sync --dev
cd ../web && npm install
```

フロントエンドをビルドしてポート `8000` だけで配信する場合（本番構成）：

```bash
cd web && npm run build
cd ../server && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

PC で `http://127.0.0.1:8000/` を開くか、設定画面の QR コードをスマホで読み取ってください。

開発モード（ホットリロード）：

```bash
# Terminal 1: FastAPI バックエンド (:8000)
cd server && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000

# Terminal 2: Vite 開発サーバー (:5173)
cd web && npm run dev
```

## テレビ・カラオケ機器への接続方法

ノート PC 単体でも使えますが、リビングのテレビやサウンドバー、本格的なカラオケ用ミキサー・マイク機器に繋いで遊ぶこともできます。

1. **テレビ・プロジェクターに映像を出す**
   - **HDMI / USB-C 接続（推奨）：** Mac や Linux PC をテレビまたは AV アンプに HDMI で直接繋ぐと、映像と歌詞の遅延なく再生できます。`http://127.0.0.1:8000/tv`（またはホームの **Open TV player**）を開き、右上のフルスクリーンボタンを押してください。
   - **AirPlay / ワイヤレスミラーリング：** Apple TV や AirPlay 2 対応テレビに画面をミラーリング・拡張します。*(マイクで歌う場合は音声遅延の少ない有線 HDMI がおすすめです。)*
   - **テレビ側・別端末のブラウザで開く：** テレビに繋いだ別の PC 等から同じ Wi-Fi 経由で `http://<ホストPCのLAN IP>:8000/tv` を開くこともできます。
2. **スピーカー・音響機器へ出力する**
   - PC のサウンド出力先をテレビ、サウンドバー、AV アンプ、または PA スピーカー（HDMI・3.5mm ライン出力・USB オーディオインターフェース）に設定します。
   - マイクで歌う場合、Bluetooth スピーカーは遅延によるエコー感が出やすいため有線接続をおすすめします。
3. **マイクを繋ぐ**
   - **外付けカラオケミキサー / ワイヤレスマイク受信機を使う（大人数におすすめ）：** PC の音声出力（HDMI やライン出力）とマイクを市販のカラオケミキサーや PA スピーカーにまとめて入力します。UtaBox の TV 画面上にある **Mic** ボタンはオフ（ミュート）のままにして、ハードウェア側で遅延ゼロのマイク音声とエコーを処理します。
   - **USB マイク / オーディオインターフェースを使う（PC だけで完結）：** PC に USB マイクやオーディオインターフェースを繋ぎ、TV 画面（`/tv`）の **Mic** をオンにして **Solo / Settings** で音量やリバーブを調整すると、UtaBox 側で伴奏と歌声をミックスできます。
4. **スマホを接続する**
   - テレビ画面またはホーム画面に表示されている QR コードを同じ Wi-Fi 上のスマホで読み取れば、スマホリモコンがすぐ使えます。

## 技術スタック

| レイヤー | 使用技術 |
|---|---|
| バックエンド | Python 3.11+, FastAPI, Uvicorn, WebSockets, SQLite (`aiosqlite`), Zeroconf |
| フロントエンド | React 18, TypeScript, Vite, Tailwind CSS, Web Audio API (`AudioWorklet`) |
| AI・歌詞処理 | Demucs, faster-whisper, `fugashi` + `unidic_lite`, `pykakasi`, `pypinyin` |
| メディア・パッケージング | `yt-dlp`, FFmpeg, PyInstaller, `rumps`（macOS メニューバー） |

## よくある質問（FAQ）

<details>
<summary><strong>macOS で「このアプリは危険な可能性があります」「悪質なソフトウェアかどうかを Apple では確認できないため開けません」「壊れているため開けません」と表示される</strong></summary>

UtaBox は有料の Apple Developer ID を使わずアドホック署名で配布しているため、GitHub からダウンロードした `.dmg` を初めて開く際に macOS の Gatekeeper が警告を出します。

対処方法：
1. 一度 **UtaBox** を開いて警告を閉じたあと、**システム設定 -> プライバシーとセキュリティ** から **このまま開く** をクリックします。
2. または **UtaBox.app** を **Applications** へコピーしたあと、ターミナルで検疫属性を外します：

```bash
xattr -cr /Applications/UtaBox.app
```

</details>

<details>
<summary><strong>スマホリモコンが Wi-Fi 経由で接続できない</strong></summary>

1. Mac とスマホが同じ Wi-Fi に繋がっているか確認してください（ゲスト用 Wi-Fi など端末間通信が遮断されている環境では接続できません）。
2. macOS の **システム設定 -> プライバシーとセキュリティ -> ローカルネットワーク** で **UtaBox** が許可されているか確認してください。
3. ファイアウォールを有効にしている場合は、ポート `8000` の受信を許可してください。

</details>

<details>
<summary><strong>スマホ側にアプリのインストールは必要ですか？</strong></summary>

不要です。同じ Wi-Fi に繋いで QR コードを読み取るだけで、Safari や Chrome からスマホリモコンを使えます。

</details>

<details>
<summary><strong>手持ちの MP4 や MP3 ファイルを使ってオフラインで歌えますか？</strong></summary>

はい。キャッシュ済みの曲はオフラインで再生でき、**Library** や **Settings** のフォルダスキャン機能でローカルの動画・音声ファイル（同名の `.lrc` 歌詞ファイル含む）を取り込めます。

</details>

<details>
<summary><strong>通常の MV からボーカルを消せますか？</strong></summary>

はい。Stage 1 ではブラウザ上でリアルタイムにセンター定位のボーカルを抑えつつ低音（180Hz 以下）を残します。より綺麗に消したい場合は、**Studio AI** を実行するとローカルの Demucs で伴奏とボーカルを分離できます。

</details>

<details>
<summary><strong>YouTube でログイン要求や取得エラーが出る場合は？</strong></summary>

**Settings** から Netscape 形式の `cookies.txt` をアップロードするか、アプリ内蔵の分離ブラウザで YouTube にログインしてください。HTTP/SOCKS プロキシの設定にも対応しています。

</details>

<details>
<summary><strong>初回だけ Studio AI の処理が遅い・CPU 使用率が高いのはなぜですか？</strong></summary>

初回実行時は Demucs と faster-whisper のモデルデータをダウンロードし、ローカル環境で音声分離を行います。処理中でも Stage 1 ですぐに歌い始められ、不要な場合は **Settings** から自動実行をオフにできます。

</details>

<details>
<summary><strong>起動時にポート 8000 が既に使用中と言われる</strong></summary>

既に起動している UtaBox（メニューバーアイコンやヘッダーの **Quit** ボタン）を終了してからやり直してください。ソースから起動する場合は `--port 8080` で別ポートを指定できます。

</details>

## テストの実行

```bash
cd server
uv run pytest -v
```

## クレジット・謝辞

UtaBox は以下のオープンソースプロジェクトの力を借りて作られています。

- **音声・AI:** [Demucs](https://github.com/facebookresearch/demucs) (MIT)、[faster-whisper](https://github.com/SYSTRAN/faster-whisper) (MIT)、[FFmpeg](https://ffmpeg.org/) (LGPL/GPL)、[imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) (BSD-2-Clause)、[yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense)、[ytmusicapi](https://github.com/sigma67/ytmusicapi) (MIT)
- **歌詞・言語処理:** [LRCLIB](https://lrclib.net/)（オープンな同期歌詞データベース）、[fugashi](https://github.com/polm/fugashi) (MIT)、[unidic-lite](https://github.com/polm/unidic-lite)、[pykakasi](https://codeberg.org/miurahr/pykakasi) (GPL-3.0)、[pypinyin](https://github.com/mozillazg/python-pinyin) (MIT)
- **サーバー・Web UI:** [FastAPI](https://github.com/fastapi/fastapi) (MIT)、[Uvicorn](https://github.com/encode/uvicorn) (BSD-3-Clause)、[aiosqlite](https://github.com/omnilib/aiosqlite) (MIT)、[python-zeroconf](https://github.com/python-zeroconf/python-zeroconf) (LGPL-2.1)、[React](https://github.com/facebook/react) (MIT)、[Vite](https://github.com/vitejs/vite) (MIT)、[Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) (MIT)、[Lucide](https://github.com/lucide-icons/lucide) (ISC)、[node-qrcode](https://github.com/soldair/node-qrcode) (MIT)
- **macOS パッケージング:** [PyInstaller](https://github.com/pyinstaller/pyinstaller)、[rumps](https://github.com/jaredks/rumps) (BSD-3-Clause)

## ライセンス

UtaBox は **GNU General Public License v3.0 (GPL-3.0)** のもとで公開されています。詳細は [LICENSE](LICENSE) をご覧ください。
