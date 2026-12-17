import { test, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { appendFile, copyFile, mkdtemp, readFile, rm, truncate, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function start(browser, name, baseURL) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1360, height: 900 } });
  await context.routeWebSocket(/^wss:/, (route) => route.close());
  const page = await context.newPage();
  await page.goto('/');
  await page.getByLabel('نام نمایشی').fill(name);
  await page.getByRole('button', { name: 'ورود به پاسارگاد' }).click();
  await expect(page.getByRole('button', { name: 'شبکه مش', exact: true })).toBeVisible();
  return { context, page };
}

function meshDialog(page) { return page.getByRole('dialog', { name: 'شبکهٔ مش' }); }

async function showMesh(page) {
  const dialog = meshDialog(page);
  if (!await dialog.isVisible()) await page.getByRole('button', { name: 'شبکه مش', exact: true }).click();
  return dialog;
}

async function meshOnly(page) {
  const dialog = await showMesh(page);
  await dialog.getByRole('checkbox', { name: /فقط شبکهٔ محلی/ }).check();
}

async function pair(a, b) {
  const d1 = await showMesh(a);
  const d2 = await showMesh(b);
  await d1.getByRole('button', { name: 'ساخت کد اتصال' }).click();
  await expect(d1.getByText('کد دعوت محلی', { exact: true })).toBeVisible({ timeout: 18_000 });
  await expect(d1.getByLabel('کد ساخته‌شده')).toHaveValue(/^PGM1\./, { timeout: 18_000 });
  const offer = await d1.getByLabel('کد ساخته‌شده').inputValue();
  await d2.getByLabel('کد دعوت یا پاسخ دستگاه دیگر').fill(offer);
  await d2.getByRole('button', { name: 'ثبت کد' }).click();
  await expect(d2.getByLabel('کد ساخته‌شده')).toHaveValue(/^PGM1\./, { timeout: 18_000 });
  await d1.getByLabel('کد دعوت یا پاسخ دستگاه دیگر').fill(await d2.getByLabel('کد ساخته‌شده').inputValue());
  await d1.getByRole('button', { name: 'ثبت کد' }).click();
}

async function addReceiver(a, b) {
  await b.getByRole('button', { name: 'پروفایل و لینک دعوت', exact: true }).click();
  const url = await b.locator('.selectable').filter({ hasText: /\?u=/ }).first().textContent();
  await b.getByRole('button', { name: 'بستن', exact: true }).click();
  await a.getByRole('button', { name: 'منو', exact: true }).click();
  await a.getByRole('button', { name: /مخاطبین \/ افزودن/ }).click();
  await a.getByPlaceholder('https://.../?u=...').fill(url.trim());
  await a.getByRole('button', { name: 'افزودن به مخاطبان' }).click();
}

