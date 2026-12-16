/* 実データでの基準値の照合（Node）。データはリポジトリに入れず、手元のファイルを指定して読むだけ。
   使い方：node tests/check-real-data.js "C:\path\to\インタビュー記事_KHコーダー用.xlsx" */
const XLSX = require('xlsx');
const path = require('path');
const kuromoji = require('kuromoji');
const KH = require('../js/analysis.js');

const file = process.argv[2];
if (!file) { console.error('Excelファイルのパスを指定してください'); process.exit(2); }
const FORCED = 'サーチファンド ディープテック 事業承継 社会実装 スケールアップ スタートアップ ベンチャー イグジット シード アントレプレナーシップ 起業サークル 社会人基礎力 自己資金 大学発ベンチャー'.split(' ');
// 指示書 §3 の基準値
const EXPECT = { docs: 192, sentences: 23819, chars: 1167405, tokens: 195652, types: 14338, top: [['思う', 3305], ['人', 1985], ['事業', 1834], ['自分', 1823], ['会社', 1820]], kwic: 683, caShare: 0.785,
  count: { '上位': [14, 83], '中位': [0, 8], '下位': [0, 5] } };

const wb = XLSX.readFile(file);
const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: false });
const H = aoa[0].map(h => String(h).trim());
const textCol = KH.guessTextColumn(H);
const rows = aoa.slice(1).map(r => Object.fromEntries(H.map((h, i) => [h, r[i] ?? '']))).filter(r => String(r[textCol]).trim());

kuromoji.builder({ dicPath: path.join(__dirname, '../dict') }).build((e, tk) => {
  if (e) throw e;
  const t0 = Date.now();
  const docs = rows.map((r, i) => { const text = String(r[textCol]); return { id: r['サンプルID'] || i + 2, text, row: r, words: KH.extract(text, tk.tokenize(text), FORCED, new Set()) }; });
  const ms = Date.now() - t0;
  const freq = KH.frequency(docs);
  const val = (d, c) => String(d.row[c] ?? '').trim();
  const got = {
    docs: docs.length, sentences: KH.frequency.sentences, chars: docs.reduce((a, d) => a + d.text.length, 0),
    tokens: freq.reduce((a, f) => a + f.tf, 0), types: freq.length,
    top: freq.slice(0, 5).map(f => [f.w, f.tf]), kwic: KH.kwic(docs, '起業', 30).length,
  };
  const g = d => { const v = val(d, '階層×起業区分'); return KH.isBlank(v) ? null : v; };
  const cats = [...new Set(docs.map(g).filter(Boolean))].sort(KH.compareValues);
  const ca = KH.correspondence(docs, freq, g, cats, 10, 60);
  got.caShare = ca.share[0] + ca.share[1];
  got.count = {};
  for (const a of ['上位', '中位', '下位']) got.count[a] = ['学生起業', '既卒起業'].map(b => docs.filter(d => val(d, '大学階層') === a && val(d, '起業区分') === b).length);

  const lines = [];
  let ok = true;
  const cmp = (name, a, b, pass) => { lines.push(`${pass ? 'OK ' : 'NG '} ${name}: ${JSON.stringify(a)}（基準 ${JSON.stringify(b)}）`); ok = ok && pass; };
  for (const k of ['docs', 'sentences', 'chars', 'tokens', 'types', 'kwic']) cmp(k, got[k], EXPECT[k], got[k] === EXPECT[k]);
  cmp('top5', got.top, EXPECT.top, JSON.stringify(got.top) === JSON.stringify(EXPECT.top));
  cmp('caShare', +got.caShare.toFixed(4), EXPECT.caShare, Math.abs(got.caShare - EXPECT.caShare) < 0.005);
  cmp('count', got.count, EXPECT.count, JSON.stringify(got.count) === JSON.stringify(EXPECT.count));
  // 指示書2：分析に使う品詞の選び方ごとの基準値（1語ずつ、その場面の品詞で絞る）
  const POS_EXPECT = {
    all: { tokens: 195652, types: 14338, top: [['思う', 3305], ['人', 1985], ['事業', 1834]] },
    noun: { tokens: 147154, types: 12178, top: [['人', 1985], ['事業', 1834], ['自分', 1823], ['会社', 1820], ['企業', 1002]] },
    nounOnly: { tokens: 89119, types: 7676, top: [['人', 1985], ['事業', 1834], ['自分', 1823], ['会社', 1820], ['企業', 1002]] },
  };
  for (const [k, ex] of Object.entries(POS_EXPECT)) {
    const fr = KH.frequency(KH.filterByPos(docs, KH.POS_PRESETS[k]));
    const tokens = fr.reduce((a, f) => a + f.tf, 0);
    const top = fr.slice(0, ex.top.length).map(f => [f.w, f.tf]);
    cmp(`品詞 ${k} 総抽出語数`, tokens, ex.tokens, tokens === ex.tokens);
    cmp(`品詞 ${k} 異なり語数`, fr.length, ex.types, fr.length === ex.types);
    cmp(`品詞 ${k} 上位`, top, ex.top, JSON.stringify(top) === JSON.stringify(ex.top));
  }
  console.log(`語の分割 ${ms}ms（Node）／対応分析のカテゴリ ${cats.join(', ')}`);
  console.log(lines.join('\n'));
  console.log(ok ? 'すべて基準値どおり' : '基準値とずれた項目あり');
  process.exit(ok ? 0 : 1);
});
