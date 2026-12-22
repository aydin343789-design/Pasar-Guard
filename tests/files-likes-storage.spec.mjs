/** Tutorial scrolling, in-app downloads, likes, the 10-message limit and full storage. */
import { test, expect } from '@playwright/test';
import { androidPage, calls, httpCalls, onboard, openSettingsTab, back } from './helpers/android.mjs';

const now = () => Math.floor(Date.now() / 1000);
const tick = (page) => page.evaluate(() => window.__emit('tick'));
const main = (page) => page.getByRole('main');
const openChat = (page, title) => page.locator('aside').getByText(title).first().click();
const bubble = (page, text) => main(page).locator('.group', { hasText: text }).last();

async function telegramBot(page) {
  await openSettingsTab(page, 'ربات‌ها');
  await page.getByLabel('توکن ربات چت بات تلگرام').fill('123456:TELEGRAMTOKEN');
  await back(page);
}

async function deliver(page, messages) {
  await page.evaluate(({ messages, date }) => {
    messages.forEach((message, i) => window.__state.telegramUpdates.push({
      update_id: 100 + i + Math.floor(Math.random() * 1e6),
      message: { message_id: i + 1, date, chat: { id: 42 }, from: { first_name: 'سارا' }, ...message },
    }));
  }, { messages, date: now() });
  await tick(page);
}

test('the tutorial scrolls to its last section on a phone', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.getByRole('button', { name: 'منو', exact: true }).click();
  await page.getByRole('button', { name: 'آموزش همهٔ بخش‌ها' }).click();
  const body = page.getByTestId('help-body');
  await expect.poll(() => body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
  await body.hover();
  await page.mouse.wheel(0, 5000);
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  await expect(body.getByRole('heading', { name: 'پشتیبان و قفل' })).toBeInViewport();
});

test('channel files and videos are downloaded inside the app and never open Telegram', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await page.getByRole('button', { name: 'Connect', exact: true }).last().click();
  await page.getByLabel('افزودن کانال عمومی').fill('@testchan');
  await page.getByRole('button', { name: 'افزودن به پاسارگاد' }).click();
  await openChat(page, 'کانال آزمایشی');

  await main(page).getByRole('button', { name: /report\.apk/ }).click();
  await expect(main(page).getByRole('button', { name: /report\.apk/ })).toContainText('ذخیره شد');
  const [file] = await calls(page, 'downloadFile');
  expect(file.options.fileName).toBe('report.apk');
  expect(file.options.requests[0].url).toBe('https://tg.i-c-a.su/media/testchan/8');
  expect(file.options.requests[1].url).toContain('/api/v1/connect/file?channel=testchan&id=8');
  await main(page).getByRole('button', { name: /report\.apk/ }).click();
  await expect.poll(async () => (await calls(page, 'openFile')).length).toBe(1);

  await main(page).getByRole('button', { name: 'دانلود ویدئو' }).click();
  await expect.poll(async () => (await calls(page, 'downloadFile')).length).toBe(2);
  expect((await calls(page, 'downloadFile'))[1].options.requests[0].url).toBe('https://tg.i-c-a.su/media/testchan/9');
  await expect(main(page).locator('a[href^="https://t.me/testchan/8"], a[href^="https://t.me/testchan/9"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__opened)).toEqual([]);

  // A liked channel post keeps its like after the channel is refreshed.
  const post = bubble(page, 'سلام از مسیر بدون فیلتر');
  await post.getByRole('button', { name: 'پسندیدن' }).click();
  await expect(post.getByRole('button', { name: 'پسندیدن' })).toHaveAttribute('aria-pressed', 'true');
  await back(page);
  await openChat(page, 'کانال آزمایشی');
  await page.waitForTimeout(1500);
  await expect(bubble(page, 'سلام از مسیر بدون فیلتر').getByRole('button', { name: 'پسندیدن' })).toHaveAttribute('aria-pressed', 'true');
});

test('bot files of any type download on demand, with a clear message when too large', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await telegramBot(page);
  await deliver(page, [{ document: { file_id: 'doc1', file_name: 'data.xyz', file_size: 5_000_000 } }]);
  await openChat(page, 'چت بات تلگرام');
  const card = main(page).getByRole('button', { name: /data\.xyz/ });
  await expect(card).toBeVisible();
  expect(await httpCalls(page, '/getFile')).toHaveLength(0);
  await card.click();
  await expect(card).toContainText('ذخیره شد');
  const [download] = await calls(page, 'downloadFile');
  expect(download.options.fileName).toBe('data.xyz');
  expect(download.options.requests[0].url).toBe('https://api.telegram.org/file/bot123456:TELEGRAMTOKEN/documents/report.png');

  await page.evaluate(() => { window.__state.tooBig = true; });
  await deliver(page, [{ document: { file_id: 'doc2', file_name: 'big.zip', file_size: 50_000_000 } }]);
  await main(page).getByRole('button', { name: /big\.zip/ }).click();
  await expect(page.getByText(/بزرگ‌تر از ۲۰ مگابایت/).first()).toBeVisible();
});

