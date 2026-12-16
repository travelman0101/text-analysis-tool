/* 画面の動き。計算は analysis.js（KH）、語の区切りは worker.js が行う */
(() => {
'use strict';
const VERSION = document.documentElement.dataset.version;
const UPDATED = document.documentElement.dataset.updated;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { headers: [], allRows: [], rows: [], textCol: '', idCol: null, docs: null, freq: null, kwRows: [], charRes: null, ca: null, netFig: null, caFig: null };
const isBlank = KH.isBlank;
const ord = KH.compareValues;
const val = (d, col) => String(d.row[col] ?? '').trim();
$('ver').textContent = `テキスト分析ツール v${VERSION}（更新日 ${UPDATED}）`;

/* ---------- タブ ---------- */
const TABS = [['freq', '頻出語'], ['comp', 'グループ比較'], ['kwic', 'KWIC'], ['char', '特徴語'], ['net', '共起ネットワーク'], ['ca', '対応分析'], ['method', '計算方法']];
$('tabs').innerHTML = TABS.map(([k, n], i) => `<button role="tab" id="b-${k}" aria-controls="t-${k}" aria-selected="${i === 0}">${n}</button>`).join('');
function show(k) {
  TABS.forEach(([t]) => { $('t-' + t).hidden = t !== k; $('b-' + t).setAttribute('aria-selected', t === k); });
  if (!S.freq) return;
  if (k === 'net' && !S.netFig) drawNet();
  if (k === 'ca' && !$('afig').innerHTML && !$('ainfo').textContent) drawCA();
  if (k === 'char' && !$('cout').innerHTML) runChar();
  if (k === 'comp' && !$('pcount').innerHTML) runComp();
}
TABS.forEach(([k]) => $('b-' + k).addEventListener('click', () => show(k)));
function toKwic(word, col, value) {
  $('kw').value = word;
  $('kvar').value = col || '';
  fillKval();
  if (col && value != null) $('kval').value = value;
  show('kwic'); runKwic();
  $('t-kwic').scrollIntoView({ block: 'start' });
}

/* ---------- 読み込み ---------- */
const drop = $('drop');
['dragover', 'dragenter'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(e => drop.addEventListener(e, () => drop.classList.remove('over')));
drop.addEventListener('drop', ev => { ev.preventDefault(); if (ev.dataTransfer.files[0]) readFile(ev.dataTransfer.files[0]); });
$('file').addEventListener('change', e => { if (e.target.files[0]) readFile(e.target.files[0]); });

function status(t) { $('status').textContent = t; }
function prog(p) { $('prog').style.width = Math.round(p * 100) + '%'; }

async function readWorkbook(f) {
  const buf = await f.arrayBuffer();
  if (/\.csv$/i.test(f.name)) {
    // CSVは文字コードを判定する（UTF-8でなければ、日本語版Excelの既定のShift_JISとして読む）
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) { text = new TextDecoder('shift_jis').decode(buf); }
    return XLSX.read(text.replace(/^﻿/, ''), { type: 'string', raw: true });
  }
  return XLSX.read(buf, { type: 'array' });
}

async function readFile(f) {
  status('読み込み中…'); prog(0);
  try {
    const wb = await readWorkbook(f);
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false, blankrows: true });
    // 見出し：空なら「列n」、同じ名前が重なったら（2）を付けて区別する
    const seen = new Map();
    const headers = (aoa[0] || []).map((h, i) => {
      let name = String(h).trim() || `列${i + 1}`;
      if (seen.has(name)) { const n = seen.get(name) + 1; seen.set(name, n); name = `${name}（${n}）`; } else seen.set(name, 1);
      return name;
    });
    if (!headers.length) throw new Error('1行目（見出し）が空です');
    // line：Excelでの行番号（見出しが1行目なので、データの1件目は2行目）
    const rows = aoa.slice(1).map((r, i) => ({ line: i + 2, r: Object.fromEntries(headers.map((h, j) => [h, r[j] ?? ''])) }));
    S.headers = headers;
    S.allRows = rows;
    const guess = KH.guessTextColumn(headers);
    $('textCol').innerHTML = headers.map(h => `<option${h === guess ? ' selected' : ''}>${esc(h)}</option>`).join('');
    $('textCol').disabled = false;
    S.fileName = f.name; S.sheetName = wb.SheetNames[0];
    setRows(guess);
  } catch (e) {
    status('読み込めませんでした：' + (e && e.message || e) + '（.xlsx／.xls／.csv のファイルか確かめてください）');
    $('run').disabled = true;
  }
}
function setRows(col) {
  S.rows = S.allRows.filter(x => String(x.r[col] ?? '').trim());
  $('run').disabled = !S.rows.length;
  const chars = S.rows.reduce((a, x) => a + String(x.r[col]).length, 0);
  status(S.rows.length
    ? `「${S.fileName}」のシート「${S.sheetName}」を読み込みました：本文の列「${col}」、本文のある行 ${S.rows.length.toLocaleString()}件（${chars.toLocaleString()}文字）。③を押してください。`
    : `本文の列「${col}」に文章がありません。本文の列を選び直してください。`);
}
$('textCol').addEventListener('change', () => setRows($('textCol').value));

