# Pasargad Connect

Connect فقط برای کانال‌های عمومی است و با پیام‌های رمزگذاری‌شدهٔ Pasargad مخلوط نمی‌شود. Worker به‌صورت عمدی URL دلخواه کاربر را fetch نمی‌کند؛ برای جلوگیری از SSRF، تنها به یک ingest ثابت که مدیر در Cloudflare تنظیم می‌کند وصل می‌شود.

## قرارداد ingest

مقدار `CONNECT_INGEST_URL` باید یک endpoint HTTPS متعلق به سرویس مجاز شما باشد. Worker درخواست زیر را با `Authorization: Bearer <CONNECT_INGEST_TOKEN>` ارسال می‌کند:

```json
{ "channel": "public_channel_username", "limit": 100 }
```

پاسخ باید JSON و به شکل زیر باشد:

```json
{
  "posts": [
    {
      "id": "telegram-message-id",
      "publishedAt": 1760000000000,
      "text": "متن پست",
      "caption": "توضیح رسانه",
      "media": [
        { "kind": "video", "url": "https://trusted-cdn.example/video.mp4", "mime": "video/mp4", "name": "video.mp4", "size": 123456 }
      ]
    }
  ]
}
```

`media.url` باید HTTPS و از CDN/سرویس مورد اعتماد ingest باشد. Worker فقط همین پاسخ را validate و در D1 cache می‌کند. Bot API، TeleMirror یا سرویس دیگری باید جداگانه و مطابق شرایط استفادهٔ همان سرویس در ingest پیاده‌سازی شود؛ secret آن هرگز در Git، APK یا فرانت‌اند قرار نمی‌گیرد.

## تنظیم Cloudflare

پس از آماده‌بودن ingest مجاز:

```bash
npx wrangler secret put CONNECT_INGEST_URL
npx wrangler secret put CONNECT_INGEST_TOKEN
npx wrangler d1 execute pasargad_relay --remote --file=cloudflare/schema.sql
npx wrangler deploy --config cloudflare/wrangler.toml
```

اگر این دو secret تنظیم نشوند، پنل Connect همچنان کانال عمومی را ثبت می‌کند و cache را نمایش می‌دهد، اما دکمهٔ sync با پیام «منبع دریافت تنظیم نشده است» متوقف می‌شود. این رفتار عمدی است تا برنامه بدون منبع واقعی ادعای دریافت تلگرام نکند.