test('every message can be liked and unliked, also by double-tap', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await telegramBot(page);
  await deliver(page, [{ text: 'این پیام را بپسند' }]);
  await openChat(page, 'چت بات تلگرام');
  const incoming = bubble(page, 'این پیام را بپسند');
  const heart = incoming.getByRole('button', { name: 'پسندیدن' });
  await expect(heart).toBeVisible();
  await heart.click();
  await expect(incoming.getByRole('button', { name: /❤️/ })).toBeVisible();
  await heart.click();
  await expect(incoming.getByRole('button', { name: /❤️/ })).toHaveCount(0);
  await incoming.getByText('این پیام را بپسند').dblclick();
  await expect(incoming.getByRole('button', { name: /❤️/ })).toBeVisible();

  await page.locator('textarea').last().fill('پیام ارسالی من');
  await page.getByRole('button', { name: 'ارسال پیام' }).click();
  const outgoing = bubble(page, 'پیام ارسالی من');
  await outgoing.getByRole('button', { name: 'پسندیدن' }).click();
  await expect(outgoing.getByRole('button', { name: /❤️/ })).toBeVisible();
});

test('only the newest 10 messages are kept, except saved notes', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await telegramBot(page);
  await deliver(page, Array.from({ length: 25 }, (_, i) => ({ text: `پیام شمارهٔ ${i + 1}.` })));
  await openChat(page, 'چت بات تلگرام');
  await expect(main(page).getByText('پیام شمارهٔ 25.')).toBeVisible();
  await expect(main(page).locator('.bubble-in, .bubble-out')).toHaveCount(10);
  await expect(main(page).getByText('پیام شمارهٔ 15.')).toHaveCount(0);

  await back(page);
  await openChat(page, 'پیام‌های ذخیره‌شده');
  for (let i = 1; i <= 12; i += 1) {
    await page.locator('textarea').last().fill(`یادداشت ${i}.`);
    await page.getByRole('button', { name: 'ارسال پیام' }).click();
  }
  await expect(main(page).getByText('یادداشت 1.', { exact: true })).toBeVisible();

  await page.waitForTimeout(1500);
  await page.reload();
  await openChat(page, 'چت بات تلگرام');
  await expect(main(page).getByText('پیام شمارهٔ 25.')).toBeVisible();
  await expect(main(page).locator('.bubble-in, .bubble-out')).toHaveCount(10);
});

test('a full storage no longer breaks saving messages', async ({ page, context }) => {
  await androidPage(page, context);
  await onboard(page);
  await telegramBot(page);
  await page.waitForTimeout(1500);
  const free = await page.evaluate(() => {
    let size = 5_300_000;
    while (size > 1000) {
      try { localStorage.setItem('gereh_blind_relay_pool_v1', 'x'.repeat(size)); break; } catch { size = Math.floor(size * 0.98); }
    }
    let filler = 100_000;
    let n = 0;
    while (filler > 50) {
      try { localStorage.setItem(`filler_${n}`, 'y'.repeat(filler)); n += 1; } catch { filler = Math.floor(filler / 2); }
    }
    return size;
  });
  expect(free).toBeGreaterThan(1_000_000);
  await deliver(page, [{ text: `پیام بلند ${'ب'.repeat(3000)} پایان` }]);
  await page.waitForTimeout(2500);
  await expect(page.getByText('فضای ذخیره محلی پر شده است.')).toHaveCount(0);
  await page.reload();
  await openChat(page, 'چت بات تلگرام');
  await expect(main(page).getByText(/پیام بلند/)).toBeVisible();
});

test('a like in a private chat reaches the other person', async ({ page, context }) => {
  await context.routeWebSocket(/^wss:/, (route) => route.close());
  await context.route('https://api.github.com/**', (route) => route.abort());
  await context.route('https://pasargad-relay.aydin34378.workers.dev/**', (route) => route.abort());
  await page.goto('/');
  await page.getByLabel('نام نمایشی').fill('آیدین');
  await page.getByRole('button', { name: 'ورود به پاسارگاد' }).click();
  await expect(page.locator('aside').getByText('دستیار هوشمند').first()).toBeVisible();

  const friend = await context.newPage();
  await friend.goto('/?device=2');
  await friend.getByRole('button', { name: 'افزودن', exact: true }).first().click();
  // Adding may open the chat directly; otherwise open it from the list.
  await friend.waitForTimeout(800);
  if (!(await friend.getByRole('button', { name: 'بازگشت به فهرست گفتگوها' }).isVisible())) {
    await friend.locator('aside').getByText('آیدین').first().click();
  }
  await friend.locator('textarea').last().fill('سلام آیدین');
  await friend.getByRole('button', { name: 'ارسال پیام' }).click();

  await page.locator('aside').getByText(/مهمان/).first().click();
  const received = bubble(page, 'سلام آیدین');
  await received.getByRole('button', { name: 'پسندیدن' }).click();
  const theirs = friend.getByRole('main').locator('.group', { hasText: 'سلام آیدین' }).last();
  await expect(theirs.getByRole('button', { name: /❤️/ })).toBeVisible();
  await expect(friend.getByRole('main').locator('.bubble-in, .bubble-out')).toHaveCount(1);
  await received.getByRole('button', { name: 'پسندیدن' }).click();
  await expect(theirs.getByRole('button', { name: /❤️/ })).toHaveCount(0);
});
