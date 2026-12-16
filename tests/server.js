/* テスト用の小さな静的サーバー（依存なし）。
   node tests/server.js 8765         … .gz をそのまま送る（普通のサーバー）
   node tests/server.js 8766 gzip    … .gz に Content-Encoding: gzip を付け、ブラウザに展開させる
                                       （GitHub Pages などが展開済みで渡してくる場合の再現） */
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const port = +process.argv[2] || 8765;
const gzipMode = process.argv[3] === 'gzip';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.gz': 'application/gzip', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(root, p);
  if (!file.startsWith(root) || /node_modules|[\\/]\.git[\\/]|[\\/]tests[\\/]\.tmp/.test(file)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(file);
    const h = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' };
    if (gzipMode && ext === '.gz') { h['Content-Type'] = 'application/octet-stream'; h['Content-Encoding'] = 'gzip'; }
    res.writeHead(200, h);
    res.end(data);
  });
}).listen(port, '127.0.0.1', () => console.log(`serving ${root} on http://127.0.0.1:${port}/${gzipMode ? ' (gzip encoding)' : ''}`));
