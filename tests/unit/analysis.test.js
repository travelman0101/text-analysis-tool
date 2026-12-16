/* 計算部分（js/analysis.js）の単体テスト。node --test で動く */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const kuromoji = require('kuromoji');
const KH = require('../../js/analysis.js');

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≠ ${b} (±${tol})`);

let tk;
test.before(() => new Promise((res, rej) =>
  kuromoji.builder({ dicPath: path.join(__dirname, '../../dict') }).build((e, t) => e ? rej(e) : res(tk = t))));
const words = (text, forced = [], stop = []) => KH.extract(text, tk.tokenize(text), forced, new Set(stop));

test('カイ二乗分布のp値：各自由度の5%点で約0.05', () => {
  near(KH.chi2p(3.841, 1), 0.05, 0.0005, 'df=1');
  near(KH.chi2p(5.991, 2), 0.05, 0.0005, 'df=2');
  near(KH.chi2p(7.815, 3), 0.05, 0.0005, 'df=3');
  near(KH.chi2p(6.635, 1), 0.01, 0.0002, 'df=1, 1%点');
  near(KH.chi2p(11.345, 3), 0.01, 0.0002, 'df=3, 1%点');
  assert.equal(KH.chi2p(0, 2), 1);
  assert.ok(KH.chi2p(100, 1) < 1e-20);
});

test('Jaccard係数', () => {
  assert.equal(KH.jaccard(new Set([1, 2, 3]), new Set([2, 3, 4])), 0.5);
  assert.equal(KH.jaccard(new Set([1]), new Set([2])), 0);
  assert.equal(KH.jaccard(new Set(), new Set()), 0);
  assert.equal(KH.jaccard(new Set([1, 2]), new Set([1, 2])), 1);
});

test('文の区切り：。！？で区切り、閉じかっこは前の文に含める', () => {
  assert.deepEqual(KH.sentenceStarts('今日は晴れ。明日は雨！本当？'), [0, 6, 11]);
  assert.deepEqual(KH.sentenceStarts('「すごい。」と言った。'), [0, 6]);
  assert.deepEqual(KH.sentenceStarts('終わり。'), [0]);
  assert.deepEqual(KH.sentenceStarts(''), [0]);
});

test('文の数と出現文書数の集計', () => {
  const docs = [
    { text: '起業した。起業は大変。', words: [{ w: '起業', at: 0 }, { w: '起業', at: 5 }, { w: '大変', at: 8 }] },
    { text: '大変だった。', words: [{ w: '大変', at: 0 }] },
  ];
  const f = KH.frequency(docs);
  assert.equal(KH.frequency.sentences, 3);
  const kigyo = f.find(x => x.w === '起業'), taihen = f.find(x => x.w === '大変');
  assert.equal(kigyo.tf, 2); assert.equal(kigyo.df, 1); assert.equal(kigyo.sents.size, 2);
  assert.equal(taihen.tf, 2); assert.equal(taihen.df, 2);
});

test('強制抽出語：「大学発ベンチャー」が1語になる（長い語を優先）', () => {
  const text = '大学発ベンチャーを立ち上げた。ベンチャーは楽しい。';
  const plain = words(text).map(t => t.w);
  assert.ok(!plain.includes('大学発ベンチャー'), '強制抽出なしでは1語にならない');
  const ws = words(text, ['ベンチャー', '大学発ベンチャー']);
  const tags = ws.filter(t => t.pos === 'タグ').map(t => t.w);
  assert.deepEqual(tags, ['大学発ベンチャー', 'ベンチャー']);
  // 位置と長さが本文と一致する（KWICで使う）
  const first = ws.find(t => t.w === '大学発ベンチャー');
  assert.equal(text.slice(first.at, first.at + first.len), '大学発ベンチャー');
});

test('品詞の選別：ひらがなだけの語・助詞は除き、基本形にまとめる', () => {
  const ws = words('私は会社を作りました。とても楽しかったです。').map(t => `${t.w}/${t.pos}`);
  assert.ok(ws.includes('会社/名詞'));
  assert.ok(ws.includes('作る/動詞'), '動詞は基本形');
  assert.ok(ws.includes('楽しい/形容詞'), '形容詞は基本形');
  assert.ok(!ws.some(x => x.startsWith('私/')), '代名詞は除く');
  assert.ok(!ws.some(x => x.startsWith('とても/')), 'ひらがなだけの副詞は除く');
});

test('使用しない語は数えない', () => {
  const ws = words('会社で思うことを話した。', [], ['思う']).map(t => t.w);
  assert.ok(!ws.includes('思う'));
  assert.ok(ws.includes('会社'));
});

test('文字列検索の代替：1語として取り出されない語を本文の文字列として数える', () => {
  const docs = [{ text: '投資家に会った。投資家は厳しい。', words: [] }, { text: '投資をした。', words: [] }, { text: '家族と話した。', words: [] }];
  const e = KH.stringEntry(docs, '投資家');
  assert.equal(e.tf, 2); assert.equal(e.df, 1); assert.ok(e.str);
  assert.deepEqual([...e.docs], [0]);
});

test('KWIC：語として見つからなければ文字列で探す。絞り込みも効く', () => {
  const text = '前職では営業をしていた。前職の経験が役立った。';
  const docs = [{ id: 'A', text, words: words(text), row: { g: 'x' } }, { id: 'B', text: '前職は銀行。', words: words('前職は銀行。'), row: { g: 'y' } }];
  const rows = KH.kwic(docs, '前職', 5);
  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.hit === '前職'));
  const only = KH.kwic(docs, '前職', 5, d => d.row.g === 'y');
  assert.equal(only.length, 1); assert.equal(only[0].id, 'B');
  const tok = KH.kwic(docs, '営業', 4);
  assert.equal(tok.length, 1); assert.ok(!tok[0].str); assert.equal(tok[0].left, '前職では');
});

test('特徴語：グループ内の割合が全体より高い語だけをJaccard順に', () => {
  const mk = (g, ws) => ({ row: { g }, words: ws.map(w => ({ w })) });
  const docs = [mk('A', ['研究', '仲間']), mk('A', ['研究']), mk('B', ['前職', '仲間']), mk('B', ['前職']), mk('', ['研究'])];
  const freq = ['研究', '仲間', '前職'].map(w => { const d = new Set(); docs.forEach((x, i) => x.words.some(t => t.w === w) && d.add(i)); return { w, pos: '名詞', tf: d.size, df: d.size, docs: d }; });
  const r = KH.characteristic(docs, freq, d => d.row.g || null, 1, 10);
  assert.equal(r.n, 4);
  const A = r.groups.find(g => g.group === 'A'), B = r.groups.find(g => g.group === 'B');
  assert.deepEqual(A.rows.map(x => x.w), ['研究']); // 仲間は A・B で同じ割合なので対象外
  near(A.rows[0].jaccard, 2 / 2, 1e-9);
  assert.deepEqual(B.rows.map(x => x.w), ['前職']);
});

test('グループ比較：割合・カイ二乗値・p値・期待度数5未満の印', () => {
  // 語あり：A 8/10、B 2/10 → 2×2表のカイ二乗値は 7.2
  const docs = [], d = new Set();
  for (let i = 0; i < 20; i++) { docs.push({ row: { g: i < 10 ? 'A' : 'B' } }); if ((i < 10 && i < 8) || (i >= 10 && i < 12)) d.add(i); }
  const freq = [{ w: '語', df: d.size, docs: d }];
  const r = KH.compare(docs, freq, x => x.row.g, ['A', 'B'], null, 1, 10);
  const row = r.rows[0];
  assert.deepEqual(r.size, [10, 10]);
  near(row.pct[0], 0.8, 1e-9); near(row.pct[1], 0.2, 1e-9); near(row.all, 0.5, 1e-9);
  near(row.chi, 7.2, 1e-9);
  near(row.p, KH.chi2p(7.2, 1), 1e-12);
  assert.ok(row.p < 0.01);
  assert.equal(row.smallE, false);
  const r2 = KH.compare(docs, [...freq, { w: '稀', df: 1, docs: new Set([0]) }], x => x.row.g, ['A', 'B'], ['稀', 'ない語'], 1, 10);
  assert.equal(r2.rows[0].smallE, true);
  assert.equal(r2.rows[1].found, false);
});

// Greenacre の喫煙データ（対応分析の教科書的な例）。既知の結果：主慣性 0.07476, 0.01002（寄与率 87.8%、11.8%）
const SMOKE = { rows: ['SM', 'JM', 'SE', 'JE', 'SC'], cols: ['none', 'light', 'medium', 'heavy'], n: [[4, 2, 3, 2], [4, 3, 7, 4], [25, 10, 12, 4], [18, 24, 33, 13], [10, 6, 7, 2]] };
function tableToDocs(t) {
  // 列ごとに文書を作り、行 i の語を列 j の n[i][j] 件の文書に入れる
  const docs = [], freq = t.rows.map(w => ({ w, docs: new Set(), df: 0 }));
  t.cols.forEach((c, j) => {
    const m = Math.max(...t.n.map(r => r[j]));
    const start = docs.length;
    for (let k = 0; k < m; k++) docs.push({ row: { g: c } });
    t.n.forEach((r, i) => { for (let k = 0; k < r[j]; k++) freq[i].docs.add(start + k); });
  });
  freq.forEach(f => f.df = f.docs.size);
  return { docs, freq };
}
test('対応分析：既知の結果（Greenacreの喫煙データ）と一致する', () => {
  const { docs, freq } = tableToDocs(SMOKE);
  const ca = KH.correspondence(docs, freq, d => d.row.g, SMOKE.cols, 1, 100);
  assert.equal(ca.dims, 2);
  near(ca.share[0], 0.07476 / 0.08519, 0.002, '成分1の寄与率');
  near(ca.share[1], 0.01002 / 0.08519, 0.002, '成分2の寄与率');
  // 列の主座標（符号は任意なので絶対値で比べる）
  const known = { none: [-0.393, 0.030], light: [0.099, -0.141], medium: [0.196, -0.007], heavy: [0.294, 0.198] };
  ca.cols.forEach(c => { near(Math.abs(c.x[0]), Math.abs(known[c.label][0]), 0.003, c.label + ' 成分1'); near(Math.abs(c.x[1]), Math.abs(known[c.label][1]), 0.003, c.label + ' 成分2'); });
  const knownR = { SM: [-0.066, 0.194], JM: [0.259, 0.243], SE: [-0.381, 0.011], JE: [0.233, -0.058], SC: [-0.201, -0.079] };
  ca.rows.forEach(r => { near(Math.abs(r.x[0]), Math.abs(knownR[r.label][0]), 0.003, r.label + ' 成分1'); near(Math.abs(r.x[1]), Math.abs(knownR[r.label][1]), 0.003, r.label + ' 成分2'); });
  // 対称表示の性質：列の主座標を行の質量で重みづけした平均は0
  const f = SMOKE.n.flat().reduce((a, b) => a + b, 0);
  const colMass = SMOKE.cols.map((_, j) => SMOKE.n.reduce((a, r) => a + r[j], 0) / f);
  near(ca.cols.reduce((a, c, j) => a + colMass[j] * c.x[0], 0), 0, 1e-9);
});

test('対応分析：値が2種類のときは1次元だけ（画面では図の代わりに説明文）', () => {
  const t = { rows: ['a', 'b', 'c'], cols: ['X', 'Y'], n: [[5, 1], [2, 6], [3, 3]] };
  const { docs, freq } = tableToDocs(t);
  const ca = KH.correspondence(docs, freq, d => d.row.g, t.cols, 1, 100);
  assert.equal(ca.dims, 1);
  assert.ok(ca.cols.every(c => c.x[1] === 0));
  near(ca.share[0], 1, 1e-9);
});

test('固有値分解（Jacobi法）', () => {
  const { values } = KH.jacobi([[2, 1], [1, 2]]);
  assert.deepEqual(values.map(v => Math.round(v * 1e9) / 1e9).sort(), [1, 3]);
});

test('Louvain：2つの離れたまとまりを分ける', () => {
  const links = [[0, 1], [1, 2], [0, 2], [3, 4], [4, 5], [3, 5], [2, 3]].map(([s, t], i) => ({ source: s, target: t, v: i === 6 ? 0.1 : 1 }));
  const c = KH.louvain(6, links);
  assert.equal(c[0], c[1]); assert.equal(c[1], c[2]);
  assert.equal(c[3], c[4]); assert.equal(c[4], c[5]);
  assert.notEqual(c[0], c[3]);
});

test('空欄・不完全な値の判定', () => {
  for (const v of ['', '  ', '_既卒', '上位_', '（空欄）', null, undefined]) assert.equal(KH.isBlank(v), true, String(v));
  for (const v of ['上位', '上位_既卒', '学生起業']) assert.equal(KH.isBlank(v), false, v);
});

test('並び順：上位→中位→下位→学生起業→既卒起業、組み合わせも同じ規則', () => {
  assert.deepEqual(['既卒起業', '下位', '学生起業', '上位', '中位'].sort(KH.compareValues), ['上位', '中位', '下位', '学生起業', '既卒起業']);
  assert.deepEqual(['下位_既卒', '上位_既卒', '中位_既卒', '上位_学生'].sort(KH.compareValues), ['上位_学生', '上位_既卒', '中位_既卒', '下位_既卒']);
  assert.deepEqual(['中位×既卒起業', '上位×既卒起業', '上位×学生起業'].sort(KH.compareValues), ['上位×学生起業', '上位×既卒起業', '中位×既卒起業']);
  assert.deepEqual(['（空欄）', 'B', 'A'].sort(KH.compareValues), ['A', 'B', '（空欄）']);
});

test('列の自動選択：本文の列・初期値の列・IDの列', () => {
  const H = ['発言本文', 'サンプルID', '起業区分', '大学階層', '階層×起業区分', 'URL', '文字数', '備考'];
  assert.equal(KH.guessTextColumn(H), '発言本文');
  assert.equal(KH.guessTextColumn(['名前', 'Text']), 'Text');
  assert.equal(KH.guessTextColumn(['A', 'B']), 'A');
  assert.deepEqual(KH.variableColumns(H, '発言本文'), ['サンプルID', '起業区分', '大学階層', '階層×起業区分']);
  assert.equal(KH.defaultColumn(H, '発言本文', '大学階層'), '大学階層');
  // 希望の列名がなければ2列目
  assert.equal(KH.defaultColumn(['テキスト', 'グループ', '地域'], 'テキスト', '大学階層'), 'グループ');
  assert.equal(KH.defaultColumn(['グループ', 'テキスト', '地域'], 'テキスト', '大学階層'), 'グループ');
  assert.equal(KH.guessIdColumn(H), 'サンプルID');
  assert.equal(KH.guessIdColumn(['ID', 'x']), 'ID');
  assert.equal(KH.guessIdColumn(['テキスト', 'グループ']), null);
});

test('語の並びの読み取り', () => {
  assert.deepEqual(KH.parseWords(' 研究 大学\n技術、就職,休学  '), ['研究', '大学', '技術', '就職', '休学']);
});

/* ---- 指示書2：分析に使う品詞 ---- */
const mkDocs = () => [
  { text: '研究を研究した。', words: [{ w: '研究', pos: 'サ変名詞', at: 0 }, { w: '研究', pos: 'サ変名詞', at: 3 }, { w: '大学', pos: '名詞', at: 6 }] },
  { text: '作る。大学。', words: [{ w: '作る', pos: '動詞', at: 0 }, { w: '大学', pos: '名詞', at: 3 }, { w: '大学発ベンチャー', pos: 'タグ', at: 5 }] },
  { text: '早い。', words: [{ w: '早い', pos: '形容詞', at: 0 }, { w: '研究', pos: '名詞', at: 2 }] },
];

test('品詞で絞ったときの頻度（1語ずつ、その場面の品詞で）', () => {
  const docs = mkDocs();
  const noun = KH.frequency(KH.filterByPos(docs, ['名詞']));
  assert.deepEqual(noun.map(f => [f.w, f.tf, f.df]), [['大学', 2, 2], ['研究', 1, 1]]); // 研究は「名詞」の場面の1回だけ
  const group = KH.frequency(KH.filterByPos(docs, KH.POS_PRESETS.noun));
  assert.deepEqual(group.map(f => [f.w, f.tf]).sort(), [['大学', 2], ['大学発ベンチャー', 1], ['研究', 3]].sort());
  assert.equal(KH.frequency(KH.filterByPos(docs, ['動詞', '形容詞'])).length, 2);
  // 元の文書の語の並びは変えない（語の分割はやり直さない）
  assert.equal(docs[0].words.length, 3);
});

test('品詞の表示：その語でいちばん多い品詞', () => {
  const f = KH.frequency(mkDocs());
  assert.equal(f.find(x => x.w === '研究').pos, 'サ変名詞'); // サ変名詞2回・名詞1回
  assert.equal(KH.mainPos(new Map([['名詞', 2], ['動詞', 2]])), '名詞'); // 同数なら先に出た方
  assert.equal(KH.posLabel('タグ'), '強制抽出語');
});

test('「すべて」では、絞らないときと同じ結果', () => {
  const docs = mkDocs();
  assert.equal(KH.filterByPos(docs, KH.POS_PRESETS.all), docs);
  const a = KH.frequency(docs), b = KH.frequency(KH.filterByPos(docs, new Set(KH.ALL_POS)));
  assert.deepEqual(b.map(f => [f.w, f.pos, f.tf, f.df]), a.map(f => [f.w, f.pos, f.tf, f.df]));
});

test('品詞のチェックは0個にならない', () => {
  let r = KH.togglePos(new Set(['名詞', '動詞']), '動詞', false);
  assert.equal(r.blocked, false); assert.deepEqual([...r.set], ['名詞']);
  r = KH.togglePos(r.set, '名詞', false);
  assert.equal(r.blocked, true); assert.deepEqual([...r.set], ['名詞']);
  r = KH.togglePos(r.set, '副詞', true);
  assert.deepEqual([...r.set].sort(), ['副詞', '名詞'].sort());
});

test('「使用した品詞：…」の書き方', () => {
  assert.match(KH.posDescription(KH.POS_PRESETS.all), /^使用した品詞：すべて（名詞・サ変名詞・形容動詞・固有名詞・ナイ形容・動詞・形容詞・副詞・強制抽出語）$/);
  assert.equal(KH.posDescription(KH.POS_PRESETS.noun), '使用した品詞：名詞のなかま（名詞・サ変名詞・形容動詞・固有名詞・ナイ形容・強制抽出語）');
  assert.equal(KH.posDescription(['名詞']), '使用した品詞：名詞だけ（名詞）');
  assert.equal(KH.posDescription(['動詞', '名詞']), '使用した品詞：名詞・動詞');
});

test('実際の語の分割で「名詞だけ」にすると動詞・強制抽出語が消える', () => {
  const text = '大学発ベンチャーを作りました。研究が大切です。';
  const docs = [{ text, words: words(text, ['大学発ベンチャー']) }];
  const all = KH.frequency(docs).map(f => f.w);
  assert.ok(all.includes('作る') && all.includes('大学発ベンチャー') && all.includes('大切'));
  const only = KH.frequency(KH.filterByPos(docs, KH.POS_PRESETS.nounOnly)).map(f => f.w);
  assert.ok(!only.includes('作る') && !only.includes('大学発ベンチャー') && !only.includes('研究') && !only.includes('大切'));
  const grp = KH.frequency(KH.filterByPos(docs, KH.POS_PRESETS.noun)).map(f => f.w);
  assert.ok(grp.includes('大学発ベンチャー') && grp.includes('研究') && grp.includes('大切') && !grp.includes('作る'));
});
