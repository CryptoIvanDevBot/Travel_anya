import {test, expect} from '@playwright/test';

test.use({serviceWorkers:'allow'});

test('manifest и офлайн-страница в Chromium',async({page,context})=>{
  await page.goto('/');
  const manifest=await page.request.get('/manifest.json');
  expect(manifest.ok()).toBe(true);
  expect((await manifest.json()).display).toBe('standalone');
  await expect.poll(()=>page.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration()))).toBeTruthy();
  await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBeTruthy();
  await context.setOffline(true);
  await page.goto('/settings');
  await expect(page.getByRole('heading',{name:'Нет подключения'})).toBeVisible();
});