test('routes a sealed message and a large attachment through a carrier while offline', async ({ browser, baseURL }) => {
  const a = await start(browser, 'آذر', baseURL);
  const b = await start(browser, 'بهرام', baseURL);
  const c = await start(browser, 'چیستا', baseURL);
  try {
    await addReceiver(a.page, c.page);
    // Block application network traffic without disabling the local interfaces that ICE needs.
    for (const client of [a, b, c]) { await meshOnly(client.page); await client.context.route(/^https?:/, (route) => route.abort()); }
    await pair(a.page, b.page);
    await expect(meshDialog(a.page).getByText('۱ دستگاه متصل', { exact: true })).toBeVisible({ timeout: 26_000 });
    await meshDialog(a.page).getByRole('button', { name: 'بستن شبکه مش' }).click();
    await a.page.getByPlaceholder('پیام…', { exact: true }).fill('پیام آفلاین پس از دو گام');
    await a.page.getByRole('button', { name: 'ارسال پیام', exact: true }).click();
    await a.page.getByRole('button', { name: 'پیوست عکس یا فایل' }).click();
    const bytes = randomBytes(2 * 1024 * 1024 + 123);
    await a.page.locator('main input[type=file]:not([accept])').setInputFiles({ name: 'offline-check.bin', mimeType: 'application/octet-stream', buffer: bytes });
    await expect(a.page.getByText('ارسال از شبکهٔ محلی', { exact: false })).toBeVisible();
    await a.page.getByRole('button', { name: 'ارسال پیام', exact: true }).click();
    await expect.poll(() => b.page.evaluate(async () => {
      const req = indexedDB.open('pasargad-mesh-1');
      const db = await new Promise((resolve) => { req.onsuccess = () => resolve(req.result); });
      if (!db.objectStoreNames.contains('meta')) { db.close(); return false; }
      const result = db.transaction('meta').objectStore('meta').getAll();
      const rows = await new Promise((resolve) => { result.onsuccess = () => resolve(result.result); });
      db.close();
      return rows.some((r) => r.kind === 'asset' && r.bytes > 2 * 1024 * 1024) && rows.filter((r) => r.kind === 'envelope').length >= 2;
    }), { timeout: 24_000 }).toBe(true);
    await meshDialog(b.page).getByRole('button', { name: 'قطع اتصال آذر', exact: true }).click();
    await pair(b.page, c.page);
    await expect(meshDialog(c.page).getByText('۱ دستگاه متصل', { exact: true })).toBeVisible({ timeout: 24_000 });
    await expect(c.page.locator('aside').getByText('آذر', { exact: true })).toBeVisible({ timeout: 24_000 });
    await meshDialog(c.page).getByRole('button', { name: 'بستن شبکه مش' }).click();
    await c.page.locator('aside').getByText('آذر', { exact: true }).click();
    await expect(c.page.locator('main').getByText('پیام آفلاین پس از دو گام', { exact: true })).toBeVisible();
    const downloadButton = c.page.locator('main').getByRole('button', { name: /offline-check.bin/ });
    await expect(downloadButton).toBeVisible();
    await expect.poll(() => c.page.evaluate(async () => {
      const req = indexedDB.open('pasargad-mesh-1');
      const db = await new Promise((resolve) => { req.onsuccess = () => resolve(req.result); });
      const result = db.transaction('meta').objectStore('meta').getAll();
      const rows = await new Promise((resolve) => { result.onsuccess = () => resolve(result.result); });
      db.close();
      return rows.some((r) => r.kind === 'asset');
    }), { timeout: 24_000 }).toBe(true);
    const download = c.page.waitForEvent('download');
    await downloadButton.click();
    const file = await download;
    expect(await readFile(await file.path())).toEqual(bytes);
    await meshDialog(b.page).getByRole('button', { name: 'قطع اتصال چیستا', exact: true }).click();
    await pair(b.page, a.page);
    await expect(meshDialog(a.page).getByText('۱ دستگاه متصل', { exact: true })).toBeVisible({ timeout: 24_000 });
    await meshDialog(a.page).getByRole('button', { name: 'بستن شبکه مش' }).click();
    await expect(a.page.locator('main [title="تحویل داده شد"]')).toHaveCount(2, { timeout: 24_000 });
  } finally { await Promise.all([a.context.close(), b.context.close(), c.context.close()]); }
});