/* ---------- 語の区切り（Web Worker） ---------- */
let worker = null;
$('run').addEventListener('click', () => {
  if (!S.rows.length) return;
  S.textCol = $('textCol').value;
  S.idCol = KH.guessIdColumn(S.headers.filter(h => h !== S.textCol));
  const forced = KH.parseWords($('forced').value);
  const stop = KH.parseWords($('stop').value);
  $('run').disabled = true;
  status('辞書を準備しています…'); prog(0.02);
  if (!worker) {
    worker = new Worker('js/worker.js?v=' + VERSION);
    worker.onerror = e => { status('エラー：語の区切りの処理を始められませんでした（' + (e.message || 'worker') + '）。ページを再読み込みしてください。'); $('run').disabled = false; worker = null; };
  }
  const t0 = performance.now();
  const rows = S.rows;
  worker.onmessage = ev => {
    const m = ev.data;
    if (m.type === 'dict') { status(`辞書を読み込み中… ${(m.loaded / 1e6).toFixed(1)} / ${(m.total / 1e6).toFixed(1)} MB`); prog(0.3 * Math.min(1, m.loaded / m.total)); }
    else if (m.type === 'ready') status('語に分けています…');
    else if (m.type === 'progress') { status(`語に分けています… ${m.done.toLocaleString()} / ${m.total.toLocaleString()}件`); prog(0.3 + 0.7 * m.done / m.total); }
    else if (m.type === 'error') { status('エラー：' + m.message + '（インターネット接続を確かめ、ページを再読み込みしてください）'); $('run').disabled = false; }
    else if (m.type === 'done') {
      // allDocs：分割したすべての語（KWICで使う）。docs：選んだ品詞の語だけ（ほかの分析で使う）
      S.allDocs = rows.map((x, i) => ({ id: S.idCol ? (String(x.r[S.idCol] ?? '').trim() || String(x.line)) : String(x.line), text: String(x.r[S.textCol]), row: x.r, words: m.words[i] }));
      prog(1);
      status(`分析の準備ができました（${((performance.now() - t0) / 1000).toFixed(1)}秒）。下のタブで結果を見られます。`);
      $('run').disabled = false;
      afterRun();
    }
  };
  worker.postMessage({ texts: rows.map(x => String(x.r[S.textCol])), forced, stop });
});

/* ---------- 分析に使う品詞 ---------- */
S.pos = new Set(KH.ALL_POS);
$('posBox').innerHTML = KH.POS_LIST.map(x => `<label class="pos"><input type="checkbox" value="${esc(x.pos)}" checked><span><b>${esc(x.label)}</b><small>${esc(x.note)}</small></span></label>`).join('');
const posInputs = [...$('posBox').querySelectorAll('input')];
const posNote = () => KH.posDescription(S.pos);
function syncPosBoxes() { posInputs.forEach(i => i.checked = S.pos.has(i.value)); }
function posMsg(t) { $('posMsg').textContent = t; clearTimeout(posMsg._t); if (t) posMsg._t = setTimeout(() => $('posMsg').textContent = '', 4000); }
$('posBox').addEventListener('change', e => {
  const i = e.target; if (!i.matches('input')) return;
  const r = KH.togglePos(S.pos, i.value, i.checked);
  if (r.blocked) { i.checked = true; posMsg('少なくとも1つの品詞を選んでください。'); return; }
  S.pos = r.set; posMsg(''); applyPos();
});
document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
  S.pos = new Set(KH.POS_PRESETS[b.dataset.preset]); syncPosBoxes(); posMsg(''); applyPos();
}));
// 語の分割はやり直さず、分割済みの語を品詞で絞って数え直し、表示中のタブを描き直す
function applyPos() {
  document.querySelectorAll('[data-posnote]').forEach(el => el.textContent = posNote() + (el.dataset.posnote === 'kwic' ? '（KWICは品詞の選び方に関係なく、本文全体から探します）' : ''));
  if (!S.allDocs) return;
  refreshResults();
}

applyPos(); // 説明文の「使用した品詞」を最初に表示

function afterRun() {
  setupSelects();
  refreshResults();
}

function refreshResults() {
  S.docs = KH.filterByPos(S.allDocs, S.pos);
  S.freq = KH.frequency(S.docs);
  const tokens = S.freq.reduce((a, f) => a + f.tf, 0);
  const chars = S.docs.reduce((a, d) => a + d.text.length, 0);
  $('facts').innerHTML = [[S.docs.length, '文書（行）'], [KH.frequency.sentences, '文'], [chars, '文字'], [tokens, '総抽出語数'], [S.freq.length, '異なり語数']]
    .map(([n, l]) => `<div><b>${n.toLocaleString()}</b><span>${l}</span></div>`).join('') + `<p class="factnote">${esc(posNote())}</p>`;
  const fposNow = $('fpos').value;
  const pos = KH.ALL_POS.filter(p => S.freq.some(f => f.pos === p));
  $('fpos').innerHTML = '<option value="">すべて</option>' + pos.map(p => `<option value="${esc(p)}"${p === fposNow ? ' selected' : ''}>${esc(KH.posLabel(p))}</option>`).join('');
  $('kwlist').innerHTML = S.freq.slice(0, 2000).map(f => `<option value="${esc(f.w)}">`).join('');
  // 最小出現回数の初期値：上位およそ75語が対象になる値（品詞の選び方で語が変わるので、そのたびに計算し直す）
  $('nmin').value = S.freq[Math.min(74, S.freq.length - 1)]?.tf || 1;
  ['nfig', 'afig', 'cout', 'pcount', 'pword', 'pgrp', 'ainfo', 'ninfo', 'cinfo', 'pinfo', 'pwarn', 'cwarn'].forEach(id => $(id).innerHTML = '');
  S.netFig = S.caFig = S.ca = S.charRes = S.comp = S.compCount = S.compWords = S.compChar = null;
  renderFreq();
  const cur = TABS.find(([k]) => !$('t-' + k).hidden)[0];
  show(cur);
}

