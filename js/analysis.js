/* 計量テキスト分析の計算部分（ブラウザとNodeの両方で動く） */
(function (root) {
  const HIRA = /^[ぁ-ゟー]+$/;
  const NUMLIKE = /^[0-9０-９.,，．%％]+$/;

  // KH Coderの既定に近い品詞の取捨選択（IPADIC品詞体系）
  function classify(t) {
    const p1 = t.pos, p2 = t.pos_detail_1;
    const w = t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form;
    if (!w || NUMLIKE.test(w)) return null;
    if (p1 === '名詞') {
      if (['非自立', '代名詞', '数', '接尾', '特殊', '副詞可能', '接続詞的', '引用文字列', '動詞非自立的'].includes(p2)) return null;
      if (HIRA.test(w)) return null; // 名詞B
      if (w.length === 1 && !/[一-鿿]/.test(w)) return null;
      if (p2 === '固有名詞') return { w, pos: '固有名詞' };
      if (p2 === 'サ変接続') return { w, pos: 'サ変名詞' };
      if (p2 === '形容動詞語幹') return { w, pos: '形容動詞' };
      if (p2 === 'ナイ形容詞語幹') return { w, pos: 'ナイ形容' };
      return { w, pos: '名詞' };
    }
    if (p1 === '動詞' && p2 === '自立') return HIRA.test(w) ? null : { w, pos: '動詞' };
    if (p1 === '形容詞' && p2 === '自立') return HIRA.test(w) ? null : { w, pos: '形容詞' };
    if (p1 === '副詞') return HIRA.test(w) ? null : { w, pos: '副詞' };
    if (p1 === '感動詞') return null;
    return null;
  }

  // 文書を語の列に変える。forced（強制抽出語）は連続するトークンを結合して1語にする
  function extract(text, tokens, forced, stop) {
    const out = [];
    const fs = forced.filter(Boolean).sort((a, b) => b.length - a.length);
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      let hit = null;
      for (const f of fs) {
        if (!f.startsWith(t.surface_form)) continue;
        let s = '', j = i;
        while (j < tokens.length && s.length < f.length) { s += tokens[j].surface_form; j++; }
        if (s === f) { hit = { f, j }; break; }
      }
      if (hit) {
        out.push({ w: hit.f, pos: 'タグ', at: t.word_position - 1, len: hit.f.length });
        i = hit.j - 1;
        continue;
      }
      const c = classify(t);
      if (!c || stop.has(c.w)) continue;
      out.push({ w: c.w, pos: c.pos, at: t.word_position - 1, len: t.surface_form.length });
    }
    return out;
  }

  // 語ごとの出現回数・出現文書数
  // 文の区切り（。！？で区切る）の位置を返す
  function sentenceStarts(text) {
    const st = [0];
    const re = /[。！？!?]+[」』）)]*/g; let m;
    while ((m = re.exec(text))) if (m.index + m[0].length < text.length) st.push(m.index + m[0].length);
    return st;
  }

  function frequency(docs) {
    const m = new Map();
    let base = 0;
    docs.forEach((d, di) => {
      const st = sentenceStarts(d.text); let si = 0;
      for (const t of d.words) {
        while (si + 1 < st.length && st[si + 1] <= t.at) si++;
        let e = m.get(t.w);
        if (!e) { e = { w: t.w, posCount: new Map(), tf: 0, docs: new Set(), sents: new Set() }; m.set(t.w, e); }
        e.tf++; e.docs.add(di); e.sents.add(base + si);
        e.posCount.set(t.pos, (e.posCount.get(t.pos) || 0) + 1);
      }
      base += st.length;
    });
    frequency.sentences = base;
    return [...m.values()].map(e => ({ w: e.w, pos: mainPos(e.posCount), tf: e.tf, df: e.docs.size, docs: e.docs, sents: e.sents }))
      .sort((a, b) => b.tf - a.tf || b.df - a.df || a.w.localeCompare(b.w, 'ja'));
  }
  // 同じ語が場面によって違う品詞になるときは、いちばん多い品詞を表示に使う（同数なら先に出た方）
  function mainPos(posCount) {
    let best = null, n = -1;
    for (const [p, c] of posCount) if (c > n) { best = p; n = c; }
    return best;
  }

  /* ---- 分析に使う品詞（KH Coderの「品詞による語の取捨選択」） ---- */
  // 内部の品詞名と、画面に出す名前・短い説明
  const POS_LIST = [
    { pos: '名詞', label: '名詞', note: '「会社」「仲間」など、ふつうの名詞' },
    { pos: 'サ変名詞', label: 'サ変名詞', note: '「研究する」の「研究」のように、「する」が付く名詞' },
    { pos: '形容動詞', label: '形容動詞', note: '「大切な」の「大切」のように、「な」が付いて様子を表す語' },
    { pos: '固有名詞', label: '固有名詞', note: '人名・地名・会社名など' },
    { pos: 'ナイ形容', label: 'ナイ形容', note: '「仕方ない」の「仕方」のように、「ない」が付いて1つの意味になる語' },
    { pos: '動詞', label: '動詞', note: '「作る」「考える」など、動きを表す語（基本形にまとめる）' },
    { pos: '形容詞', label: '形容詞', note: '「新しい」「楽しい」など、「い」で終わる様子の語' },
    { pos: '副詞', label: '副詞', note: '「特に」「必ず」など、ほかの語を詳しくする語（ひらがなだけの語は除く）' },
    { pos: 'タグ', label: '強制抽出語', note: '読み込み欄で指定した、必ず1語として数える語' },
  ];
  const ALL_POS = POS_LIST.map(x => x.pos);
  const POS_PRESETS = {
    all: ALL_POS,
    noun: ['名詞', 'サ変名詞', '形容動詞', '固有名詞', 'ナイ形容', 'タグ'],
    nounOnly: ['名詞'],
  };
  const posLabel = p => (POS_LIST.find(x => x.pos === p) || { label: p }).label;
  // 選んだ品詞の語だけを残した文書の並び（語の分割はやり直さない）。すべて選んでいれば元のまま
  function filterByPos(docs, allowed) {
    const set = allowed instanceof Set ? allowed : new Set(allowed);
    if (ALL_POS.every(p => set.has(p))) return docs;
    return docs.map(d => ({ ...d, words: d.words.filter(t => set.has(t.pos)) }));
  }
  // チェックの切り替え。最後の1つを外そうとしたときは止める（blocked: true）
  function togglePos(current, pos, on) {
    const next = new Set(current);
    if (on) next.add(pos); else next.delete(pos);
    if (!next.size) return { set: new Set(current), blocked: true };
    return { set: next, blocked: false };
  }
  // 「使用した品詞：…」の文
  function posDescription(allowed) {
    const set = allowed instanceof Set ? allowed : new Set(allowed);
    const names = ALL_POS.filter(p => set.has(p)).map(posLabel).join('・');
    const same = k => POS_PRESETS[k].length === set.size && POS_PRESETS[k].every(p => set.has(p));
    const name = same('all') ? 'すべて' : same('noun') ? '名詞のなかま' : same('nounOnly') ? '名詞だけ' : '';
    return `使用した品詞：${name ? name + '（' + names + '）' : names}`;
  }

  // 語として取り出されていない言葉（例：投資家＝投資＋家）は、文字列として含む文書を数える
  function stringEntry(docs, w) {
    const d = new Set(); let tf = 0;
    docs.forEach((x, i) => { let k = x.text.indexOf(w); if (k >= 0) d.add(i); while (k >= 0) { tf++; k = x.text.indexOf(w, k + w.length); } });
    return { w, pos: '文字列', tf, df: d.size, docs: d, sents: new Set(), str: true };
  }

  // keep(d) が false の文書は対象外（KWICの絞り込み用）
  function kwic(docs, word, span, keep) {
    const rows = kwicTok(docs, word, span, keep);
    if (rows.length) return rows;
    docs.forEach((d, di) => {
      if (keep && !keep(d)) return;
      let k = d.text.indexOf(word);
      while (k >= 0) {
        rows.push({ di, id: d.id, left: d.text.slice(Math.max(0, k - span), k), hit: word, right: d.text.slice(k + word.length, k + word.length + span), str: true });
        k = d.text.indexOf(word, k + word.length);
      }
    });
    return rows;
  }
  function kwicTok(docs, word, span, keep) {
    const rows = [];
    docs.forEach((d, di) => {
      if (keep && !keep(d)) return;
      for (const t of d.words) {
        if (t.w !== word) continue;
        rows.push({
          di, id: d.id,
          left: d.text.slice(Math.max(0, t.at - span), t.at),
          hit: d.text.slice(t.at, t.at + t.len),
          right: d.text.slice(t.at + t.len, t.at + t.len + span)
        });
      }
    });
    return rows;
  }

  const jac = (a, b) => {
    let inter = 0;
    const [s, l] = a.size < b.size ? [a, b] : [b, a];
    for (const x of s) if (l.has(x)) inter++;
    const uni = a.size + b.size - inter;
    return uni ? inter / uni : 0;
  };

  // 外部変数の値ごとの特徴語（Jaccard係数、KH Coderの「特徴語」と同じ考え方）
  function characteristic(docs, freq, groupOf, minDf, topN) {
    const groups = new Map();
    docs.forEach((d, di) => {
      const g = groupOf(d);
      if (g === null || g === '') return;
      if (!groups.has(g)) groups.set(g, new Set());
      groups.get(g).add(di);
    });
    const valid = new Set([...groups.values()].flatMap(s => [...s]));
    const n = valid.size;
    // 対象外（グループに入らない）文書を除いた出現文書の集合は、語ごとに1回だけ作る
    const cand = freq.filter(f => f.df >= minDf).map(f => ({ f, fd: new Set([...f.docs].filter(x => valid.has(x))) }));
    const res = [];
    for (const [g, gs] of groups) {
      const rows = cand.map(({ f, fd }) => {
        let inter = 0; for (const x of fd) if (gs.has(x)) inter++;
        return { w: f.w, pos: f.pos, jaccard: jac(fd, gs), inGroup: inter / gs.size, overall: n ? fd.size / n : 0 };
      }).filter(r => r.inGroup > r.overall)
        .sort((a, b) => b.jaccard - a.jaccard).slice(0, topN);
      res.push({ group: g, size: gs.size, rows });
    }
    res.sort((a, b) => compareValues(a.group, b.group));
    return { n, groups: res };
  }

  // 共起ネットワーク：語の出現文書の重なり（Jaccard）の大きい組を上位から描く
  function cooccurrence(freq, minTf, topEdges, unit, maxWords) {
    const key = unit === 'doc' ? 'docs' : 'sents';
    const cand = freq.filter(f => f.tf >= minTf).slice(0, maxWords || 150);
    const edges = [];
    for (let i = 0; i < cand.length; i++)
      for (let j = i + 1; j < cand.length; j++) {
        const v = jac(cand[i][key], cand[j][key]);
        if (v > 0) edges.push({ a: i, b: j, v });
      }
    edges.sort((x, y) => y.v - x.v);
    const top = edges.slice(0, topEdges);
    const used = [...new Set(top.flatMap(e => [e.a, e.b]))];
    const idx = new Map(used.map((k, i) => [k, i]));
    const nodes = used.map(k => ({ w: cand[k].w, tf: cand[k].tf, df: cand[k].df }));
    const links = top.map(e => ({ source: idx.get(e.a), target: idx.get(e.b), v: e.v }));
    const comm = louvain(nodes.length, links);
    nodes.forEach((n, i) => n.group = comm[i]);
    return { nodes, links };
  }

  // モジュラリティによるまとまり（サブグラフ）検出：Louvain法の局所移動を収束まで
  function louvain(n, links) {
    const adj = Array.from({ length: n }, () => new Map());
    let m2 = 0;
    for (const l of links) {
      const w = l.v;
      adj[l.source].set(l.target, (adj[l.source].get(l.target) || 0) + w);
      adj[l.target].set(l.source, (adj[l.target].get(l.source) || 0) + w);
      m2 += 2 * w;
    }
    const k = adj.map(a => [...a.values()].reduce((s, x) => s + x, 0));
    const c = [...Array(n).keys()];
    const tot = k.slice();
    let moved = true, guard = 0;
    while (moved && guard++ < 50) {
      moved = false;
      for (let i = 0; i < n; i++) {
        const ci = c[i];
        const wTo = new Map();
        for (const [j, w] of adj[i]) wTo.set(c[j], (wTo.get(c[j]) || 0) + w);
        tot[ci] -= k[i];
        let best = ci, gain = (wTo.get(ci) || 0) - tot[ci] * k[i] / m2;
        for (const [cc, w] of wTo) {
          const g = w - tot[cc] * k[i] / m2;
          if (g > gain + 1e-12) { gain = g; best = cc; }
        }
        tot[best] += k[i];
        if (best !== ci) { c[i] = best; moved = true; }
      }
    }
    const ren = new Map(); let next = 0;
    return c.map(x => { if (!ren.has(x)) ren.set(x, next++); return ren.get(x); });
  }

  // 対応分析：語×外部変数の値のクロス表（出現文書数）
  function correspondence(docs, freq, groupOf, cats, minDf, topN) {
    const catIdx = new Map(cats.map((g, i) => [g, i]));
    const docCat = docs.map(d => { const g = groupOf(d); return catIdx.has(g) ? catIdx.get(g) : -1; });
    const K = cats.length;
    const catSize = Array(K).fill(0); docCat.forEach(c => { if (c >= 0) catSize[c]++; });
    const total = catSize.reduce((a, b) => a + b, 0);
    let rows = freq.filter(f => f.df >= minDf).map(f => {
      const cnt = Array(K).fill(0);
      for (const di of f.docs) { const c = docCat[di]; if (c >= 0) cnt[c]++; }
      const s = cnt.reduce((a, b) => a + b, 0);
      // 2×K表のカイ二乗値（差異が顕著な語を選ぶ）
      let chi = 0;
      for (let j = 0; j < K; j++) {
        const e1 = s * catSize[j] / total, e0 = (total - s) * catSize[j] / total;
        if (e1 > 0) chi += (cnt[j] - e1) ** 2 / e1;
        if (e0 > 0) chi += ((catSize[j] - cnt[j]) - e0) ** 2 / e0;
      }
      return { w: f.w, cnt, s, chi };
    }).filter(r => r.s > 0);
    rows.sort((a, b) => b.chi - a.chi);
    rows = rows.slice(0, topN);
    const N = rows.reduce((a, r) => a + r.s, 0);
    const rm = rows.map(r => r.s / N);
    const cm = Array(K).fill(0);
    rows.forEach(r => r.cnt.forEach((x, j) => cm[j] += x / N));
    const S = rows.map((r, i) => r.cnt.map((x, j) => cm[j] > 0 ? (x / N - rm[i] * cm[j]) / Math.sqrt(rm[i] * cm[j]) : 0));
    const StS = Array.from({ length: K }, (_, a) => Array.from({ length: K }, (_, b) => S.reduce((s, row) => s + row[a] * row[b], 0)));
    const { values, vectors } = jacobi(StS);
    const order = values.map((v, i) => i).sort((a, b) => values[b] - values[a]);
    const ev = order.map(i => Math.max(0, values[i]));
    const V = order.map(i => vectors.map(row => row[i]));
    const inertia = ev.reduce((a, b) => a + b, 0);
    const dims = Math.min(2, K - 1);
    const sv = ev.map(Math.sqrt);
    const colCoord = cats.map((g, j) => ({ label: g, n: catSize[j], x: [0, 1].map(d => d < dims && cm[j] > 0 ? V[d][j] * sv[d] / Math.sqrt(cm[j]) : 0) }));
    const rowCoord = rows.map((r, i) => ({
      label: r.w, n: r.s, chi: r.chi,
      x: [0, 1].map(d => {
        if (d >= dims || sv[d] === 0) return 0;
        let u = 0; for (let j = 0; j < K; j++) u += S[i][j] * V[d][j];
        return u / Math.sqrt(rm[i]); // = (S v / sv) * sv / sqrt(r)
      })
    }));
    return { rows: rowCoord, cols: colCoord, share: ev.slice(0, 2).map(e => inertia ? e / inertia : 0), dims };
  }

  // 対称行列の固有値分解（Jacobi法）
  function jacobi(A) {
    const n = A.length;
    const a = A.map(r => r.slice());
    const v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
    for (let sweep = 0; sweep < 100; sweep++) {
      let off = 0;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2;
      if (off < 1e-20) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let r = 0; r < n; r++) {
          const arp = a[r][p], arq = a[r][q];
          a[r][p] = c * arp - s * arq; a[r][q] = s * arp + c * arq;
        }
        for (let r = 0; r < n; r++) {
          const apr = a[p][r], aqr = a[q][r];
          a[p][r] = c * apr - s * aqr; a[q][r] = s * apr + c * aqr;
        }
        for (let r = 0; r < n; r++) {
          const vrp = v[r][p], vrq = v[r][q];
          v[r][p] = c * vrp - s * vrq; v[r][q] = s * vrp + c * vrq;
        }
      }
    }
    return { values: a.map((r, i) => r[i]), vectors: v };
  }

  // カイ二乗分布の上側確率（不完全ガンマ関数）
  function lgamma(x) {
    const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t);
    let s = 1.000000000190015; for (const v of c) s += v / ++y;
    return -t + Math.log(2.5066282746310005 * s / x);
  }
  function chi2p(x, df) {
    if (x <= 0) return 1;
    const a = df / 2, z = x / 2, gl = lgamma(a);
    if (z < a + 1) { // 級数
      let sum = 1 / a, del = sum, ap = a;
      for (let n = 0; n < 500; n++) { ap++; del *= z / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-14) break; }
      return 1 - sum * Math.exp(-z + a * Math.log(z) - gl);
    }
    let b = z + 1 - a, c = 1e300, d = 1 / b, h = d; // 連分数
    for (let i = 1; i < 500; i++) {
      const an = -i * (i - a); b += 2;
      d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
      c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
      d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-14) break;
    }
    return Math.exp(-z + a * Math.log(z) - gl) * h;
  }

  // グループ間で語の出現率（その語を含む文書の割合）を比べる。words を渡せばその語だけ
  function compare(docs, freq, groupOf, cats, words, minDf, topN) {
    const ci = new Map(cats.map((g, i) => [g, i]));
    const dc = docs.map(d => { const g = groupOf(d); return ci.has(g) ? ci.get(g) : -1; });
    const K = cats.length, size = Array(K).fill(0);
    dc.forEach(c => { if (c >= 0) size[c]++; });
    const N = size.reduce((a, b) => a + b, 0);
    const byW = new Map(freq.map(f => [f.w, f]));
    const calc = f => {
      const cnt = Array(K).fill(0);
      if (f) for (const di of f.docs) { const c = dc[di]; if (c >= 0) cnt[c]++; }
      const s = cnt.reduce((a, b) => a + b, 0);
      let chi = 0, minE = Infinity;
      for (let j = 0; j < K; j++) {
        const e1 = s * size[j] / N, e0 = (N - s) * size[j] / N;
        minE = Math.min(minE, e1, e0);
        if (e1 > 0) chi += (cnt[j] - e1) ** 2 / e1;
        if (e0 > 0) chi += (size[j] - cnt[j] - e0) ** 2 / e0;
      }
      return { cnt, s, pct: cnt.map((x, j) => size[j] ? x / size[j] : 0), all: N ? s / N : 0, chi, p: K > 1 && s > 0 && s < N ? chi2p(chi, K - 1) : 1, smallE: minE < 5 };
    };
    let rows;
    if (words && words.length) rows = words.map(w => ({ w, found: byW.has(w) && byW.get(w).df > 0, str: !!(byW.get(w) || {}).str, ...calc(byW.get(w)) }));
    else rows = freq.filter(f => f.df >= minDf).map(f => ({ w: f.w, found: true, ...calc(f) }))
      .sort((a, b) => b.chi - a.chi).slice(0, topN);
    return { cats, size, n: N, rows };
  }

  // グループ（外部変数の値）と特徴語を結ぶネットワーク（KH Coderの外部変数を使った共起ネットワークと同じ考え方）
  function groupNetwork(docs, freq, groupOf, minDf, perGroup) {
    const ch = characteristic(docs, freq, groupOf, minDf, perGroup);
    const nodes = [], idx = new Map(), links = [];
    ch.groups.forEach(g => { idx.set('g:' + g.group, nodes.length); nodes.push({ w: g.group, kind: 'g', n: g.size }); });
    ch.groups.forEach(g => g.rows.forEach(r => {
      if (!idx.has('w:' + r.w)) { idx.set('w:' + r.w, nodes.length); const f = freq.find(x => x.w === r.w); nodes.push({ w: r.w, kind: 'w', tf: f ? f.tf : 1, df: f ? f.df : 1 }); }
      links.push({ source: idx.get('g:' + g.group), target: idx.get('w:' + r.w), v: r.jaccard });
    }));
    return { nodes, links, groups: ch.groups.length };
  }

  /* ---- 外部変数（列）の扱い ---- */

  // 「空欄・不完全な値」：空文字、_で始まる・終わる値（例：_既卒）、（空欄）
  const isBlank = v => { v = String(v ?? '').trim(); return v === '' || v.startsWith('_') || v.endsWith('_') || v === '（空欄）'; };

  // 並び順：上位→中位→下位→学生起業→既卒起業を優先し、それ以外は日本語順。
  // 「上位_学生」「上位×既卒起業」のような組み合わせは、区切りごとに同じ規則で比べる。
  const ORDER = ['上位', '中位', '下位', '学生起業', '既卒起業'];
  const ALIAS = { 学生: '学生起業', 既卒: '既卒起業' };
  const rankOf = p => { if (p === '（空欄）' || p === '') return 101; const i = ORDER.indexOf(ALIAS[p] || p); return i < 0 ? 100 : i; };
  function compareValues(a, b) {
    const pa = String(a ?? '').split(/[_×]/), pb = String(b ?? '').split(/[_×]/);
    for (let k = 0; k < Math.max(pa.length, pb.length); k++) {
      const x = pa[k] ?? '', y = pb[k] ?? '';
      if (x === y) continue;
      return rankOf(x) - rankOf(y) || x.localeCompare(y, 'ja');
    }
    return 0;
  }

  // 本文の列：見出しに「本文」「テキスト」「text」を含む列。なければ1列目
  const guessTextColumn = headers => headers.find(h => /本文|テキスト|text/i.test(h)) || headers[0];
  // グループ分けに使える列（本文・URL・文字数・備考は除く）
  const variableColumns = (headers, textCol) => headers.filter(h => h !== textCol && !['URL', '文字数', '備考'].includes(h));
  // 初期値：希望の列名があればそれ、なければシートの2列目（本文の列なら次の列）
  function defaultColumn(headers, textCol, preferred) {
    const vars = variableColumns(headers, textCol);
    if (preferred && vars.includes(preferred)) return preferred;
    if (headers[1] && vars.includes(headers[1])) return headers[1];
    return vars[0] || '';
  }
  // IDの列：「サンプルID」「ID」など。なければ null（行番号を使う）
  const guessIdColumn = headers => headers.find(h => /^(サンプル|sample)?[\s_-]*ID$/i.test(String(h).trim())) || null;

  // 空白・改行・読点で区切られた語の並び
  const parseWords = s => String(s ?? '').split(/[\s、,，]+/).map(x => x.trim()).filter(Boolean);

  root.KH = { stringEntry, chi2p, compare, groupNetwork, sentenceStarts, classify, extract, frequency, kwic, characteristic, cooccurrence, correspondence, jacobi, louvain,
    jaccard: jac, isBlank, compareValues, guessTextColumn, variableColumns, defaultColumn, guessIdColumn, parseWords,
    POS_LIST, ALL_POS, POS_PRESETS, posLabel, filterByPos, togglePos, posDescription, mainPos };
  if (typeof module !== 'undefined') module.exports = root.KH;
})(typeof window !== 'undefined' ? window : globalThis);
