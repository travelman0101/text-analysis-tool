# 同梱しているライブラリ

外部のCDNに頼らずに動くよう、使っているライブラリをここに同梱しています。

| ファイル | ライブラリ | 版 | ライセンス | ライセンス全文 |
|---|---|---|---|---|
| `kuromoji.js` | kuromoji.js（build/kuromoji.js） | 0.1.2 | Apache License 2.0 | `LICENSE-kuromoji.txt`、`NOTICE-kuromoji.md` |
| `../dict/*.dat.gz` | kuromoji.js 同梱の辞書（mecab-ipadic-2.7.0-20070801 から作成） | 0.1.2 | NAIST（mecab-ipadic）のライセンス | `NOTICE-kuromoji.md` |
| `xlsx.full.min.js` | SheetJS Community Edition | 0.18.5 | Apache License 2.0 | `LICENSE-sheetjs.txt` |
| `d3-force.min.js` | d3-force | 3.0.1 | ISC License | `LICENSE-d3.txt` |
| `d3-dispatch.min.js` | d3-dispatch | 3.0.2 | ISC License | `LICENSE-d3.txt` |
| `d3-quadtree.min.js` | d3-quadtree | 3.0.2 | ISC License | `LICENSE-d3.txt` |
| `d3-timer.min.js` | d3-timer | 3.0.2 | ISC License | `LICENSE-d3.txt` |

## kuromoji.js への変更

`kuromoji.js` は npm の kuromoji@0.1.2 の `build/kuromoji.js` に、辞書を読み込む部分（`BrowserDictionaryLoader.prototype.loadArrayBuffer`）だけ変更を加えています。差分は `kuromoji_patch.diff` です。

- 受け取ったデータの先頭2バイトが gzip（`0x1f 0x8b`）のときだけ展開する。GitHub Pages などが `.gz` を展開済みで送ってきた場合も、そのまま使えるようにするため
- 読み込みの進み具合を画面に知らせる
- 通信エラーのときに分かりやすいメッセージを返す

kuromoji.js にはさらに zlib.js（MIT License）と doublearray（MIT License）が含まれています（`kuromoji.js` の中の著作権表示を参照）。

d3 の各モジュールの著作権者とライセンス文は同じ（Copyright 2010-2026 Mike Bostock、ISC License）なので、`LICENSE-d3.txt` にまとめています。