function setupSelects() {
  $('kidh').textContent = S.idCol ? S.idCol : 'Excelの行';
  ['kbody', 'kinfo'].forEach(id => $(id).innerHTML = ''); S.kwRows = [];
  const vars = KH.variableColumns(S.headers, S.textCol);
  const opt = def => vars.map(h => `<option${h === def ? ' selected' : ''}>${esc(h)}</option>`).join('');
  const dflt = p => KH.defaultColumn(S.headers, S.textCol, p);
  $('cvar').innerHTML = opt(dflt('起業区分'));
  $('avar').innerHTML = opt(dflt('階層×起業区分'));
  $('kvar').innerHTML = '<option value="">絞り込まない</option>' + opt('');
  fillKval();
  const p1 = dflt('大学階層');
  $('pv1').innerHTML = opt(p1);
  $('pv2').innerHTML = '<option value="">なし</option>' + opt(vars.includes('起業区分') && p1 !== '起業区分' ? '起業区分' : '');
  $('nvar').innerHTML = opt(dflt('階層×起業区分'));
}

/* ---------- 頻出語 ---------- */
function freqList() {
  const q = $('fq').value.trim(), p = $('fpos').value;
  return S.freq.map((f, i) => ({ ...f, rank: i + 1 })).filter(f => (!q || f.w.includes(q)) && (!p || f.pos === p));
}
function renderFreq() {
  if (!S.freq) return;
  $('fempty').hidden = true;
  const n = +$('fn').value, list = freqList();
  const rows = n ? list.slice(0, n) : list;
  $('fbody').innerHTML = rows.map(f => `<tr><td class="n">${f.rank}</td><td><button class="w" data-w="${esc(f.w)}">${esc(f.w)}</button></td><td>${esc(KH.posLabel(f.pos))}</td><td class="n">${f.tf.toLocaleString()}</td><td class="n">${f.df.toLocaleString()}</td></tr>`).join('');
  if (!list.length) { $('fempty').hidden = false; $('fempty').textContent = '条件に合う語がありません。'; }
}
['fq', 'fpos', 'fn'].forEach(id => $(id).addEventListener('input', renderFreq));
$('fbody').addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (b) toKwic(b.dataset.w); });
const freqRows = () => [['順位', '抽出語', '品詞', '出現回数', '文書数'], ...freqList().map(f => [f.rank, f.w, KH.posLabel(f.pos), f.tf, f.df])];
$('fcsv').addEventListener('click', e => need(e) && saveCsv('頻出語.csv', freqRows()));
$('fcp').addEventListener('click', e => need(e) && copyRows(e.currentTarget, freqRows()));

