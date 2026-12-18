import { test, expect } from '@playwright/test';

// End-to-end tests for the global Cyrus feed and relay DMs over a real MQTT broker.
// Run manually:
//   mosquitto -c tests/mosquitto.conf
//   VITE_RELAY_BROKERS=ws://127.0.0.1:9001/mqtt npx vite build --outDir /tmp/dist-broker
//   npx vite preview --outDir /tmp/dist-broker --port 4174
//   RELAY_TEST_URL=http://localhost:4174 npx playwright test tests/global-feed.spec.mjs
const BASE = process.env.RELAY_TEST_URL || '';

async function start(browser, name) {
  const context = await browser.newContext({ baseURL: BASE, viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => console.log(`PAGEERROR ${name}: ${error.message}`));
  await page.goto('/');
  await page.getByLabel('نام نمایشی').fill(name);
  await page.getByRole('button', { name: 'ورود به پاسارگاد' }).click();
  await expect(page.getByRole('button', { name: 'شبکه مش', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'کورش بزرگ', exact: true }).click();
  await expect(page.getByText('فید جهانی فعال — متصل به رله‌ها')).toBeVisible({ timeout: 30_000 });
  return { context, page };
}

async function publishReel(page, caption) {
  await page.getByRole('button', { name: 'انتشار جدید' }).click();
  const save = page.getByRole('button', { name: 'ذخیره پیج' });
  await page.getByLabel('فایل انتشار').or(save).first().waitFor();
  if (await save.isVisible()) {
    const username = page.getByPlaceholder('my.page');
    if (!await username.inputValue()) await username.fill(`page${Date.now() % 100000}`);
    await save.click();
  }
  await page.getByLabel('فایل انتشار').setInputFiles('public/reels/persepolis.mp4');
  await page.getByPlaceholder('چیزی دربارهٔ این لحظه بنویسید').fill(caption);
  await page.getByRole('dialog', { name: 'انتشار در کورش بزرگ' }).getByRole('button', { name: 'انتشار ریلز' }).click();
  await expect(page.getByRole('button', { name: `پخش ${caption}` })).toBeVisible();
  await page.getByRole('navigation', { name: 'بخش‌های کورش بزرگ' }).getByRole('button', { name: 'خانه', exact: true }).click();
}

test.describe('global Cyrus feed over public relays', () => {
  test.skip(!BASE, 'requires RELAY_TEST_URL pointing to a build with VITE_RELAY_BROKERS');

  test('every user sees other users reels with likes, comments and profile blocking', async ({ browser }) => {
    test.setTimeout(400_000);
    const a = await start(browser, 'گلناز');
    const b = await start(browser, 'دانا');
    const c = await start(browser, 'سپهر');
    const caption = `ریلز جهانی ${Date.now() % 100000}`;
    try {
      await publishReel(a.page, caption);
      // A reel posted by A shows up in B's and C's feeds without any pairing.
      await expect(b.page.getByRole('button', { name: `پخش ${caption}` })).toBeVisible({ timeout: 60_000 });
      await expect(c.page.getByRole('button', { name: `پخش ${caption}` })).toBeVisible({ timeout: 60_000 });

      // B likes and comments; the creator and C see both.
      const likeOnB = b.page.getByRole('button', { name: `پسندیدن ${caption}`, exact: true });
      await likeOnB.click();
      await expect(likeOnB).toHaveAttribute('aria-pressed', 'true');
      await expect(a.page.getByRole('button', { name: `پسندیدن ${caption}`, exact: true })).toHaveText('۱', { timeout: 60_000 });
      await expect(c.page.getByRole('button', { name: `پسندیدن ${caption}`, exact: true })).toHaveText('۱', { timeout: 60_000 });

      await b.page.getByRole('button', { name: `کامنت‌های ${caption}`, exact: true }).click();
      await b.page.getByLabel('نوشتن کامنت').fill('از رله‌های عمومی دیدم!');
      await b.page.getByRole('button', { name: 'ارسال کامنت' }).click();
      const aComments = a.page.getByRole('dialog', { name: 'کامنت‌ها', exact: true });
      await a.page.getByRole('button', { name: `کامنت‌های ${caption}`, exact: true }).click();
      await expect(aComments.getByText('از رله‌های عمومی دیدم!', { exact: true })).toBeVisible({ timeout: 60_000 });
      await a.page.getByRole('button', { name: 'بستن کامنت‌ها' }).click();
      await b.page.getByRole('button', { name: 'بستن کامنت‌ها' }).click();

      // Play the reel on B through relay/cloud media fetch.
      await b.page.getByRole('button', { name: `پخش ${caption}` }).click();
      await b.page.waitForFunction(() => document.querySelector('dialog video, .cyrus-theater video')?.readyState >= 2, null, { timeout: 120_000 });
      await b.page.getByRole('button', { name: 'بستن نمایش', exact: true }).click();

      // A blocks B from B's profile: A no longer sees B's posts.
      const bCaption = `ریلز دانا ${Date.now() % 100000}`;
      await publishReel(b.page, bCaption);
      await expect(a.page.getByRole('button', { name: `پخش ${bCaption}` })).toBeVisible({ timeout: 60_000 });
      await a.page.getByRole('button', { name: `پخش ${bCaption}` }).click();
      await a.page.locator('.cyrus-stage-author').click();
      await a.page.getByRole('button', { name: 'مسدود کردن', exact: true }).click();
      await expect(a.page.getByRole('button', { name: `پخش ${bCaption}` })).toHaveCount(0, { timeout: 15_000 });
      // C still sees B (blocking is per-device, moderation for all is owner-only).
      await expect(c.page.getByRole('button', { name: `پخش ${bCaption}` })).toBeVisible({ timeout: 30_000 });
    } finally {
      await Promise.all([a.context.close(), b.context.close(), c.context.close()]);
    }
  });

  test('delivers a direct message to an online contact through the relay', async ({ browser }) => {
    test.setTimeout(120_000);
    const a = await browser.newContext({ baseURL: BASE, viewport: { width: 1360, height: 900 } });
    const b = await browser.newContext({ baseURL: BASE, viewport: { width: 1360, height: 900 } });
    const pageA = await a.newPage();
    const pageB = await b.newPage();
    try {
      for (const page of [pageA, pageB]) {
        await page.goto('/');
        await page.getByLabel('نام نمایشی').fill(page === pageA ? 'آذر' : 'بهرام');
        await page.getByRole('button', { name: 'ورود به پاسارگاد' }).click();
        await expect(page.getByRole('button', { name: 'شبکه مش', exact: true })).toBeVisible();
      }
      await pageA.waitForTimeout(4000);
      await pageB.getByRole('button', { name: 'پروفایل و لینک دعوت', exact: true }).click();
      const url = (await pageB.locator('.selectable').filter({ hasText: /\?u=/ }).first().textContent()).trim();
      await pageB.getByRole('button', { name: 'بستن', exact: true }).click();
      await pageA.getByRole('button', { name: 'منو', exact: true }).click();
      await pageA.getByRole('button', { name: /مخاطبین \/ افزودن/ }).click();
      await pageA.getByPlaceholder('https://.../?u=...').fill(url);
      await pageA.getByRole('button', { name: 'افزودن به مخاطبان' }).click();
      await pageA.locator('aside').getByText('بهرام', { exact: true }).click();
      const text = `پیام رله ${Date.now() % 100000}`;
      await pageA.getByPlaceholder('پیام…', { exact: true }).fill(text);
      await pageA.getByRole('button', { name: 'ارسال پیام', exact: true }).click();
      await expect(pageB.locator('aside').getByText(text, { exact: true })).toBeVisible({ timeout: 60_000 });
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  });
});

test.describe('cloud inbox over the Cloudflare Worker', () => {
  test.skip(!BASE || !process.env.CLOUD_TEST_URL, 'requires CLOUD_TEST_URL (wrangler dev) and RELAY_TEST_URL');
  test('keeps a DM for an offline contact and delivers it when they come back', async ({ browser }) => {
    test.setTimeout(180_000);
    const cloud = process.env.CLOUD_TEST_URL;
    const open = async (context, name) => {
      const page = await context.newPage();
      await page.goto('/');
      await page.getByLabel('نام نمایشی').fill(name);
      await page.getByRole('button', { name: 'ورود به پاسارگاد' }).click();
      await expect(page.getByRole('button', { name: 'شبکه مش', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'منو', exact: true }).click();
      await page.getByRole('button', { name: 'تنظیمات', exact: true }).click();
      await page.getByRole('button', { name: 'اعلان‌ها', exact: true }).click();
      await page.getByPlaceholder(/https:\/\/.*workers\.dev/).fill(cloud);
      await page.getByRole('button', { name: 'بستن تنظیمات' }).click();
      return page;
    };
    const a = await browser.newContext({ baseURL: BASE, viewport: { width: 1360, height: 900 } });
    const b = await browser.newContext({ baseURL: BASE, viewport: { width: 1360, height: 900 } });
    try {
      const pageA = await open(a, 'آذر');
      let pageB = await open(b, 'بهرام');
      await pageB.getByRole('button', { name: 'پروفایل و لینک دعوت', exact: true }).click();
      const url = (await pageB.locator('.selectable').filter({ hasText: /\?u=/ }).first().textContent()).trim();
      await pageB.getByRole('button', { name: 'بستن', exact: true }).click();
      await pageA.getByRole('button', { name: 'منو', exact: true }).click();
      await pageA.getByRole('button', { name: /مخاطبین \/ افزودن/ }).click();
      await pageA.getByPlaceholder('https://.../?u=...').fill(url);
      await pageA.getByRole('button', { name: 'افزودن به مخاطبان' }).click();
      await pageB.close(); // contact goes offline (app closed)
      await pageA.waitForTimeout(1500);
      await pageA.locator('aside').getByText('بهرام', { exact: true }).click();
      const text = `پیام آفلاین ابری ${Date.now() % 100000}`;
      await pageA.getByPlaceholder('پیام…', { exact: true }).fill(text);
      await pageA.getByRole('button', { name: 'ارسال پیام', exact: true }).click();
      await pageA.waitForTimeout(5000); // worker stores the sealed envelope
      await pageA.close(); // nobody online: only the cloud inbox can deliver
      pageB = await b.newPage();
      await pageB.goto('/');
      await expect(pageB.locator('aside').getByText(text, { exact: true })).toBeVisible({ timeout: 30_000 });
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  });
});
