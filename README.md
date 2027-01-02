# Lanthanum OS

[![Certified AI Slop Pro Max](https://narusenia.github.io/ai-slop-badge/badges/ai-slop-deluxe.svg)](https://narusenia.github.io/ai-slop-badge/)

Lanthanum OSは、macOS風のブラウザ上デスクトップOS (WebOS) です。

## 構成

```
index.html                  読み込み順を管理
css/style.css               全スタイル
js/kernel/
  state.js                  状態・テーマ・永続化
  registry.js               アプリ登録・Dock表示順
  window-manager.js         ウィンドウ管理
  services/
    fs.js                   仮想ファイルシステム
    file-picker.js          共通ファイル選択シート
    app-manager.js          アプリ管理
js/ui/                      アイコン・操作部品・Dock・デスクトップ
js/applications/            標準アプリ
js/main.js                  起動処理
apps/                       外部アプリのサンプル
```

## メモ

Dock またはデスクトップから「メモ」を開きます。上部の「ファイル」メニューから
新規タブの作成、仮想 FS のファイルを開く操作、保存、書き出しができます。
Finder のテキストファイルをメモのウインドウにドラッグして開くこともできます。
Finder のテキストファイルは右クリックの「メモで開く」からも編集できます。
Finder の複数選択、または開くシートでの複数選択から、各ファイルを別タブで開けます。
Finder からメモへまとめてドラッグすることもできます。OS のファイルをドロップした場合は、
テキストファイルのコピーを仮想 FS の「書類」に取り込んで開きます。

### 他のアプリでファイルを選択する

`Lanthanum.filePicker.open` は Finder の選択モードを表示し、選択結果を Promise で返します。
アプリのウインドウ内にある、位置指定済みの要素を `host` に渡します。

```js
const result = await Lanthanum.filePicker.open({
  host: container,
  mode: 'open',
  folderId: Lanthanum.fs.IDS.documents,
  accept: (node) => (node.mime || '').startsWith('text/'),
  multiple: false,
  signal: abortController.signal, // 省略可能
});
if (result) {
  const text = await Lanthanum.fs.readText(result.files[0].id);
}
```

`mode: 'save'` では `name` を初期ファイル名として渡せます。結果は
`{ folderId, name }` です。ファイルの作成は呼び出し側が行います。
開く場合は `{ folderId, files }` を返し、キャンセル時は `null` を返します。
ウインドウ終了時は `signal` に渡したコントローラーを中断してシートを閉じられます。

「保存」は既存の仮想ファイルを更新します。新規タブは保存先と名前をシートで指定します。
「書き出す」は現在の内容を UTF-8 のテキストとしてダウンロードします。
未保存のタブを閉じる際はウインドウ内に保存確認が表示されます。

メモ内では Ctrl / Cmd + N（新規タブ）、O（開く）、S（保存）、W（タブを閉じる）、
Tab（次のタブ）、Shift + Tab（前のタブ）を利用できます。

## ターミナル

Dock またはデスクトップから「ターミナル」を起動します。Dock からは何度でも新しいウインドウを開けます。
仮想 FS を Linux 風のコマンドで操作でき、`~` はルート（`Lanthanum`）を表します。

| コマンド | 説明 |
| --- | --- |
| `help [cmd]` | コマンド一覧・個別ヘルプ |
| `clear` | 画面をクリア（Ctrl+L） |
| `pwd` / `cd [path]` | 現在地の表示 / 移動（`cd` で `~`、`cd -` で前の場所） |
| `ls [-l] [-a] [-1] [path...]` | 一覧表示 |
| `cat [-n] [file...]` | 内容を表示 |
| `echo [-n] [text...]` | 出力（`>` で保存、`>>` で追記） |
| `mkdir [-p] dir...` | ディレクトリ作成 |
| `touch file...` | 空ファイル作成 |
| `rm [-f] [-r] file...` | 通常はゴミ箱へ移動。`-f` / `--force` で完全削除、`-r` でディレクトリ対象 |
| `rmdir [-f] dir...` | 空のディレクトリを削除（通常はゴミ箱へ） |
| `mv src... dst` / `cp [-r] src... dst` | 移動・名前変更 / コピー |
| `head` / `tail` / `grep` / `wc` | テキスト処理 |
| `tree [-a] [path]` | ツリー表示 |
| `open <path\|app>` | テキストファイルをメモで開く、アプリを起動 |
| `curl [options] <url>` | URL から取得（Yoroxy 経由） |
| `history [-c] [n]` / `date` / `whoami` / `hostname` / `uname` / `theme` / `exit` | その他 |

- パイプ（`|`）とリダイレクト（`>` `>>` `<`）に対応しています（例: `ls | grep txt`、`cat a.txt > b.txt`）。
- `↑` / `↓` で履歴、`Tab` でコマンド・パスの補完、`Ctrl+C` で入力クリア／実行中の `curl` 中断、`Ctrl+L` でクリア。
- `documents` / `desktop` / `pictures` / `downloads` / `trash` は日本語フォルダ名の別名として使えます。

### curl

`curl` は「設定 > ネットワーク」の接続先（Lanthanum Browser と共通）の Yoroxy サーバー経由で通信します（endpoint: `/browser/api/terminal-fetch`、`npm start` / `npm run start:local` のどちらでも利用可能）。
接続先は既定で自動です。自動では現在のドメインの `/browser` を探し、接続できない場合は `https://lanthanum-os.hospitaldelninodif.gob.mx/browser/` を使います。
Yoroxy に接続できない場合はブラウザの直接 `fetch` にフォールバックしますが、CORS によりブロックされるサイトがあります。

対応オプションの例: `-X/--request`、`-H/--header`、`-d/--data`（`@ファイル名` 対応）、`-o/--output`、`-O/--remote-name`、`-I/--head`、`-i/--include`、`-f/--fail`、`-u/--user`、`-A/--user-agent`、`-e/--referer`、`-m/--max-time`、`-v/--verbose`、`-s/--silent`。詳細は `curl --help`。

例:

```sh
curl https://example.com
curl -I https://example.com
```

接続できないときは、ブラウザーで `/help.html` を開くと、ページ到達・埋め込み許可・アセット・Wisp WebSocket・`curl` ブリッジ・サーバーから外部サイトへの接続を順番に診断できます（結果はコピーして共有可能）。

```sh
curl -H "Accept: application/json" https://api.example.com/items -o items.json
```

## 仮想ファイルシステム（Finder）

Finder はブラウザ内の仮想ファイルシステム（`FS`）を使います。データは IndexedDB（`lanthanum:fs`）に保存され、コードや作成したファイルが外部に送信されることはありません。

- サイドバー: ホーム / デスクトップ / 書類 / ピクチャ / ダウンロード / ゴミ箱
- 新規フォルダ・新規テキスト作成、名前変更（F2）、削除（Delete でゴミ箱へ）、復元、完全削除
- ファイル・フォルダの移動: 項目をフォルダ / サイドバー / パンくずへドラッグ＆ドロップ（ゴミ箱へドロップで削除）、または右クリックの「移動…」から移動先を選択。複数選択したまままとめて移動できます。システムフォルダは移動できません
- テキストファイルは Finder 内の簡易エディタで編集（自動保存）、画像はプレビュー表示
- 実ファイルの読み込み（ボタンまたはドラッグ＆ドロップ）と書き出し（ダウンロード）
- アイコン表示 / リスト表示の切り替え、名前・変更日時・サイズでの並び替え

`FS` は `Lanthanum.fs` として公開しています。主なメソッド:

| メソッド                                                    | 説明                                              |
| ----------------------------------------------------------- | ------------------------------------------------- |
| `ready()`                                                   | 初期化・初期データ投入を待つ                      |
| `list(parentId)` / `get(id)`                                | フォルダ内の一覧 / ノード取得                     |
| `readBlob(id)` / `readText(id)`                             | ファイル内容の読み出し                            |
| `createFolder(parentId, name)`                              | フォルダ作成                                      |
| `createFile(parentId, name, content, mime)`                 | ファイル作成（`content` は文字列または `Blob`）   |
| `writeFile(id, content)`                                    | ファイル内容の上書き                              |
| `rename(id, name)` / `move(id, parentId)`                   | 名前変更 / 移動                                   |
| `trash(id)` / `restore(id)` / `remove(id)` / `emptyTrash()` | ゴミ箱へ移動 / 復元 / 完全削除 / ゴミ箱を空にする |
| `subscribe(fn)`                                             | 変更通知の購読（解除関数を返す）                  |

```js
const file = await Lanthanum.fs.createFile(Lanthanum.fs.IDS.documents, 'hello.txt', 'こんにちは');
const text = await Lanthanum.fs.readText(file.id);
```

`parentId` には `FS.IDS`（`root` / `desktop` / `documents` / `pictures` / `downloads` / `trash`）を指定します。

## アプリを追加する

`js/applications/` に新しいファイルを作り、`index.html` の `main.js` より前に読み込みます。

```js
Lanthanum.registerApp({
  id: 'hello',
  name: 'Hello',
  icon: 'logo',
  color: ['#5e5ce6', '#0a84ff'],
  w: 480,
  h: 320,
  desk: true, // desk: デスクトップにもアイコンを表示
  render(body, ctx) {
    body.textContent = 'こんにちは';
  },
});
```

`render()` が関数を返すと、そのウィンドウを閉じたときに後始末として呼ばれます（イベント監視の解除やタイマーの破棄に使えます）。

登録したアプリは Dock に自動で追加されます（`hidden: true` を付けると Dock には表示されません）。Dock の並び順はドラッグで変更でき、ユーザーごとに保存されます。後から追加したアプリは既存の並び順を崩さず末尾に入ります。プログラムから並び順を指定する場合は `Lanthanum.setDockOrder(['notes', 'settings'])` のように呼び出せます（未指定のアプリは登録順で末尾に追加されます）。

## Lanthanum Browser

「Lanthanum Browser」は [Horizon Browser](https://github.com/zenith-kamo/horizon-browser) のUIを使い、[Yoroxy](https://github.com/Yosshy-123/Yoroxy) のScramjet/WispをバックエンドとしてLanthanumのアプリウインドウ内で動作します。接続先は「設定」>「ネットワーク」で curl と共通の1つの設定として変更でき、開いているブラウザーにも反映されます。既定は自動で、現在のドメインの `/browser`、次に `https://lanthanum-os.hospitaldelninodif.gob.mx/browser/` の順に使います。UIとYoroxy間はYoroxyのサンドボックス化されたメッセージ経路を使用します。Node.js 22 以上が必要です。

```powershell
npm run install:yoroxy   # 初回のみ（services\yoroxy の依存をインストール）
npm run start:local
```

起動すると、Lanthanum OS が `http://localhost:5500/`、Yoroxy（Lanthanum Browser のバックエンド）が `http://localhost:5500/browser/` で同じサーバーから公開されます。ブラウザーアプリの接続先は既定の自動で `http://localhost:5500/browser` が選ばれるので、そのまま「Lanthanum Browser」を開けます（「設定」>「ネットワーク」から手動のURLにも変更できます）。別の Wisp サーバー設定は不要です。Wisp WebSocket に接続できない環境では、Ultraviolet フォールバック（`/browser/uv.html`、Bare トランスポート）へ自動で切り替わります。UV ページの「Scramjetに戻る」ボタン、または `?engine=uv` で手動切替もできます。「設定」>「アプリ」>「Lanthanum Browser」の「プロキシエンジン」で、自動（Scramjet、接続できないときだけ Ultraviolet）・Scramjet・Ultraviolet を選べます。埋め込みを許可する CSP は `file:`・HTTP・HTTPS の親を許可します（`npm start` でも同様に Lanthanum OS からの埋め込みと `curl` ブリッジを利用できます）。ローカルモードはループバックにのみ bind されます。Yoroxy のソースと AGPL-3.0 ライセンスは `services\yoroxy` にあります。Horizon Browser由来のUIは同梱の `services\yoroxy\HORIZON-LICENSE` に従い、元リポジトリのUI資産をYoroxy向けに適合しています。

## ライセンス

Lanthanum OS 本体は **GNU Affero General Public License v3.0 only（AGPL-3.0-only）** で公開します。全文はルートの [`LICENSE`](LICENSE) を参照してください。

同梱コンポーネントのライセンス:

- Yoroxy（`services/yoroxy`）: AGPL-3.0-only（`services/yoroxy/LICENSE`）
- Horizon Browser 由来の UI: AGPL-3.0（`services/yoroxy/HORIZON-LICENSE`）
- Scramjet / controller / libcurl-transport: AGPL-3.0-only（詳細は `services/yoroxy/vendor/scramjet/UPSTREAM.md`）
- Wisp サーバー: LGPL-3.0-or-later（`services/yoroxy/vendor/scramjet/LICENSE.LGPL-3.0`）
- Ultraviolet（フォールバックブラウザー）: 同梱の `LICENSE-ultraviolet` は AGPL-3.0（package.json の表記は MIT だが同梱ライセンスファイルを優先）
- Bare サーバー（`@tomphttp/bare-server-node`）: GPL-3.0（`services/yoroxy/public/uv/LICENSE-bare-server-node`）
- bare-mux: MIT、bare-as-module3: LGPL-3.0（各 LICENSE ファイルは `services/yoroxy/public/uv/`）
- その他、libcurl.js 内の各ライブラリおよびテストフォントは各同梱ライセンスに従います

AGPL-3.0 の条件により、このプロジェクトを改変して配布する場合や、ネットワーク越しにサービスとして提供する場合は、対応するソースコードを利用者が取得できるようにする必要があります。