/* ---------- グループ比較 ---------- */
const vals = (c, bl) => [...new Set(S.docs.map(d => val(d, c)))].filter(v => !(bl && isBlank(v))).map(v => v || '（空欄）').sort(ord);
$('pmode').addEventListener('change', () => { const l = $('pmode').value === 'list'; $('pwl').hidden = !l; $('pnl').hidden = l; $('pml').hidden = l; });
function runComp() {
  if (!S.freq) return;
  const c1 = $('pv1').value, c2 = $('pv2').value === c1 ? '' : $('pv2').value, bl = $('pblank').checked;
  const v1 = vals(c1, bl), v2 = c2 ? vals(c2, bl) : [];
  const lab = d => {
    const a = val(d, c1); if (bl && isBlank(a)) return null;
    if (!c2) return a || '（空欄）';
    const b = val(d, c2); if (bl && isBlank(b)) return null;
    return (a || '（空欄）') + '×' + (b || '（空欄）');
  };
  // 件数表（0件の組み合わせも0と表示する）
  const cnt = new Map(); let excluded = 0;
  S.docs.forEach(d => { const l = lab(d); if (l === null) excluded++; else cnt.set(l, (cnt.get(l) || 0) + 1); });
  const cols = c2 ? v2 : ['件数'];
  const key = (a, b) => c2 ? a + '×' + b : a;
  const total = [...cnt.values()].reduce((t, x) => t + x, 0);
  S.compCount = [[c1 + (c2 ? ' ＼ ' + c2 : ''), ...cols, ...(c2 ? ['合計'] : [])],
    ...v1.map(a => [a, ...cols.map(b => cnt.get(key(a, b)) || 0), ...(c2 ? [cols.reduce((t, b) => t + (cnt.get(key(a, b)) || 0), 0)] : [])]),
    ['合計', ...cols.map(b => v1.reduce((t, a) => t + (cnt.get(key(a, b)) || 0), 0)), ...(c2 ? [total] : [])]];
  $('pcount').innerHTML = '<thead><tr>' + S.compCount[0].map(h => `<th>${esc(h)}</th>`).join('') + '</tr></thead><tbody>' +
    S.compCount.slice(1).map(r => '<tr>' + r.map((v, i) => `<td>${i ? (v === 0 ? '<span class="note">0</span>' : v) : esc(v)}</td>`).join('') + '</tr>').join('') + '</tbody>';
  const cats = v1.flatMap(a => c2 ? v2.map(b => key(a, b)) : [a]).filter(k => cnt.get(k));
  const empty = c2 ? v1.flatMap(a => v2.map(b => key(a, b))).filter(k => !cnt.get(k)) : [];
  const small = cats.filter(k => cnt.get(k) < 10);
  $('pinfo').textContent = `比較するグループ：${cats.length}個（対象 ${total}件` + (excluded ? `。空欄・不完全な値の${excluded}件は除外` : '') + '）。';
  $('pwarn').innerHTML = [
    empty.length ? `該当する文書がない組み合わせ（0件）：<b>${empty.map(esc).join('、')}</b>。これらは比較の表から除いています。` : '',
    small.length ? `10件未満のグループ：<b>${small.map(k => `${esc(k)}（${cnt.get(k)}件）`).join('、')}</b>。少数の文書で割合が大きく変わるため、結果は参考程度に見てください。` : ''
  ].filter(Boolean).join('<br>');
  if (cats.length < 2) {
    $('pword').innerHTML = ''; $('pgrp').innerHTML = ''; S.comp = S.compWords = S.compChar = null;
    $('pwarn').innerHTML += ($('pwarn').innerHTML ? '<br>' : '') + '比べるグループが2つ未満のため、出現率の比較はできません。列を選び直してください。';
    return;
  }
  // 出現率の比較
  const words = $('pmode').value === 'list' ? KH.parseWords($('pwords').value) : null;
  const known = new Set(S.freq.map(f => f.w));
  const extra = [...new Set(words || [])].filter(w => !known.has(w)).map(w => KH.stringEntry(S.docs, w));
  const res = KH.compare(S.docs, extra.length ? [...S.freq, ...extra] : S.freq, lab, cats, words, +$('pmin').value || 1, +$('pn').value || 30);
  S.comp = res;
  const star = p => p < .01 ? '**' : p < .05 ? '*' : '';
  const pfmt = p => p < .001 ? '<.001' : p.toFixed(3);
  $('pword').innerHTML = '<thead><tr><th>語</th>' + cats.map((c, i) => `<th class="n">${esc(c)}<br><span class="note">${res.size[i]}件</span></th>`).join('') + '<th class="n">全体</th><th class="n">カイ二乗値</th><th class="n">p値</th></tr></thead><tbody>' +
    res.rows.map(r => {
      const mx = Math.max(...r.pct) || 1;
      return `<tr><td>${r.found ? `<button class="w" data-w="${esc(r.w)}">${esc(r.w)}</button>${r.str ? ' <span class="note">（文字列）</span>' : ''}` : esc(r.w) + ' <span class="note">（本文にない）</span>'}</td>` +
        r.pct.map(p => `<td class="h" style="background:rgba(255,92,138,${(0.06 + 0.55 * p / mx).toFixed(2)})">${(p * 100).toFixed(1)}%</td>`).join('') +
        `<td class="h">${(r.all * 100).toFixed(1)}%</td><td class="h">${r.chi.toFixed(2)}</td><td class="h">${esc(pfmt(r.p))} <span class="sig">${star(r.p)}</span>${r.smallE ? ' †' : ''}</td></tr>`;
    }).join('') + '</tbody>';
  S.compWords = [['語', '種類', ...cats.map((c, i) => `${c}（${res.size[i]}件）`), '全体', 'カイ二乗値', 'p値', '有意', '期待度数5未満あり'],
    ...res.rows.map(r => [r.w, r.found ? (r.str ? '文字列' : '語') : '本文にない', ...r.pct.map(p => (p * 100).toFixed(1) + '%'), (r.all * 100).toFixed(1) + '%', r.chi.toFixed(3), r.p.toFixed(4), star(r.p), r.smallE ? '†' : ''])];
  // グループごとの特徴語
  const ch = KH.characteristic(S.docs, S.freq, d => { const l = lab(d); return l !== null && cats.includes(l) ? l : null; }, 5, 10);
  ch.groups.sort((a, b) => cats.indexOf(a.group) - cats.indexOf(b.group));
  S.compChar = ch;
  $('pgrp').innerHTML = cards(ch);
}
$('prun').addEventListener('click', runComp);
['pword', 'pgrp'].forEach(id => $(id).addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (b) toKwic(b.dataset.w); }));
$('pccp').addEventListener('click', e => needR(e, S.compCount) && copyRows(e.currentTarget, S.compCount));
$('pccsv').addEventListener('click', e => needR(e, S.compCount) && saveCsv('グループ比較_件数.csv', S.compCount));
$('pwcp').addEventListener('click', e => needR(e, S.compWords) && copyRows(e.currentTarget, S.compWords));
$('pwcsv').addEventListener('click', e => needR(e, S.compWords) && saveCsv('グループ比較_出現率.csv', S.compWords));
$('pgcp').addEventListener('click', e => needR(e, S.compChar) && copyRows(e.currentTarget, charRows(S.compChar)));
$('pgcsv').addEventListener('click', e => needR(e, S.compChar) && saveCsv('グループ比較_特徴語.csv', charRows(S.compChar)));

