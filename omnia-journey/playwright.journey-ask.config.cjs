const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./tests",
  testMatch: "journey-ask.spec.cjs",
  workers: 1,
  timeout: 45_000,
  use: {
    channel: "chrome",
    baseURL: "http://127.0.0.1:4317",
    viewport: { width: 1380, height: 960 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run review:showroom",
    url: "http://127.0.0.1:4317/walkthrough",
    reuseExistingServer: true,
    timeout: 40_000,
  },
});
