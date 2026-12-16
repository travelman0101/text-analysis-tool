/* テスト用の合成データ（架空の日本語の文）をExcelで作る。実データは使わない。
   使い方：node tests/make-synthetic.js  → tests/.tmp/synthetic_200.xlsx と synthetic_1000.xlsx */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

// 再現できる乱数
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

const COMMON = [
  'スタートアップの資金調達は思ったより大変だったと思います',
  '最初の顧客に会うまでに半年かかりました',
  '事業の方向を何度も変えながら、チームで話し合いを続けました',
  '社会実装を目指して、現場の声を聞くことを大切にしています',
  'ディープテックの分野でスケールアップを考えるには時間が必要です',
  '会社を大きくするより、良い製品を作ることを優先しました',
  '自分の強みは粘り強さだと思います',
  '採用では価値観が合うかどうかを重視しています',
  'ベンチャーキャピタルとの面談では数字の説明を求められました',
  '地方で事業を始めることにも良さがあります',
];
const STUDENT = [
  '在学中に起業サークルで仲間と出会い、一緒に事業を始めました',
  '休学して事業に集中する決断をしました',
  '先輩の紹介で投資家に会う機会がありました',
  '研究室の技術をもとに大学発ベンチャーを立ち上げました',
  '授業のプロジェクトがきっかけでアイデアが生まれました',
  '就職活動はせず、そのまま起業の道を選びました',
  'アントレプレナーシップの講義で学んだことが役立ちました',
];
const GRAD = [
  '前職の経験を活かして、同じ業界で起業しました',
  '会社員として働きながら自己資金で準備を進めました',
  '事業承継の相談を受けたことがきっかけでした',
  'サーチファンドの仕組みを知り、経営者を目指しました',
  '転職を重ねるなかで、社会人基礎力の大切さを感じました',
  '管理職としてチームを率いた経験が今に生きています',
  'イグジットを経験した先輩から助言をもらいました',
];
const TOP = ['海外の研究者とも共同で開発を進めています', 'シード期から大手企業と提携しました'];
const MID = ['地域の企業と協力して販路を広げました'];
const LOW = ['資格を取ってから独立しました', '現場の仕事を続けながら準備しました'];
const END = ['。', '。', '。', '！', '？'];

function makeRows(n, avgChars, seed) {
  const r = rng(seed);
  const pick = a => a[Math.floor(r() * a.length)];
  const rows = [];
  for (let i = 1; i <= n; i++) {
    const x = r();
    const tier = x < 0.6 ? '上位' : x < 0.7 ? '中位' : x < 0.78 ? '下位' : '';
    // 中位・下位の学生起業は0件にする（0件の組み合わせのテスト用）
    const timing = tier === '上位' ? (r() < 0.15 ? '学生起業' : '既卒起業') : tier === '' ? (r() < 0.1 ? '学生起業' : '既卒起業') : '既卒起業';
    const short = timing === '学生起業' ? '学生' : '既卒';
    const pool = [...COMMON, ...COMMON, ...(timing === '学生起業' ? STUDENT : GRAD), ...(tier === '上位' ? TOP : tier === '中位' ? MID : tier === '下位' ? LOW : [])];
    const target = Math.round(avgChars * (0.6 + 0.8 * r()));
    let text = '';
    while (text.length < target) text += pick(pool) + pick(END);
    // 本文が空の行（除外されることを確かめる）
    if (i % 97 === 0) text = '';
    rows.push({
      発言本文: text,
      サンプルID: `S${String(i).padStart(4, '0')}`,
      起業区分: timing,
      大学階層: tier,
      '階層×起業区分': `${tier}_${short}`,
      大学群詳細: tier ? `${tier}グループ${1 + Math.floor(r() * 3)}` : '',
      起業形態区分: pick(['単独', '共同', '承継']),
      '現在の所属・起業拠点': pick(['東京', '大阪', '福岡', '札幌']),
      起業家名: `架空 起業家${i}`,
      出身大学: `${String.fromCharCode(65 + Math.floor(r() * 20))}大学`,
      '事業領域・業種': pick(['IT', '医療', '教育', '製造', '小売']),
      '前職（多い場合は初職）': timing === '既卒起業' ? pick(['商社', 'メーカー', 'コンサル', '銀行']) : '',
      初職区分: timing === '既卒起業' ? pick(['大企業', '中小企業', 'ベンチャー']) : '',
      文字数: text.length,
      備考: '',
      URL: `https://example.com/article/${i}`,
    });
  }
  return rows;
}

function writeXlsx(file, rows) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'データ');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['このシートは読まれない']]), 'メモ');
  XLSX.writeFile(wb, file);
}

function makeAll(dir = path.join(__dirname, '.tmp')) {
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  for (const [n, avg, seed] of [[200, 2000, 1], [1000, 5000, 2]]) {
    const rows = makeRows(n, avg, seed);
    const file = path.join(dir, `synthetic_${n}.xlsx`);
    if (!fs.existsSync(file)) writeXlsx(file, rows);
    out[n] = { file, rows: rows.filter(x => x.発言本文).length, chars: rows.reduce((a, x) => a + x.発言本文.length, 0) };
  }
  // 見出しが違うCSV（Shift_JISではなくUTF-8 BOM付き）。列名が違っても動くことの確認用
  const csvFile = path.join(dir, 'other_headers.csv');
  if (!fs.existsSync(csvFile)) {
    const rows = makeRows(40, 400, 3).map(x => ({ テキスト: x.発言本文, グループ: x.起業区分, 地域: x['現在の所属・起業拠点'] }));
    fs.writeFileSync(csvFile, '﻿' + XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(rows)));
  }
  out.csv = { file: csvFile, rows: 40 - 0 };
  return out;
}

module.exports = { makeRows, makeAll };
if (require.main === module) console.log(makeAll());