/* ---------- KWIC ---------- */
function fillKval() {
  const c = $('kvar').value;
  const vs = c && S.allDocs ? [...new Set(S.allDocs.map(d => val(d, c)))].sort(ord) : [];
  $('kval').innerHTML = '<option value="">すべて</option>' + vs.map(v => `<option value="${esc(v)}">${esc(v || '（空欄）')}</option>`).join('');
}
$('kvar').addEventListener('change', fillKval);
function runKwic() {
  if (!S.allDocs) return;
  const w = $('kw').value.trim();
  if (!w) { $('kinfo').textContent = '語を入れてください。'; return; }
  const c = $('kvar').value, v = $('kval').value, filtered = c && $('kval').selectedIndex > 0;
  const span = Math.max(5, Math.min(200, +$('kspan').value || 30));
  S.kwRows = KH.kwic(S.allDocs, w, span, filtered ? (d => val(d, c) === v) : null);
  const lim = 1000;
  const where = filtered ? `（${c}＝${v || '（空欄）'}）` : '';
  $('kinfo').textContent = S.kwRows.length
    ? `「${w}」${where}：${S.kwRows.length.toLocaleString()}件` + (S.kwRows[0].str ? '（1語として取り出されていないため、本文の文字列として検索しました）' : '') + (S.kwRows.length > lim ? `。画面には最初の${lim}件を表示（CSVには全件）。` : '')
    : `「${w}」${where}は本文に見つかりませんでした。`;
  $('kbody').innerHTML = S.kwRows.slice(0, lim).map(r => `<tr><td class="id">${esc(r.id)}</td><td class="l"><span>${esc(r.left)}</span></td><td class="h">${esc(r.hit)}</td><td class="r">${esc(r.right)}</td></tr>`).join('');
}
$('krun').addEventListener('click', runKwic);
$('kw').addEventListener('keydown', e => { if (e.key === 'Enter') runKwic(); });
const kwRows = () => [[S.idCol || 'Excelの行', '前の文脈', '語', '後の文脈'], ...S.kwRows.map(r => [r.id, r.left, r.hit, r.right])];
$('kcsv').addEventListener('click', e => needR(e, S.kwRows.length) && saveCsv('KWIC.csv', kwRows(), KWIC_NOTE));
$('kcp').addEventListener('click', e => needR(e, S.kwRows.length) && copyRows(e.currentTarget, kwRows(), KWIC_NOTE));

/* ---------- 特徴語 ---------- */
function runChar() {
  if (!S.freq) return;
  const c = $('cvar').value, bl = $('cblank').checked;
  const res = KH.characteristic(S.docs, S.freq, d => { const v = val(d, c); return bl && isBlank(v) ? null : (v || '（空欄）'); }, +$('cmin').value || 1, +$('cn').value || 10);
  S.charRes = { col: c, ...res };
  $('cinfo').textContent = `「${c}」で比較：対象 ${res.n}件、${res.groups.length}グループ。数値はJaccard係数。語を押すと、そのグループに絞った文脈を表示します。`;
  const small = res.groups.filter(g => g.size < 10);
  $('cwarn').innerHTML = small.length ? `10件未満のグループ：<b>${small.map(g => `${esc(g.group)}（${g.size}件）`).join('、')}</b>。少数の文書に左右されやすいため、参考程度に見てください。` : '';
  $('cout').innerHTML = cards(res);
}
function cards(res) {
  return res.groups.map(g => {
    const mx = g.rows[0]?.jaccard || 1;
    return `<div class="grp"><h3>${esc(g.group)}<small>${g.size}件</small></h3><table><thead><tr><th>語</th><th class="n">係数</th><th class="n">グループ内</th><th class="n">全体</th></tr></thead><tbody>` +
      (g.rows.length ? g.rows.map(r => `<tr><td><button class="w" data-w="${esc(r.w)}" data-g="${esc(g.group)}">${esc(r.w)}</button><span class="bar2" style="width:${(r.jaccard / mx * 100).toFixed(0)}%"></span></td><td class="n">${r.jaccard.toFixed(3)}</td><td class="n">${(r.inGroup * 100).toFixed(1)}%</td><td class="n">${(r.overall * 100).toFixed(1)}%</td></tr>`).join('')
        : '<tr><td colspan="4" class="note">条件に合う語がありません</td></tr>') +
      '</tbody></table></div>';
  }).join('');
}
const charRows = r => [['グループ', '件数', '語', 'Jaccard係数', 'グループ内の文書率', '全体の文書率'], ...r.groups.flatMap(g => g.rows.map(x => [g.group, g.size, x.w, x.jaccard.toFixed(4), x.inGroup.toFixed(4), x.overall.toFixed(4)]))];
$('crun').addEventListener('click', runChar);
$('cout').addEventListener('click', e => {
  const b = e.target.closest('[data-w]'); if (!b) return;
  const g = b.dataset.g;
  toKwic(b.dataset.w, S.charRes.col, g === '（空欄）' ? '' : g);
});
$('ccsv').addEventListener('click', e => needR(e, S.charRes) && saveCsv('特徴語.csv', charRows(S.charRes)));
$('ccp').addEventListener('click', e => needR(e, S.charRes) && copyRows(e.currentTarget, charRows(S.charRes)));

/* ---------- 図の共通部品 ---------- */
const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic UI","Yu Gothic",Meiryo,"Noto Sans JP",sans-serif';
const mctx = document.createElement('canvas').getContext('2d');
const tw = (t, px, b) => { mctx.font = `${b ? '700 ' : ''}${px}px ${FONT}`; return mctx.measureText(t).width; };
const COLORS = ['#2f7dd1', '#e4572e', '#17a398', '#9b5de5', '#e0a106', '#d6336c', '#4c956c', '#0096c7', '#bc6c25', '#7b2cbf', '#6c757d', '#2a9d8f'];
const LIGHT = { bg: '#ffffff', ink: '#0d1b2a', sub: '#4a5a6c', line: '#c9d3de', grp: '#d61f5a', dot: '#2f7dd1' };
const DARK = { bg: '#0b1622', ink: '#e6edf5', sub: '#9fb0c3', line: '#2b4058', grp: '#ff7aa2', dot: '#6fb1f0' };
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
const colorsNow = () => darkMQ.matches ? DARK : LIGHT;
// 画面の色の設定が変わったら、配置はそのままで色だけ描き直す
darkMQ.addEventListener?.('change', () => {
  if (S.netFig) $('nfig').innerHTML = S.netFig(colorsNow()).svg;
  if (S.caFig) $('afig').innerHTML = S.caFig(colorsNow()).svg;
});