test('publishes a page photo, Reels and Stories, and syncs likes and comments', async ({ browser, baseURL }) => {
  const a = await start(browser, 'گلناز', baseURL);
  const b = await start(browser, 'دانا', baseURL);
  try {
    await meshOnly(a.page); await meshOnly(b.page); await pair(a.page, b.page);
    await expect(meshDialog(b.page).getByText('۱ دستگاه متصل', { exact: true })).toBeVisible({ timeout: 24_000 });
    for (const client of [a, b]) {
      await meshDialog(client.page).getByRole('button', { name: 'بستن شبکه مش' }).click();
      await client.page.getByRole('button', { name: 'کورش بزرگ', exact: true }).click();
    }
    await a.page.getByRole('button', { name: 'انتشار جدید' }).click();
    await a.page.getByLabel('بارگذاری عکس پروفایل پیج').setInputFiles('public/images/damavand.jpg');
    await expect(a.page.locator('.cyrus-edit-avatar img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
    await a.page.getByPlaceholder('my.page').fill('golnaz.page');
    await a.page.getByPlaceholder('دربارهٔ پیج خود بنویسید').fill('چند قاب از سفر');
    await a.page.getByRole('button', { name: 'ذخیره پیج' }).click();
    await a.page.getByLabel('فایل انتشار').setInputFiles('public/reels/persepolis.mp4');
    await a.page.getByPlaceholder('چیزی دربارهٔ این لحظه بنویسید').fill('ریلز آزمایشی پاسارگاد');
    await a.page.getByRole('dialog', { name: 'انتشار در کورش بزرگ' }).getByRole('button', { name: 'انتشار ریلز' }).click();
    await expect(a.page.getByRole('button', { name: 'پخش ریلز آزمایشی پاسارگاد' })).toBeVisible();
    await b.page.getByRole('button', { name: 'پخش ریلز آزمایشی پاسارگاد' }).click({ timeout: 24_000 });
    await b.page.waitForFunction(() => document.querySelector('dialog video, .cyrus-theater video')?.readyState >= 2, null, { timeout: 24_000 });
    await expect(b.page.locator('.cyrus-stage-author img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
    await b.page.getByRole('button', { name: 'پسندیدن', exact: true }).click();
    await expect(b.page.getByRole('button', { name: 'پسندیدن', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const aLike = a.page.getByRole('button', { name: 'پسندیدن ریلز آزمایشی پاسارگاد', exact: true });
    await expect(aLike).toHaveText('۱', { timeout: 24_000 });
    await b.page.getByRole('button', { name: 'کامنت‌ها', exact: true }).click();
    await b.page.getByLabel('نوشتن کامنت').fill('چه قاب زیبایی!');
    await b.page.getByRole('button', { name: 'ارسال کامنت' }).click();
    const bComments = b.page.getByRole('dialog', { name: 'کامنت‌ها', exact: true });
    await expect(bComments.getByText('چه قاب زیبایی!', { exact: true })).toBeVisible();
    await a.page.getByRole('button', { name: 'کامنت‌های ریلز آزمایشی پاسارگاد', exact: true }).click();
    const aComments = a.page.getByRole('dialog', { name: 'کامنت‌ها', exact: true });
    await expect(aComments.getByText('چه قاب زیبایی!', { exact: true })).toBeVisible({ timeout: 24_000 });
    await expect(aComments.getByText('دانا', { exact: true })).toBeVisible();
    await bComments.getByRole('button', { name: 'حذف کامنت خودم' }).click();
    await expect(aComments.getByText('چه قاب زیبایی!', { exact: true })).toHaveCount(0, { timeout: 24_000 });
    await a.page.getByRole('button', { name: 'بستن کامنت‌ها' }).click();
    await b.page.getByRole('button', { name: 'بستن کامنت‌ها' }).click();
    await b.page.getByRole('button', { name: 'پسندیدن', exact: true }).click();
    await expect(aLike).toHaveText('۰', { timeout: 24_000 });
    await b.page.getByRole('button', { name: 'بستن نمایش', exact: true }).click();
    await a.page.getByRole('button', { name: 'استوری', exact: true }).click();
    await a.page.getByLabel('فایل انتشار').setInputFiles('public/images/garden.jpg');
    await a.page.getByRole('dialog', { name: 'انتشار در کورش بزرگ' }).getByRole('button', { name: 'انتشار استوری', exact: true }).click();
    await expect(a.page.getByRole('button', { name: 'گلناز', exact: true })).toBeVisible();
    await a.page.getByRole('button', { name: 'گلناز', exact: true }).click();
    await expect(a.page.getByRole('dialog', { name: 'نمایش استوری' })).toBeVisible();
  } finally { await Promise.all([a.context.close(), b.context.close()]); }
});

test('prepares large videos locally and keeps the photo readable after its source disappears', async ({ browser, baseURL }) => {
  test.setTimeout(140_000);
  const directory = await mkdtemp(join(tmpdir(), 'pasargad-cyrus-'));
  const video = join(directory, 'large.mp4');
  const photo = join(directory, 'travel-photo.jpg');
  const devFile = await readFile('public/reels/persepolis.mp4');
  const box = Buffer.alloc(8);
  const padding = 108 * 1024 * 1024;
  box.writeUInt32BE(padding, 0);
  box.write('free', 4);
  await copyFile('public/reels/persepolis.mp4', video);
  await appendFile(video, box);
  await truncate(video, devFile.length + padding);
  await copyFile('public/images/garden.jpg', photo);
  const { context, page } = await start(browser, 'هما', baseURL);
  try {
    await page.getByRole('button', { name: 'کورش بزرگ', exact: true }).click();
    await page.getByRole('button', { name: 'انتشار جدید' }).click();
    await page.getByPlaceholder('my.page').fill('homa.page');
    await page.getByRole('button', { name: 'ذخیره پیج' }).click();
    await page.getByLabel('فایل انتشار').setInputFiles(video);
    await expect(page.getByRole('status').filter({ hasText: /کاهش یافت/ })).toBeVisible({ timeout: 95_000 });
    await unlink(video);
    await page.getByPlaceholder('چیزی دربارهٔ این لحظه بنویسید').fill('ویدیوی حجیم آماده شد');
    await page.getByRole('dialog', { name: 'انتشار در کورش بزرگ' }).getByRole('button', { name: 'انتشار ریلز', exact: true }).click();
    await expect(page.getByRole('button', { name: 'پخش ویدیوی حجیم آماده شد', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'استوری', exact: true }).click();
    await page.getByLabel('فایل انتشار').setInputFiles(photo);
    await expect(page.getByAltText('پیش‌نمایش انتشار')).toBeVisible();
    await unlink(photo);
    await page.getByRole('dialog', { name: 'انتشار در کورش بزرگ' }).getByRole('button', { name: 'انتشار استوری', exact: true }).click();
    await expect(page.getByRole('button', { name: 'هما', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'ریلز', exact: true }).click();
    await expect(page.getByLabel('پخش پیوستهٔ ریلزها')).toBeVisible();
    await page.waitForFunction(() => { const video = document.querySelector('.cyrus-reels-scroll video'); return video && video.readyState >= 2 && !video.paused; });
    await page.getByRole('button', { name: 'ریلز بعدی', exact: true }).click();
    await expect(page.locator('.cyrus-reel-steps')).toContainText('۲ / ۴');
  } finally { await context.close(); await rm(directory, { recursive: true, force: true }); }
});

test('reports an inaccessible picker file in Persian and accepts a new photo', async ({ browser, baseURL }) => {
  const { context, page } = await start(browser, 'سوگند', baseURL);
  try {
    await page.evaluate(() => {
      const slice = File.prototype.slice;
      File.prototype.slice = function (start, end, type) {
        if (this.name === 'inaccessible.jpg') throw new DOMException('The requested file could not be read.', 'NotReadableError');
        return slice.call(this, start, end, type);
      };
    });
    await page.getByRole('button', { name: 'کورش بزرگ', exact: true }).click();
    await page.getByRole('button', { name: 'استوری شما', exact: true }).click();
    await page.getByPlaceholder('my.page').fill('sogand.page');
    await page.getByRole('button', { name: 'ذخیره پیج' }).click();
    const picker = page.getByLabel('فایل انتشار');
    const photo = await readFile('public/images/garden.jpg');
    await picker.setInputFiles({ name: 'inaccessible.jpg', mimeType: 'image/jpeg', buffer: photo });
    await expect(page.getByRole('alert')).toContainText('ابتدا آن را روی گوشی دانلود کنید');
    await picker.setInputFiles({ name: 'available.jpg', mimeType: 'application/octet-stream', buffer: photo });
    await expect(page.getByAltText('پیش‌نمایش انتشار')).toBeVisible();
    await page.getByRole('button', { name: 'انتشار استوری', exact: true }).click();
    await expect(page.getByRole('button', { name: 'سوگند', exact: true })).toBeVisible();
  } finally { await context.close(); }
});

test('reopens its installed shell without internet', async ({ browser, baseURL }) => {
  const { context, page } = await start(browser, 'روشنک', baseURL);
  try {
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('کانال عمومی پاسارگاد', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'کورش بزرگ', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'کورش بزرگ' })).toBeVisible();
    await page.getByRole('button', { name: 'پخش سایه‌روشن تخت جمشید' }).click();
    await page.waitForFunction(() => document.querySelector('.cyrus-theater video')?.readyState >= 2);
  } finally { await context.close(); }
});