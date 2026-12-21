import { test, expect } from '@playwright/test';

const CLOUD = 'https://pasargad-relay.aydin34378.workers.dev';

test('VPN section is removed, only the two requested tabs remain, and Telegram works without VPN even if workers.dev is blocked', async ({ page, context }) => {
  await context.routeWebSocket(/^wss:/, (route) => route.close());
  await context.route('https://api.github.com/**', (route) => route.abort());
  // Simulate censored network where Cloudflare workers.dev is unreachable without VPN:
  await context.route(`${CLOUD}/**`, (route) => route.abort('failed'));

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/');
  await page.getByLabel('نام نمایشی').fill('آزمون بدون فیلترشکن');
  await page.getByRole('button', { name: 'ورود به پاسارگاد' }).click();

  // No VPN / Shield navigation buttons remain
  await expect(page.getByRole('button', { name: /سپر/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /VPN/i })).toHaveCount(0);

  // Open remaining Telegram routes section via desktop nav
  await page.getByRole('button', { name: 'مسیرهای تلگرام', exact: true }).first().click();

  // Exactly the two requested tabs exist
  const tabs = page.locator('.shield-tabs .shield-tab');
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(0)).toHaveText('مسیرهای تلگرام و رله');
  await expect(tabs.nth(1)).toHaveText('کانفیگ و ۶۰۰ کانال');

  // Default open tab is routes
  await expect(tabs.nth(0)).toHaveClass(/is-active/);

  // VPN engines, scanner and DoH tools are completely gone
  for (const gone of ['موتورهای اتصال', 'اسکنر IP تمیز', 'تور (Tor)', 'اتر (Aether)', 'شیر و خورشید', 'آرگو (Argo)', 'DNS تمیز و فانوس', 'استعلام DoH', 'شروع اسکن']) {
    await expect(page.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  }

  // Live route probe succeeds via same-origin non-VPN server because CLOUD is blocked
  await page.getByRole('button', { name: 'آزمون زندهٔ مسیرها' }).click();
  await expect(page.locator('.shield-row.is-ok').filter({ hasText: /ms/ }).first()).toBeVisible({ timeout: 45_000 });

  // Open Configs & 600 Channels tab
  await page.getByRole('button', { name: 'کانفیگ و ۶۰۰ کانال' }).click();
  await expect(page.getByRole('heading', { name: /بانک .* کانال عمومی/ })).toBeVisible();
  // No Psiphon chain selector left in config builder
  await expect(page.getByText('حالت زنجیره (Chain Engine)')).toHaveCount(0);

  // Manual config link parsing still works and builds direct Xray JSON
  const vlessWs = 'vless://11111111-1111-1111-1111-111111111111@104.16.0.1:443?encryption=none&security=tls&type=ws&host=example.com&path=%2Fws#TestWS';
  await page.getByLabel('لینک‌های کانفیگ').fill(vlessWs);
  await expect(page.locator('.shield-code')).toContainText('"protocol": "vless"');
  await expect(page.locator('.shield-code')).toContainText('"wsSettings"');

  // Real non-VPN config extraction from a 600-bank channel via our local server
  await page.getByPlaceholder('جستجو در ۶۰۰ کانال…').fill('v2raych');
  const v2raychRow = page.locator('.shield-row').filter({ hasText: '@v2raych' }).first();
  await expect(v2raychRow).toBeVisible();
  await v2raychRow.getByRole('button', { name: 'استخراج' }).click();
  await expect.poll(async () => (await page.getByLabel('لینک‌های کانفیگ').inputValue()).trim().length, { timeout: 60_000 }).toBeGreaterThan(20);

  // Add @APPXA from the 600 bank -> appears in chats with real Telegram posts fetched without VPN
  await page.getByPlaceholder('جستجو در ۶۰۰ کانال…').fill('APPXA');
  const appxaRow = page.locator('.shield-row').filter({ hasText: '@APPXA' }).first();
  await expect(appxaRow).toBeVisible();
  await appxaRow.getByRole('button', { name: 'افزودن به چت' }).click();

  await expect(page).not.toHaveURL(/#routes/);
  const appChChat = page.locator('aside').getByText(/APPXA/i).first();
  await expect(appChChat).toBeVisible({ timeout: 45_000 });
  await appChChat.click();
  await expect(page.locator('main').first()).not.toBeEmpty();
});

test('Original mocked relay behaviour and Bale/Rubika bots remain intact', async ({ page, context }) => {
  const baleUrls = [];
  await context.routeWebSocket(/^wss:/, (route) => route.close());
  await context.route('https://api.github.com/**', (route) => route.abort());

  await context.route(`${CLOUD}/api/v1/health`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, version: '1.2.0', push: true }) }),
  );
  await context.route(`${CLOUD}/api/v1/connect/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/connect/status')) return json({ ok: true, status: { enabled: true, source: 'telegram-public-fallback' } });
    if (path.endsWith('/connect/channels')) return json({ ok: true, channels: [] });
    if (path.endsWith('/connect/routes')) {
      return json({
        ok: true,
        channel: 'telegram',
        routes: [
          { id: 'google-fronted', ok: true, latencyMs: 112 },
          { id: 'google-translate', ok: true, latencyMs: 145 },
          { id: 'direct-tme', ok: false, latencyMs: 420, error: 'direct-tme_http_403' },
        ],
      });
    }
    if (path.endsWith('/connect/configs')) {
      return json({
        ok: true,
        channel: 'v2raych',
        route: 'google-fronted',
        links: [{ raw: 'vless://11111111-1111-1111-1111-111111111111@104.16.0.1:443?encryption=none&security=tls&type=ws&host=example.com&path=%2Fws#Test', source: '@v2raych', publishedAt: Date.now() }],
      });
    }
    return json({ ok: false }, 404);
  });

  await context.route('https://tapi.bale.ai/**', (route) => {
    const url = route.request().url();
    baleUrls.push(url);
    if (url.includes('/getMe')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, result: { first_name: 'PasargadBale', username: 'pasargad_bot' } }) });
    }
    if (url.includes('/getUpdates')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, result: [{ update_id: 1, message: { message_id: 2, date: 1760000000, text: 'سلام از بله', chat: { id: 8899 }, from: { first_name: 'آیدین' } } }] }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, result: { message_id: 10 } }) });
  });

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/');
  await page.getByLabel('نام نمایشی').fill('آزمون');
  await page.getByRole('button', { name: 'ورود به پاسارگاد' }).click();

  await page.getByRole('button', { name: 'مسیرهای تلگرام', exact: true }).first().click();
  await page.getByRole('button', { name: 'آزمون زندهٔ مسیرها' }).click();
  await expect(page.getByText('112 ms')).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: 'کانفیگ و ۶۰۰ کانال' }).click();
  await page.getByRole('button', { name: 'استخراج' }).first().click();
  await expect(page.locator('.shield-code')).toContainText('"protocol": "vless"', { timeout: 10_000 });
  await expect(page.locator('.shield-code')).toContainText('"wsSettings"');

  await page.getByRole('button', { name: 'گفتگوها', exact: true }).first().click();
  await page.getByRole('button', { name: 'منو', exact: true }).click();
  await page.getByRole('button', { name: 'تنظیمات', exact: true }).click();
  await page.getByRole('button', { name: 'ربات‌ها', exact: true }).click();
  await page.getByLabel('توکن ربات چت بات بله').fill('123456:BALE_SECRET_TOKEN');
  await page.getByRole('button', { name: 'بررسی توکن' }).nth(2).click();
  await expect(page.getByText(/توکن معتبر است: PasargadBale/)).toBeVisible({ timeout: 10_000 });
  expect(baleUrls.some((u) => u.includes('/bot123456:BALE_SECRET_TOKEN/getMe'))).toBe(true);
  await page.getByRole('button', { name: 'دریافت خودکار' }).nth(2).click();
  await expect(page.getByLabel('Chat ID چت بات بله')).toHaveValue('8899', { timeout: 10_000 });
});