/* ---------- 共起ネットワーク ---------- */
$('nmode').addEventListener('change', () => { const g = $('nmode').value === 'group'; ['nvl', 'npl'].forEach(id => $(id).hidden = !g); ['nul', 'nml', 'nel'].forEach(id => $(id).hidden = g); drawNet(); });
function drawNet() {
  if (!S.freq) return;
  const grp = $('nmode').value === 'group';
  let co, info;
  if (grp) {
    const c = $('nvar').value, per = +$('nper').value || 15;
    co = KH.groupNetwork(S.docs, S.freq, d => { const v = val(d, c); return isBlank(v) ? null : v; }, 5, per);
    info = `「${c}」の各グループ（■、空欄などは除く）と、そのグループの特徴語（Jaccard係数の上位${per}語）を結んでいます。灰色の語は複数のグループにつながる共通の語、色付きの語は1つのグループだけにつながる語です。線が太いほど係数が大きい。`;
  } else {
    const unit = $('nunit').value, minTf = +$('nmin').value || 1;
    co = KH.cooccurrence(S.freq, minTf, +$('nedges').value || 60, unit, 150);
    info = `集計単位：${unit === 'doc' ? 'サンプル' : '文'}／出現回数${minTf}回以上の語のうち、結びつきの強い上位${co.links.length}組（語${co.nodes.length}個、まとまり${new Set(co.nodes.map(n => n.group)).size}個）。点線は別のまとまりどうしを結ぶ線です。`;
  }
  if (!co.nodes.length) { $('nfig').innerHTML = ''; S.netFig = null; $('ninfo').textContent = '条件に合う語がありません。「最小出現回数」を小さくしてください。'; return; }
  const W = 1000, H = 720;
  const nodes = co.nodes.map(n => ({ ...n })), links = co.links.map(l => ({ ...l }));
  if (grp) {
    const deg = new Map(); links.forEach(l => deg.set(l.target, (deg.get(l.target) || 0) + 1));
    const gi = new Map(); nodes.forEach((n, i) => { if (n.kind === 'g') gi.set(i, gi.size); });
    links.forEach(l => { if (deg.get(l.target) === 1) nodes[l.target].group = gi.get(l.source); });
    const md = Math.max(1, ...nodes.filter(x => x.kind === 'w').map(x => x.df));
    nodes.forEach((n, i) => { if (n.kind === 'g') { n.group = gi.get(i); n.r = 14; } else { n.shared = deg.get(i) > 1; n.r = 6 + 14 * Math.sqrt(n.df / md); } });
  } else {
    const maxTf = Math.max(...nodes.map(n => n.tf));
    nodes.forEach(n => n.r = 7 + 23 * Math.sqrt(n.tf / maxTf));
  }
  const sim = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).distance(l => grp ? 90 : 70 - 30 * l.v).strength(l => grp ? 0.4 : 0.3 + l.v))
    .force('charge', d3.forceManyBody().strength(n => n.kind === 'g' ? -900 : -260))
    .force('collide', d3.forceCollide(n => n.r + 14))
    .force('x', d3.forceX(W / 2).strength(0.06)).force('y', d3.forceY(H / 2).strength(0.08))
    .stop();
  for (let i = 0; i < 400; i++) sim.tick();
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  nodes.forEach(n => { const lw = tw(n.kind === 'g' ? `${n.w}（${n.n}）` : n.w, n.kind === 'g' ? 16 : 14, true) / 2 + 4; x0 = Math.min(x0, n.x - Math.max(n.r, lw)); x1 = Math.max(x1, n.x + Math.max(n.r, lw)); y0 = Math.min(y0, n.y - n.r - 24); y1 = Math.max(y1, n.y + n.r + 22); });
  const pad = 20, vw = x1 - x0 + 2 * pad, vh = y1 - y0 + 2 * pad;
  const maxV = Math.max(...links.map(l => l.v));
  S.netFig = C => {
    const fill = n => n.kind === 'w' && grp && n.shared ? '#9aa7b4' : COLORS[n.group % COLORS.length];
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${(x0 - pad).toFixed(1)} ${(y0 - pad).toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}" font-family='${FONT}'><rect x="${(x0 - pad).toFixed(1)}" y="${(y0 - pad).toFixed(1)}" width="${vw.toFixed(1)}" height="${vh.toFixed(1)}" fill="${C.bg}"/>`;
    s += links.map(l => `<line x1="${l.source.x.toFixed(1)}" y1="${l.source.y.toFixed(1)}" x2="${l.target.x.toFixed(1)}" y2="${l.target.y.toFixed(1)}" stroke="${C.sub}" stroke-opacity="0.5" stroke-width="${(1 + 5 * l.v / maxV).toFixed(2)}"${!grp && l.source.group !== l.target.group ? ' stroke-dasharray="5 4"' : ''}/>`).join('');
    s += nodes.filter(n => n.kind !== 'g').map(n => `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${n.r.toFixed(1)}" fill="${fill(n)}" fill-opacity="0.85" stroke="${C.bg}" stroke-width="1.5"><title>${esc(n.w)}：${n.tf}回／${n.df}文書</title></circle>`).join('');
    s += nodes.filter(n => n.kind !== 'g').map(n => `<text x="${n.x.toFixed(1)}" y="${(n.y + 5).toFixed(1)}" text-anchor="middle" font-size="14" font-weight="700" fill="${C.ink}" stroke="${C.bg}" stroke-width="3" paint-order="stroke">${esc(n.w)}</text>`).join('');
    s += nodes.filter(n => n.kind === 'g').map(n => `<rect x="${(n.x - 14).toFixed(1)}" y="${(n.y - 14).toFixed(1)}" width="28" height="28" fill="${COLORS[n.group % COLORS.length]}" stroke="${C.ink}" stroke-width="2"/><text x="${n.x.toFixed(1)}" y="${(n.y - 20).toFixed(1)}" text-anchor="middle" font-size="16" font-weight="700" fill="${C.ink}" stroke="${C.bg}" stroke-width="4" paint-order="stroke">${esc(n.w)}（${n.n}）</text>`).join('');
    return { svg: s + '</svg>', w: vw, h: vh };
  };
  $('nfig').innerHTML = S.netFig(colorsNow()).svg;
  $('ninfo').textContent = info + ' 円にカーソルを合わせると出現回数を表示します。';
}
$('nrun').addEventListener('click', drawNet);
$('nvar').addEventListener('change', drawNet);
$('npng').addEventListener('click', e => needR(e, S.netFig) && savePng(S.netFig, '共起ネットワーク.png'));
$('nsvg').addEventListener('click', e => needR(e, S.netFig) && saveSvg(S.netFig, '共起ネットワーク.svg'));
$('ncp').addEventListener('click', e => needR(e, S.netFig) && copyFig(e.currentTarget, S.netFig));

