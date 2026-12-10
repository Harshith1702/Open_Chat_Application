const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './tests', testMatch: '*.spec.js', timeout: 30000, workers: 1,
  use: { channel: 'msedge', baseURL: 'http://127.0.0.1:4175', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: { command: 'node rtrpServer.js', port: 4175, env: { PORT: '4175' }, reuseExistingServer: false },
  reporter: 'list'
});
