/* ブラウザでの一連の動作：読み込み → 分析 → 全タブ → コピー → CSV/PNG/SVG保存 → エラーなし → 自分のサイト以外へ通信しない */
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { makeAll } = require('../make-synthetic');

const DATA = makeAll();
const SHOTS = path.join(__dirname, '..', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const TABS = ['freq', 'comp', 'kwic', 'char', 'net', 'ca', 'method'];

// ページのエラーと通信先を記録する
function watch(page, base) {
  const log = { errors: [], foreign: [], requests: 0 };
  const origin = new URL(base).origin;
  page.on('pageerror', e => log.errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') log.errors.push('console: ' + m.text()); });
  page.on('request', r => {
    log.requests++;
    const u = r.url();
    if (/^(blob|data):/.test(u)) return;
    if (new URL(u).origin !== origin) log.foreign.push(u);
  });
  page.on('worker', w => w.on('console', m => { if (m.type() === 'error') log.errors.push('worker: ' + m.text()); }));
  return log;
}

async function loadAndRun(page, file, timeout = 120_000) {
  await page.setInputFiles('#file', file);
  await expect(page.locator('#run')).toBeEnabled();
  await page.click('#run');
  await expect(page.locator('#status')).toHaveText(/準備ができました|エラー/, { timeout });
  await expect(page.locator('#status')).toHaveText(/準備ができました/);
}

async function download(page, selector) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  const p = await dl.path();
  return { name: dl.suggestedFilename(), buf: fs.readFileSync(p) };
}

test.describe.serial('合成データ200件での一連の動作', () => {
  let page, log, base;
  test.beforeAll(async ({ browser, baseURL }) => {
    base = baseURL;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light', acceptDownloads: true });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(baseURL).origin });
    page = await ctx.newPage();
    log = watch(page, baseURL);
    await page.goto('index.html');
  });
  test.afterAll(async () => { await page.context().close(); });

  test('読み込みと分析', async () => {
    await expect(page.locator('#ver')).toHaveText(/v\d+\.\d+\.\d+（更新日 \d{4}-\d{2}-\d{2}）/);
    await page.setInputFiles('#file', DATA[200].file);
    await expect(page.locator('#status')).toContainText(`本文のある行 ${DATA[200].rows}件`);
    await expect(page.locator('#textCol')).toHaveValue('発言本文');
    const t0 = Date.now();
    await page.click('#run');
    await expect(page.locator('#status')).toHaveText(/準備ができました|エラー/, { timeout: 120_000 });
    await expect(page.locator('#status')).toHaveText(/準備ができました/);
    console.log('  分析にかかった時間（辞書の読み込みを含む）:', Date.now() - t0, 'ms');
    const facts = await page.locator('#facts').innerText();
    expect(facts).toContain(DATA[200].rows.toLocaleString());
    expect(facts).toContain(DATA[200].chars.toLocaleString());
    for (const l of ['文書（行）', '文', '文字', '総抽出語数', '異なり語数']) expect(facts).toContain(l);
    await page.screenshot({ path: path.join(SHOTS, '00_top.png') });
  });

  test('頻出語：表示・絞り込み・表のコピー・CSV保存', async () => {
    expect(await page.locator('#fbody tr').count()).toBeGreaterThan(50);
    await expect(page.locator('#fbody')).toContainText('大学発ベンチャー'); // 強制抽出語
    await page.click('#fcp');
    await expect(page.locator('#fcp')).toHaveText('コピーしました');
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    const lines = clip.split(/\r?\n/);
    expect(lines[0]).toBe('使用した品詞：すべて（名詞・サ変名詞・形容動詞・固有名詞・ナイ形容・動詞・形容詞・副詞・強制抽出語）'); // 表の上に品詞の選び方
    expect(lines[1]).toBe('順位\t抽出語\t品詞\t出現回数\t文書数');
    const { name, buf } = await download(page, '#fcsv');
    expect(name).toBe('頻出語.csv');
    expect([...buf.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM付きUTF-8
    const csvLines = buf.toString('utf8').slice(1).split('\r\n');
    expect(csvLines[0]).toBe('使用した品詞：すべて（名詞・サ変名詞・形容動詞・固有名詞・ナイ形容・動詞・形容詞・副詞・強制抽出語）');
    expect(csvLines[1]).toBe('順位,抽出語,品詞,出現回数,文書数');
    await page.fill('#fq', '起業');
    await expect(page.locator('#fbody tr').first()).toContainText('起業');
    await page.fill('#fq', '');
    await page.locator('#t-freq').screenshot({ path: path.join(SHOTS, '01_freq.png') });
  });

  test('グループ比較：件数表（0件の組み合わせ）・出現率・特徴語', async () => {
    await page.click('#b-comp');
    await expect(page.locator('#pv1')).toHaveValue('大学階層');
    await expect(page.locator('#pv2')).toHaveValue('起業区分');
    const head = await page.locator('#pcount thead').innerText();
    expect(head).toMatch(/学生起業[\s\S]*既卒起業/);
    const body = await page.locator('#pcount tbody').innerText();
    expect(body.split('\n')[0]).toMatch(/^上位/);
    expect(body).toMatch(/中位\s+0\s+\d+/);
    expect(body).toMatch(/下位\s+0\s+\d+/);
    await expect(page.locator('#pwarn')).toContainText('中位×学生起業');
    await expect(page.locator('#pwarn')).toContainText('下位×学生起業');
    expect(await page.locator('#pword tbody tr').count()).toBe(30);
    await expect(page.locator('#pword thead')).toContainText('p値');
    expect(await page.locator('#pgrp .grp').count()).toBeGreaterThanOrEqual(3);
    await page.click('#pwcp');
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip.split(/\r?\n/)[1]).toMatch(/^語\t種類\t上位×学生起業/);
    await page.locator('#t-comp').screenshot({ path: path.join(SHOTS, '02_comp.png') });
    // 自分で指定した語（投資家・前職は1語にならないので文字列検索）
    await page.selectOption('#pmode', 'list');
    await page.fill('#pwords', '研究 投資家 前職 ないないない語');
    await page.click('#prun');
    const rows = page.locator('#pword tbody tr');
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(1)).toContainText('（文字列）');
    await expect(rows.nth(2)).toContainText('（文字列）');
    await expect(rows.nth(3)).toContainText('本文にない');
    const { buf } = await download(page, '#pwcsv');
    expect(buf.toString('utf8')).toContain('投資家,文字列');
    await page.selectOption('#pmode', 'top'); await page.click('#prun');
    // 列2「なし」
    await page.selectOption('#pv2', ''); await page.click('#prun');
    await expect(page.locator('#pcount thead')).toContainText('件数');
    await page.selectOption('#pv2', '起業区分'); await page.click('#prun');
  });

  test('KWIC：語・文字列・絞り込み', async () => {
    await page.click('#b-freq');
    await page.click('#fbody [data-w="起業"]');
    await expect(page.locator('#t-kwic')).toBeVisible();
    await expect(page.locator('#kinfo')).toContainText(/「起業」：[\d,]+件/);
    const all = +(await page.locator('#kinfo').innerText()).match(/：([\d,]+)件/)[1].replace(/,/g, '');
    await page.selectOption('#kvar', '起業区分');
    await page.selectOption('#kval', '学生起業');
    await page.click('#krun');
    const part = +(await page.locator('#kinfo').innerText()).match(/：([\d,]+)件/)[1].replace(/,/g, '');
    expect(part).toBeGreaterThan(0); expect(part).toBeLessThan(all);
    await page.selectOption('#kvar', '');
    await page.fill('#kw', '投資家'); await page.click('#krun');
    await expect(page.locator('#kinfo')).toContainText('文字列として検索');
    await page.fill('#kw', '起業'); await page.click('#krun');
    const { name } = await download(page, '#kcsv');
    expect(name).toBe('KWIC.csv');
    await page.locator('#t-kwic').screenshot({ path: path.join(SHOTS, '03_kwic.png') });
  });

  test('特徴語', async () => {
    await page.click('#b-char');
    await expect(page.locator('#cvar')).toHaveValue('起業区分');
    await expect(page.locator('#cout .grp')).toHaveCount(2);
    await expect(page.locator('#cout .grp').first()).toContainText('学生起業');
    await page.selectOption('#cvar', '階層×起業区分'); await page.click('#crun');
    await expect(page.locator('#cout .grp')).toHaveCount(4); // _学生・_既卒 は除外
    await page.locator('#t-char').screenshot({ path: path.join(SHOTS, '04_char.png') });
    await page.locator('#cout [data-w]').first().click();
    await expect(page.locator('#kvar')).toHaveValue('階層×起業区分');
    await expect(page.locator('#kinfo')).toContainText('階層×起業区分＝');
  });

  test('共起ネットワーク：語どうし・グループと語・PNG/SVG保存・図のコピー', async () => {
    await page.click('#b-net');
    await expect(page.locator('#nfig svg')).toBeVisible();
    await expect(page.locator('#ninfo')).toContainText('まとまり');
    expect(await page.locator('#nfig circle').count()).toBeGreaterThan(10);
    expect(await page.locator('#nfig line').count()).toBe(60);
    await page.locator('#t-net').screenshot({ path: path.join(SHOTS, '05_net.png') });
    const png = await download(page, '#npng');
    expect(png.name).toBe('共起ネットワーク.png');
    expect([...png.buf.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(png.buf.readUInt32BE(16)).toBe(2400); // 幅2400px
    const svg = await download(page, '#nsvg');
    expect(svg.buf.toString('utf8')).toMatch(/^<\?xml[\s\S]*<svg[\s\S]*fill="#ffffff"/);
    await page.click('#ncp');
    await expect(page.locator('#ncp')).toHaveText('コピーしました', { timeout: 10_000 });
    await page.selectOption('#nmode', 'group');
    await expect(page.locator('#nvar')).toHaveValue('階層×起業区分');
    await expect(page.locator('#nfig rect[width="28"]')).toHaveCount(4);
    await page.locator('#t-net').screenshot({ path: path.join(SHOTS, '06_net_group.png') });
    await page.selectOption('#nmode', 'word');
  });

  test('対応分析：図・寄与率・座標CSV・値が2種類のとき', async () => {
    await page.click('#b-ca');
    await expect(page.locator('#avar')).toHaveValue('階層×起業区分');
    await expect(page.locator('#afig svg')).toBeVisible();
    await expect(page.locator('#afig')).toContainText(/成分1（\d+\.\d%）/);
    await expect(page.locator('#ainfo')).toContainText('全体の');
    await page.locator('#t-ca').screenshot({ path: path.join(SHOTS, '07_ca.png') });
    const c = await download(page, '#acsv');
    expect(c.buf.toString('utf8')).toContain('グループ,上位_学生');
    const png = await download(page, '#apng');
    expect(png.buf.readUInt32BE(16)).toBe(2400);
    await page.selectOption('#avar', '起業区分'); await page.click('#arun');
    await expect(page.locator('#ainfo')).toContainText('3種類以上が必要');
    await expect(page.locator('#afig svg')).toHaveCount(0);
    await page.selectOption('#avar', '階層×起業区分'); await page.click('#arun');
  });

  test('計算方法タブ', async () => {
    await page.click('#b-method');
    await expect(page.locator('#t-method')).toContainText('KH Coderそのものではありません');
    await expect(page.locator('#t-method')).toContainText('完全には一致しません');
    await expect(page.locator('#t-method')).toContainText('Apache License 2.0');
    await page.locator('#t-method').screenshot({ path: path.join(SHOTS, '08_method.png') });
  });

  test('分析に使う品詞：「名詞だけ」で全タブが描き直され、「すべて」で元に戻る', async () => {
    // 先に各タブを表示しておき、その内容を覚える
    const snap = async () => {
      const out = {};
      for (const [t, sel] of [['freq', '#fbody'], ['comp', '#pword'], ['net', '#nfig'], ['ca', '#afig']]) {
        await page.click('#b-' + t);
        await expect(page.locator(sel)).not.toBeEmpty();
        out[t] = await page.locator(sel).innerHTML();
      }
      out.facts = await page.locator('#facts').innerText();
      return out;
    };
    const before = await snap();
    await expect(page.locator('#posBox input:checked')).toHaveCount(9);
    await expect(page.locator('[data-posnote="freq"]')).toHaveText('使用した品詞：すべて（名詞・サ変名詞・形容動詞・固有名詞・ナイ形容・動詞・形容詞・副詞・強制抽出語）');
    // 「名詞だけ」（いま表示中の対応分析タブはその場で描き直される）
    await page.click('[data-preset="nounOnly"]');
    await expect(page.locator('#posBox input:checked')).toHaveCount(1);
    await expect(page.locator('#afig svg')).toBeVisible();
    const after = await snap();
    for (const t of ['freq', 'comp', 'net', 'ca']) expect(after[t], t + ' が描き直されていない').not.toBe(before[t]);
    expect(after.facts).not.toBe(before.facts);
    for (const t of ['freq', 'comp', 'char', 'net', 'ca']) await expect(page.locator(`[data-posnote="${t}"]`)).toHaveText('使用した品詞：名詞だけ（名詞）');
    await expect(page.locator('#facts')).toContainText('使用した品詞：名詞だけ（名詞）');
    await page.click('#b-freq');
    const posCol = await page.locator('#fbody tr td:nth-child(3)').allInnerTexts();
    expect(new Set(posCol)).toEqual(new Set(['名詞']));
    const { buf } = await download(page, '#fcsv');
    expect(buf.toString('utf8').slice(1).split('\r\n')[0]).toBe('使用した品詞：名詞だけ（名詞）');
    // KWICは品詞に関係なく探せる（動詞の「始める」）
    await page.click('#b-kwic'); await page.selectOption('#kvar', ''); await page.fill('#kw', '始める'); await page.click('#krun');
    await expect(page.locator('#kinfo')).toContainText(/「始める」：[\d,]+件/);
    await expect(page.locator('#kinfo')).not.toContainText('文字列として');
    // 最後の1つは外せない
    await page.locator('#posBox input[value="名詞"]').uncheck({ force: true }).catch(() => {});
    await expect(page.locator('#posBox input[value="名詞"]')).toBeChecked();
    await expect(page.locator('#posMsg')).toContainText('少なくとも1つ');
    // 1つずつ足す：動詞を加える
    await page.locator('#posBox input[value="動詞"]').check();
    await expect(page.locator('[data-posnote="freq"]')).toHaveText('使用した品詞：名詞・動詞');
    // 「すべて」で前と同じ結果に戻る
    await page.click('[data-preset="all"]');
    const back = await snap();
    expect(back.facts).toBe(before.facts);
    expect(back.freq).toBe(before.freq);
    expect(back.comp).toBe(before.comp);
    expect(back.ca).toBe(before.ca);
    expect(back.net).toBe(before.net);
  });

  test('コンソールにエラーがなく、自分のサイト以外へ通信していない', async () => {
    expect(log.errors).toEqual([]);
    expect(log.foreign).toEqual([]);
    expect(log.requests).toBeGreaterThan(10);
  });
});

test('ダークモードと幅375px（スマホ）で崩れない', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 800 }, colorScheme: 'dark', deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const log = watch(page, baseURL);
  await page.goto('index.html');
  await page.screenshot({ path: path.join(SHOTS, 'm00_before.png'), fullPage: true });
  await loadAndRun(page, DATA[200].file);
  for (const t of TABS) {
    await page.click('#b-' + t);
    await page.waitForTimeout(200);
    // 横にはみ出していない（表と図は枠の中で横スクロール）
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, t + ' で横にはみ出し').toBeLessThanOrEqual(0);
    await page.locator('#t-' + t).screenshot({ path: path.join(SHOTS, `m_${t}.png`) });
  }
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(11, 22, 34)');
  await page.screenshot({ path: path.join(SHOTS, 'm00_top.png') });
  expect(log.errors).toEqual([]);
  await ctx.close();
});