/* ---------- 対応分析 ---------- */
function drawCA() {
  if (!S.freq) return;
  const c = $('avar').value, bl = $('ablank').checked;
  const g = d => { const v = val(d, c); return bl && isBlank(v) ? null : (v || '（空欄）'); };
  const cats = [...new Set(S.docs.map(g).filter(v => v !== null))].sort(ord);
  if (cats.length < 3) {
    $('afig').innerHTML = ''; S.ca = S.caFig = null;
    $('ainfo').textContent = `「${c}」の値が${cats.length}種類しかありません。対応分析には3種類以上が必要です。2つのグループの比較には「特徴語」タブや「グループ比較」タブを使ってください。`;
    return;
  }
  const ca = KH.correspondence(S.docs, S.freq, g, cats, +$('amin').value || 1, +$('an').value || 60);
  S.ca = { col: c, ...ca };
  const W = 1000, H = 720, m = 60;
  const pts = [...ca.rows.map(r => ({ ...r, k: 'w' })), ...ca.cols.map(r => ({ ...r, k: 'g' }))];
  const xs = pts.map(p => p.x[0]), ys = pts.map(p => p.x[1]);
  let xa = Math.min(...xs), xb = Math.max(...xs), ya = Math.min(...ys), yb = Math.max(...ys);
  const ex = (xb - xa) * 0.08 || 1, ey = (yb - ya) * 0.08 || 1; xa -= ex; xb += ex; ya -= ey; yb += ey;
  const sx = v => m + (v - xa) / (xb - xa) * (W - 2 * m), sy = v => H - m - (v - ya) / (yb - ya) * (H - 2 * m);
  // ラベルの置き場所：点の右・左・上・下…の順に、ほかのラベルや点と重ならない場所を探す
  // グループのラベルは最前面に縁取りして描くので、ほかのグループとだけ重ならなければよい（薄くしない）
  const boxes = [], gboxes = [];
  const over = (list, b) => list.some(o => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
  pts.forEach(p => { p.px = sx(p.x[0]); p.py = sy(p.x[1]); const b = { x: p.px - 6, y: p.py - 6, w: 12, h: 12 }; boxes.push(b); if (p.k === 'g') gboxes.push(b); });
  const order = [...pts].sort((a, b) => (b.k === 'g') - (a.k === 'g') || b.n - a.n);
  let faint = 0;
  order.forEach(p => {
    const isG = p.k === 'g';
    const fs = isG ? 17 : 13, w = tw(isG ? `${p.label}（${p.n}）` : p.label, fs, isG) + 6, h = fs + 4;
    const cand = [[8, -h / 2], [-8 - w, -h / 2], [-w / 2, -8 - h], [-w / 2, 8], [8, -h], [8, 0], [-8 - w, -h], [-8 - w, 0], [10, -h - 6], [10, 6], [-10 - w, -h - 6], [-10 - w, 6]];
    let pick = null;
    // まず何とも重ならない場所、グループのラベルなら次にほかのグループと重ならない場所を探す
    for (const list of isG ? [boxes, gboxes] : [boxes]) {
      for (const [dx, dy] of cand) { const b = { x: p.px + dx, y: p.py + dy, w, h }; if (!over(list, b) && b.x > 0 && b.x + w < W && b.y > 0 && b.y + h < H) { pick = b; break; } }
      if (pick) break;
    }
    if (!pick) { pick = { x: Math.min(Math.max(2, p.px + 8), W - w - 2), y: p.py - h / 2, w, h, faint: !isG }; if (!isG) faint++; }
    boxes.push(pick); if (isG) gboxes.push(pick); p.lb = pick; p.fs = fs;
  });
  const pct = i => (ca.share[i] * 100).toFixed(1);
  S.caFig = C => {
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family='${FONT}'><rect width="${W}" height="${H}" fill="${C.bg}"/>`;
    s += `<line x1="${m}" x2="${W - m}" y1="${sy(0).toFixed(1)}" y2="${sy(0).toFixed(1)}" stroke="${C.line}" stroke-dasharray="4 4"/><line y1="${m}" y2="${H - m}" x1="${sx(0).toFixed(1)}" x2="${sx(0).toFixed(1)}" stroke="${C.line}" stroke-dasharray="4 4"/>`;
    // 軸の名前は点と重ならないよう、図の余白（下端と左上）に置く
    s += `<text x="${W - m}" y="${H - 18}" text-anchor="end" font-size="14" font-weight="700" fill="${C.sub}">成分1（${pct(0)}%）→</text><text x="${m}" y="${m - 22}" font-size="14" font-weight="700" fill="${C.sub}">↑ 成分2（${pct(1)}%）</text>`;
    s += pts.filter(p => p.k === 'w').map(p => `<circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="4" fill="${C.dot}"><title>${esc(p.label)}：${p.n}文書</title></circle>`).join('');
    s += pts.filter(p => p.k === 'w').map(p => `<text x="${(p.lb.x + 2).toFixed(1)}" y="${(p.lb.y + p.fs).toFixed(1)}" font-size="${p.fs}" fill="${C.ink}"${p.lb.faint ? ' fill-opacity="0.4"' : ''}>${esc(p.label)}</text>`).join('');
    s += pts.filter(p => p.k === 'g').map(p => `<rect x="${(p.px - 7).toFixed(1)}" y="${(p.py - 7).toFixed(1)}" width="14" height="14" fill="#ff5c8a"/><text x="${(p.lb.x + 2).toFixed(1)}" y="${(p.lb.y + p.fs).toFixed(1)}" font-size="${p.fs}" font-weight="700" fill="${C.grp}" stroke="${C.bg}" stroke-width="3" paint-order="stroke"${p.lb.faint ? ' fill-opacity="0.6"' : ''}>${esc(p.label)}（${p.n}）</text>`).join('');
    return { svg: s + '</svg>', w: W, h: H };
  };
  $('afig').innerHTML = S.caFig(colorsNow()).svg;
  const small = ca.cols.filter(x => x.n < 10);
  $('ainfo').textContent = `「${c}」×語（${ca.rows.length}語）の対応分析。成分1と成分2で、グループ間の違い全体の${(+pct(0) + +pct(1)).toFixed(1)}%を表しています。■の横の（）は件数。` +
    (faint ? `薄い文字の${faint}語は、ほかのラベルと重なる位置にしか置けなかった語です。` : '') +
    (small.length ? `10件未満のグループ（${small.map(x => x.label).join('、')}）は位置が不安定なので注意してください。` : '');
}
$('arun').addEventListener('click', drawCA);
$('apng').addEventListener('click', e => needR(e, S.caFig) && savePng(S.caFig, '対応分析.png'));
$('asvg').addEventListener('click', e => needR(e, S.caFig) && saveSvg(S.caFig, '対応分析.svg'));
$('acp').addEventListener('click', e => needR(e, S.caFig) && copyFig(e.currentTarget, S.caFig));
const caRows = () => [['種類', 'ラベル', '文書数', '成分1', '成分2'], ...S.ca.cols.map(c => ['グループ', c.label, c.n, c.x[0].toFixed(4), c.x[1].toFixed(4)]), ...S.ca.rows.map(r => ['語', r.label, r.n, r.x[0].toFixed(4), r.x[1].toFixed(4)])];
$('acsv').addEventListener('click', e => needR(e, S.ca) && saveCsv('対応分析_座標.csv', caRows()));
$('acp2').addEventListener('click', e => needR(e, S.ca) && copyRows(e.currentTarget, caRows()));

/* ---------- 保存・コピー ---------- */
function flash(btn, t) { const o = btn.dataset.o || (btn.dataset.o = btn.textContent); btn.textContent = t; clearTimeout(btn._t); btn._t = setTimeout(() => btn.textContent = o, 1800); }
// 結果がまだないときに押されたら、ボタンに知らせて何もしない
function need(e) { if (S.freq) return true; flash(e.currentTarget, '先に分析してください'); return false; }
function needR(e, x) { if (!need(e)) return false; if (x) return true; flash(e.currentTarget, '先に表示してください'); return false; }

// BOM付きUTF-8のCSV（Excelで開いても文字化けしない）
function csv(rows) { return '﻿' + rows.map(r => r.map(v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n'); }
function saveBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// 保存・コピーする表の先頭行の上に、どの条件で出した結果かを書き添える
const KWIC_NOTE = '検索の対象：本文全体（品詞の選び方に関係なし）';
const withNote = (rows, note) => [[note || posNote()], ...rows];
const saveCsv = (name, rows, note) => saveBlob(name, new Blob([csv(withNote(rows, note))], { type: 'text/csv;charset=utf-8' }));
// 保存・コピーする図は白い背景（LIGHT）で作る
const saveSvg = (fig, name) => saveBlob(name, new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n' + fig(LIGHT).svg], { type: 'image/svg+xml' }));
function pngBlob(fig) {
  const { svg, w, h } = fig(LIGHT);
  return new Promise((res, rej) => {
    const scale = 2400 / w;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = Math.round(w * scale); c.height = Math.round(h * scale);
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => b ? res(b) : rej(new Error('png')), 'image/png');
    };
    img.onerror = () => rej(new Error('svg'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}
function savePng(fig, name) { pngBlob(fig).then(b => saveBlob(name, b)).catch(() => status('画像を作れませんでした')); }
const tsv = rows => rows.map(r => r.map(v => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
async function copyRows(btn, rows, note) {
  const text = tsv(withNote(rows, note));
  try { await navigator.clipboard.writeText(text); flash(btn, 'コピーしました'); return; } catch (e) { /* 下の方法を試す */ }
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove(); flash(btn, ok ? 'コピーしました' : 'コピーできませんでした');
}
async function copyFig(btn, fig) {
  try {
    if (!window.ClipboardItem || !navigator.clipboard?.write) throw new Error('unsupported');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob(fig) })]);
    flash(btn, 'コピーしました');
  } catch (e) { flash(btn, 'このブラウザでは図をコピーできません。PNGで保存してください'); }
}
})();
