// ブラウザでの一連の動作テスト。
//   npm test                       … ローカルのサーバーで確認
//   BASE_URL=https://... npm run test:prod … 公開したURLで確認
const { defineConfig } = require('@playwright/test');

const BASE_URL = process.env.BASE_URL;
module.exports = defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL || 'http://127.0.0.1:8765/',
    // 手元のGoogle Chromeを使う（PW_CHANNEL で変更可。空にすると Playwright 同梱の Chromium）
    channel: process.env.PW_CHANNEL ?? 'chrome',
    acceptDownloads: true,
    actionTimeout: 20_000,
  },
  webServer: BASE_URL ? undefined : [
    { command: 'node tests/server.js 8765', url: 'http://127.0.0.1:8765/index.html', reuseExistingServer: true },
    { command: 'node tests/server.js 8766 gzip', url: 'http://127.0.0.1:8766/index.html', reuseExistingServer: true },
  ],
});
