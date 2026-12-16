/* 形態素解析（語の区切り）をページとは別の処理（Web Worker）で行う */
const V = new URL(self.location.href).searchParams.get('v') || '';
importScripts('../vendor/kuromoji.js?v=' + V, 'analysis.js?v=' + V);

// 辞書ファイル（dict/*.dat.gz）の合計サイズ。進み具合の表示にだけ使う
const TOTAL = 17791956;
const got = new Map();
self.__dictProgress = (url, n) => {
  got.set(url, n);
  let loaded = 0; for (const v of got.values()) loaded += v;
  postMessage({ type: 'dict', loaded: Math.min(loaded, TOTAL), total: TOTAL });
};

let tk = null;
function getTokenizer() {
  if (tk) return Promise.resolve(tk);
  // dicPath はこのファイル（js/worker.js）からの相対パス
  return new Promise((res, rej) => kuromoji.builder({ dicPath: '../dict/' }).build((e, t) => e ? rej(e) : res(tk = t)));
}

onmessage = async (ev) => {
  const { texts, forced, stop } = ev.data;
  try {
    const t = await getTokenizer();
    postMessage({ type: 'ready' });
    const st = new Set(stop);
    const out = [];
    let last = 0;
    for (let i = 0; i < texts.length; i++) {
      const s = texts[i] || '';
      out.push(KH.extract(s, s ? t.tokenize(s) : [], forced, st));
      const now = Date.now();
      if (now - last > 150 || i === texts.length - 1) { postMessage({ type: 'progress', done: i + 1, total: texts.length }); last = now; }
    }
    postMessage({ type: 'done', words: out });
  } catch (e) {
    // 辞書の通信エラーは ProgressEvent で返ってくるので、分かる言葉に置き換える
    const msg = e && typeof e === 'object' && 'type' in e && !e.message ? '辞書ファイルを読み込めませんでした' : String((e && e.message) || e);
    postMessage({ type: 'error', message: msg });
  }
};
