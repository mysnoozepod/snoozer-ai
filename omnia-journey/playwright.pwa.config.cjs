const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./tests",
  testMatch: ["snooze-control-pwa.spec.cjs"],
  timeout: 60_000,
  workers: 1,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:4174", channel: "chrome", trace: "retain-on-failure" },
  webServer: {
    command: "node tests/support/pwa-preview.cjs",
    url: "http://127.0.0.1:4174/",
    timeout: 30_000,
    reuseExistingServer: false,
  },
});
