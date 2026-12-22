/**
 * Runs the app as the Android APK would (see helpers/android.mjs).
 */
import { test, expect } from '@playwright/test';
import { androidPage, back, calls, httpCalls, onboard, openSettingsTab, PNG } from './helpers/android.mjs';

test('permission, keep-alive, and Android back goes one step at a time', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await expect.poll(async () => (await calls(page, 'startKeepAlive')).length).toBeGreaterThan(0);
  expect((await calls(page, 'requestNotificationPermission')).length).toBeGreaterThan(0);
  expect((await calls(page, 'requestBatteryExemption')).length).toBe(1);

  await page.locator('aside').getByText('دستیار هوشمند').first().click();
  await expect(page.getByRole('button', { name: 'بازگشت به فهرست گفتگوها' })).toBeVisible();
  await back(page);
  await expect(page.getByRole('button', { name: 'بازگشت به فهرست گفتگوها' })).toHaveCount(0);

  await page.getByRole('button', { name: 'مسیر تلگرام', exact: true }).click();
  await page.getByRole('button', { name: 'کانفیگ و ۶۰۰ کانال' }).click();
  await back(page);
  await expect(page.locator('.shield-tab.is-active')).toHaveText('مسیرهای تلگرام و رله');
  await back(page);
  await expect(page.locator('.shield-page')).toHaveCount(0);
  expect((await calls(page, 'moveToBackground')).length).toBe(0);
  await back(page);
  await expect.poll(async () => (await calls(page, 'moveToBackground')).length).toBe(1);
  await expect(page.locator('aside').getByText('دستیار هوشمند').first()).toBeVisible();
});

test('bot media both ways, Rubika send with a wrong Chat ID, and background notification', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await openSettingsTab(page, 'ربات‌ها');
  await page.getByLabel('توکن ربات چت بات تلگرام').fill('123456:TELEGRAMTOKEN');
  await page.getByLabel('توکن ربات چت بات روبیکا').fill('RUBIKATOKEN123456');
  await page.getByLabel('Chat ID چت بات روبیکا').fill('09120000000');
  await back(page);

  // App goes to background, then a Telegram photo arrives and is announced.
  await page.evaluate(() => {
    window.__emit('appState', { active: false });
    window.__state.telegramUpdates.push({ update_id: 10, message: { message_id: 1, date: Math.floor(Date.now() / 1000), chat: { id: 42 }, from: { first_name: 'سارا' }, photo: [{ file_id: 'p1', file_size: 70 }], caption: 'عکس از تلگرام' } });
    window.__state.rubikaUpdates.push({ type: 'NewMessage', chat_id: 'b0RUBIKACHAT12345', new_message: { message_id: '9', text: 'سلام از روبیکا', time: String(Math.floor(Date.now() / 1000)), sender_type: 'User' } });
    window.__emit('tick');
  });
  // The service ticks every 25 s on a real phone; tick faster here.
  await expect.poll(async () => {
    await page.evaluate(() => window.__emit('tick'));
    return (await calls(page, 'showNotification')).map((c) => c.options.title);
  }, { timeout: 20_000 }).toEqual(expect.arrayContaining(['چت بات تلگرام', 'چت بات روبیکا']));
  expect((await httpCalls(page, 'api.telegram.org/file/')).length).toBe(1);
  await page.evaluate(() => window.__emit('appState', { active: true }));

  await page.locator('aside').getByText('چت بات تلگرام').first().click();
  await expect(page.getByRole('main').getByText('عکس از تلگرام').first()).toBeVisible();
  await expect(page.getByRole('main').locator('img[src^="data:image"]').first()).toBeVisible();
  await page.locator('input[type="file"]').nth(1).setInputFiles({ name: 'doc.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  await page.getByRole('button', { name: 'ارسال پیام' }).click();
  await expect.poll(async () => (await httpCalls(page, '/sendDocument')).length).toBe(1);
  const upload = (await httpCalls(page, '/sendDocument'))[0];
  expect(upload.multipart.find((p) => p.name === 'document').fileName).toBe('doc.pdf');
  await back(page);

  // Rubika: the phone number typed as Chat ID is replaced by the chat that wrote to the bot.
  await page.locator('aside').getByText('چت بات روبیکا').first().click();
  await expect(page.getByRole('main').getByText('سلام از روبیکا').first()).toBeVisible();
  await page.locator('input[type="file"]').nth(0).setInputFiles({ name: 'pic.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
  await page.getByRole('button', { name: 'ارسال پیام' }).click();
  await expect.poll(async () => (await httpCalls(page, '/sendFile')).length).toBe(1);
  const sent = JSON.parse((await httpCalls(page, '/sendFile'))[0].body);
  expect(sent).toMatchObject({ chat_id: 'b0RUBIKACHAT12345', file_id: 'FILE-77' });
});

test('AI chat answers through OpenRouter with the free model', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await openSettingsTab(page, 'ربات‌ها');
  await page.getByLabel('کلید API OpenRouter').fill('sk-or-v1-test');
  await back(page);
  await page.locator('aside').getByText('دستیار هوشمند').first().click();
  await page.locator('textarea').last().fill('سلام');
  await page.getByRole('button', { name: 'ارسال پیام' }).click();
  await expect(page.getByRole('main').getByText('پاسخ هوش مصنوعی آزمایشی').first()).toBeVisible();
  const request = (await httpCalls(page, 'chat/completions'))[0];
  expect(request.headers.authorization).toBe('Bearer sk-or-v1-test');
  expect(JSON.parse(request.body).model).toBe('openrouter/free');
});

test('channel added without VPN is read on the phone through Google fronting', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await page.getByRole('button', { name: 'Connect', exact: true }).last().click();
  await page.getByLabel('افزودن کانال عمومی').fill('@testchan');
  await page.getByRole('button', { name: 'افزودن به پاسارگاد' }).click();
  await page.locator('aside').getByText('کانال آزمایشی').first().click();
  await expect(page.getByRole('main').getByText('سلام از مسیر بدون فیلتر').first()).toBeVisible();
});

test('update dialog appears only for a newer release and stays closed after dismiss', async ({ page, context }) => {
  await androidPage(page, context, { versionCode: 60, latestRelease: 61 });
  await onboard(page);
  await expect(page.getByRole('dialog')).toContainText('نسخهٔ 61');
  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('aside').getByText('دستیار هوشمند').first()).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('no update dialog when the installed build is current', async ({ page, context }) => {
  await androidPage(page, context, { versionCode: 61, latestRelease: 61 });
  await onboard(page);
  await page.waitForTimeout(800);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('routes and configs page is styled and fits a small phone screen', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await page.setViewportSize({ width: 360, height: 700 });
  await page.getByRole('button', { name: 'مسیر تلگرام', exact: true }).click();
  for (const tab of ['مسیرهای تلگرام و رله', 'کانفیگ و ۶۰۰ کانال']) {
    await page.getByRole('button', { name: tab }).click();
    await expect(page.locator('.shield-tabs')).toHaveCSS('display', 'flex');
    const overflow = await page.locator('.shield-page').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
  // Downloads use the phone's Downloads folder, because WebView ignores <a download>.
  await page.getByLabel('لینک‌های کانفیگ').fill('trojan://secret@example.com:443?security=tls#T');
  await page.getByRole('button', { name: 'دانلود JSON' }).click();
  await expect.poll(async () => (await calls(page, 'saveFile')).map((c) => c.options.fileName)).toContain('pasargad-xray-config.json');
});