test('見出しが違うCSVでも動く（IDの列がなければExcelの行番号）', async ({ page }) => {
  await page.goto('index.html');
  await page.setInputFiles('#file', DATA.csv.file);
  await expect(page.locator('#textCol')).toHaveValue('テキスト');
  await page.click('#run');
  await expect(page.locator('#status')).toHaveText(/準備ができました/, { timeout: 120_000 });
  await page.click('#b-comp');
  await expect(page.locator('#pv1')).toHaveValue('グループ');
  await expect(page.locator('#pv2')).toHaveValue('');
  await page.click('#b-kwic');
  await page.fill('#kw', '起業'); await page.click('#krun');
  await expect(page.locator('#kidh')).toHaveText('Excelの行');
  await expect(page.locator('#kbody tr').first().locator('td').first()).toHaveText(/^\d+$/);
});

test('辞書がサーバー側で展開されて届いても動く（GitHub Pagesの .gz 配信の再現）', async ({ page }) => {
  test.skip(!!process.env.BASE_URL, 'ローカルのみ');
  const log = watch(page, 'http://127.0.0.1:8766/');
  await page.goto('http://127.0.0.1:8766/index.html');
  await loadAndRun(page, DATA[200].file);
  expect(await page.locator('#fbody tr').count()).toBeGreaterThan(50);
  expect(log.errors).toEqual([]);
});

test('1000件・約500万字でも止まらずに完走する', async ({ page, baseURL }) => {
  test.setTimeout(600_000);
  const log = watch(page, baseURL);
  await page.goto('index.html');
  const t0 = Date.now();
  await loadAndRun(page, DATA[1000].file, 540_000);
  const sec = (Date.now() - t0) / 1000;
  console.log(`  1000件（${DATA[1000].chars.toLocaleString()}文字）: ${sec.toFixed(1)}秒`);
  expect(DATA[1000].chars).toBeGreaterThan(4_500_000);
  for (const t of ['comp', 'char', 'net', 'ca']) {
    const t1 = Date.now();
    await page.click('#b-' + t);
    await page.waitForTimeout(100);
    console.log(`  ${t}タブ: ${Date.now() - t1}ms`);
  }
  await page.click('#b-net');
  await expect(page.locator('#nfig svg')).toBeVisible();
  await page.click('#b-ca');
  await expect(page.locator('#afig svg')).toBeVisible();
  expect(log.errors).toEqual([]);
});
