import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir:'./tests',
  workers:1,
  timeout:60000,
  use:{
    actionTimeout: 8000,
    serviceWorkers: "block",
    baseURL:process.env.ONA_TEST_URL??'http://127.0.0.1:18081',
    launchOptions:process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:undefined,
    trace:'retain-on-failure',
  },
});
