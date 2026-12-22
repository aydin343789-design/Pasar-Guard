"""
Pasargad Bridge (پل اختیاری و فقط‌خواندنی برای پاسارگاد)

این سرویس سبک، بدون نیاز به فایل HTML یا دیتابیس دائمی روی دیسک،
فقط برای اتصال کانال‌های عمومی/RSS و ارسال یا دریافت اختیاری بین
پاسارگاد و سرویس‌های بیرونی طراحی شده است.

مسیرهای اصلی:
  - GET /health
  - GET /api/v1/mirror?platform=telegram|rss|instagram&handle=...
  - POST /api/v1/send-manual   (اختیاری؛ فقط وقتی توکن را در درخواست بفرستی)

اجرا:
  pip install fastapi uvicorn aiohttp python-dotenv
  uvicorn pasargad_bridge:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import asyncio
import html
import os
import re
import time
import xml.etree.ElementTree as ET
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import aiohttp
from dotenv import load_dotenv
from fastapi import FastAPI, Query, Body
from aiohttp_socks import ProxyConnector
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

load_dotenv()

APP_TITLE = "Pasargad Bridge"
CACHE_TTL_SECONDS = int(os.getenv("MIRROR_CACHE_TTL", "600"))       # ۱۰ دقیقه
STALE_TTL_SECONDS = int(os.getenv("MIRROR_STALE_TTL", "86400"))     # ۲۴ ساعت
REQUEST_TIMEOUT_SECONDS = int(os.getenv("BRIDGE_TIMEOUT", "15"))

app = FastAPI(title=APP_TITLE, version="1.0.0")

# CORS باز برای ارتباط از اپ موبایل/وب پاسارگاد
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

# کش موقت فقط در RAM (حریم خصوصی: چیزی روی دیسک ذخیره نمی‌شود)
_MIRROR_CACHE: Dict[str, Dict[str, Any]] = {}


class ManualSendRequest(BaseModel):
    platform: str
    text: str
    token: str = ""
    chat_id: str = ""


def _strip_html(raw: str) -> str:
    text = re.sub(r"<br\s*/?>", "\n", raw, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    return html.unescape(text).strip()


def _normalize_handle(platform: str, raw: str) -> Optional[str]:
    clean = (raw or "").strip()
    if not clean:
        return None
    if platform == "rss":
        parsed = urlparse(clean)
        if parsed.scheme in ("http", "https") and parsed.netloc:
            return clean
        return None
    clean = clean.lstrip("@")
    clean = re.sub(r"[^A-Za-z0-9._-]", "", clean)[:64]
    return clean or None


async def _fetch_telegram_public_channel(handle: str) -> Dict[str, Any]:
    """خواندن صفحه وب عمومی کانال تلگرام (t.me/s/<handle>) به‌صورت فقط‌خواندنی."""
    url = f"https://t.me/s/{handle}"
    timeout = aiohttp.ClientTimeout(total=REQUEST_TIMEOUT_SECONDS)
    headers = {"User-Agent": "Mozilla/5.0 (compatible; PasargadBridge/1.0)"}

    async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
        async with session.get(url) as resp:
            if resp.status != 200:
                raise RuntimeError(f"tg_http_{resp.status}")
            page = await resp.text()

    title_match = re.search(
        r'<meta\s+property="og:title"\s+content="([^"]+)"', page, flags=re.IGNORECASE
    )
    title = html.unescape(title_match.group(1)).strip() if title_match else f"@{handle}"

    posts: List[Dict[str, Any]] = []
    # استخراج سبک پیام‌ها از بلوک‌های tgme_widget_message
    blocks = re.split(r'data-post="', page)[1:]
    for block in blocks[-30:]:
        post_id_match = re.match(r'([^"]+)"', block)
        if not post_id_match:
            continue
        post_ref = post_id_match.group(1)  # مثل channel/123
        external_id = post_ref.split("/")[-1]

        text_match = re.search(
            r'<div class="tgme_widget_message_text[^"]*"[^>]*>(.*?)</div>',
            block,
            flags=re.DOTALL | re.IGNORECASE,
        )
        text = _strip_html(text_match.group(1)) if text_match else ""

        media_url = None
        media_kind = None
        # Telegram public HTML exposes CDN URLs for video and thumbnails for photos.
        video_match = re.search(r'<video[^>]+src="([^"]+)"', block, flags=re.IGNORECASE)
        photo_match = re.search(r"background-image:url\(\'([^\']+)\'\)", block, flags=re.IGNORECASE)
        document_match = re.search(r'<a[^>]+href="(https?://[^"]+)"[^>]*class="[^"]*(?:document|file)[^"]*"', block, flags=re.IGNORECASE)
        if video_match:
            media_url, media_kind = html.unescape(video_match.group(1)), "video"
        elif photo_match:
            media_url, media_kind = html.unescape(photo_match.group(1)), "image"
        elif document_match:
            media_url, media_kind = html.unescape(document_match.group(1)), "file"

        time_match = re.search(
            r'<time[^>]+datetime="([^"]+)"', block, flags=re.IGNORECASE
        )
        published_at = int(time.time() * 1000)
        if time_match:
            try:
                from datetime import datetime

                dt = datetime.fromisoformat(time_match.group(1).replace("Z", "+00:00"))
                published_at = int(dt.timestamp() * 1000)
            except Exception:
                pass

        if text or media_url:
            posts.append(
                {
                    "externalPostId": external_id,
                    "title": title,
                    "text": text[:2000],
                    "url": f"https://t.me/{post_ref}",
                    "mediaUrl": media_url,
                    "mediaKind": media_kind,
                    "publishedAt": published_at,
                }
            )

    posts.reverse()
    return {"title": title, "posts": posts}


async def _fetch_rss_feed(feed_url: str) -> Dict[str, Any]:
    """خواندن فید استاندارد RSS / Atom."""
    timeout = aiohttp.ClientTimeout(total=REQUEST_TIMEOUT_SECONDS)
    headers = {"User-Agent": "PasargadBridge/1.0"}

    async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
        async with session.get(feed_url) as resp:
            if resp.status != 200:
                raise RuntimeError(f"rss_http_{resp.status}")
            xml_text = await resp.text()

    root = ET.fromstring(xml_text)
    channel = root.find("channel")
    title = feed_url
    posts: List[Dict[str, Any]] = []

    if channel is not None:
        title_el = channel.find("title")
        if title_el is not None and title_el.text:
            title = title_el.text.strip()
        for item in channel.findall("item")[:30]:
            item_title = (item.findtext("title") or "").strip()
            item_link = (item.findtext("link") or feed_url).strip()
            item_desc = _strip_html(item.findtext("description") or "")
            guid = (item.findtext("guid") or item_link).strip()
            posts.append(
                {
                    "externalPostId": guid[-64:],
                    "title": item_title,
                    "text": item_desc[:2000],
                    "url": item_link,
                    "publishedAt": int(time.time() * 1000),
                }
            )
    else:
        # پشتیبانی ساده از Atom
        ns = {"atom": "http://www.w3.org/2005/Atom"}
        title_el = root.find("atom:title", ns)
        if title_el is not None and title_el.text:
            title = title_el.text.strip()
        for entry in root.findall("atom:entry", ns)[:30]:
            entry_title = (entry.findtext("atom:title", "", ns) or "").strip()
            entry_id = (entry.findtext("atom:id", "", ns) or entry_title).strip()
            summary = _strip_html(entry.findtext("atom:summary", "", ns) or "")
            link_el = entry.find("atom:link", ns)
            link = link_el.attrib.get("href", feed_url) if link_el is not None else feed_url
            posts.append(
                {
                    "externalPostId": entry_id[-64:],
                    "title": entry_title,
                    "text": summary[:2000],
                    "url": link,
                    "publishedAt": int(time.time() * 1000),
                }
            )

    return {"title": title, "posts": posts}


@app.get("/health")
async def health():
    return {
        "ok": True,
        "service": APP_TITLE,
        "mode": "ram-only-mirror",
        "cachedSources": len(_MIRROR_CACHE),
    }


@app.get("/api/v1/mirror")
async def mirror_get(
    platform: str = Query(..., pattern="^(telegram|instagram|rss)$"),
    handle: str = Query(...),
):
    normalized = _normalize_handle(platform, handle)
    if not normalized:
        return {"ok": False, "error": "bad_mirror_source"}

    cache_key = f"{platform}:{normalized.lower()}"
    now = time.time()
    cached = _MIRROR_CACHE.get(cache_key)

    if cached and (now - cached["fetchedAtSec"]) < CACHE_TTL_SECONDS:
        return {
            "ok": True,
            "source": {**cached["source"], "cached": True, "stale": False},
            "posts": cached["posts"],
        }

    try:
        if platform == "telegram":
            upstream = await _fetch_telegram_public_channel(normalized)
        elif platform == "rss":
            upstream = await _fetch_rss_feed(normalized)
        else:
            # اینستاگرام API آزاد برای خواندن همه پیج‌های عمومی ندارد
            raise RuntimeError("instagram_direct_unsupported")

        record = {
            "source": {
                "platform": platform,
                "handle": normalized,
                "title": upstream.get("title") or normalized,
                "cached": False,
                "fetchedAt": int(now * 1000),
            },
            "posts": upstream.get("posts", []),
            "fetchedAtSec": now,
        }
        _MIRROR_CACHE[cache_key] = record
        return {"ok": True, "source": record["source"], "posts": record["posts"]}

    except Exception as exc:
        if cached and (now - cached["fetchedAtSec"]) < STALE_TTL_SECONDS:
            return {
                "ok": True,
                "source": {
                    **cached["source"],
                    "cached": True,
                    "stale": True,
                    "degradedReason": str(exc)[:80],
                },
                "posts": cached["posts"],
            }
        return {
            "ok": False,
            "error": "mirror_unavailable",
            "detail": str(exc)[:120],
        }


def _bot_api_url(platform: str, token: str, method: str) -> str:
    """Build an upstream URL only from fixed provider hosts and validated path parts."""
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9]{1,63}", method):
        raise ValueError("invalid_method")
    if platform == "telegram":
        return f"https://api.telegram.org/bot{token}/{method}"
    if platform == "bale":
        return f"https://tapi.bale.ai/bot{token}/{method}"
    if platform == "rubika":
        return f"https://botapi.rubika.ir/v3/{token}/{method}"
    raise ValueError("unsupported_platform")


async def _bot_api_request(url: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Optional outbound HTTP/SOCKS proxy; the proxy URL is server config, never client input."""
    timeout = aiohttp.ClientTimeout(total=REQUEST_TIMEOUT_SECONDS)
    proxy_url = os.getenv("TELEGRAM_HTTPS_PROXY", "").strip()
    if proxy_url.startswith(("socks5://", "socks5h://", "socks4://")):
        connector = ProxyConnector.from_url(proxy_url)
        async with aiohttp.ClientSession(timeout=timeout, connector=connector) as session:
            async with session.post(url, json=payload) as resp:
                return await resp.json(content_type=None)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.post(url, json=payload, proxy=proxy_url or None) as resp:
            return await resp.json(content_type=None)


@app.post("/api/v1/bot/call")
async def bot_call(payload: Dict[str, Any] = Body(...)):
    """Stateless Bot API gateway. No token is persisted; optional proxy is configured server-side."""
    platform = str(payload.get("platform") or "").lower()
    token = str(payload.get("token") or "").strip()
    method = str(payload.get("method") or "").strip()
    params = payload.get("params") if isinstance(payload.get("params"), dict) else {}
    if not token or len(token) > 220:
        return {"ok": False, "error": "invalid_token"}
    try:
        url = _bot_api_url(platform, token, method)
        data = await _bot_api_request(url, params)
        return data if isinstance(data, dict) else {"ok": False, "error": "invalid_upstream_response"}
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}
    except asyncio.TimeoutError:
        return {"ok": False, "diagnostic": "upstream_timeout"}
    except Exception as exc:
        return {"ok": False, "diagnostic": "upstream_unreachable", "message": str(exc)[:180]}


@app.post("/api/v1/bot/check")
async def bot_check(req: ManualSendRequest):
    """Validate a bot token and return the bot identity without sending a message."""
    if not req.token or req.platform != "telegram":
        return {"ok": False, "error": "only_telegram_check_supported"}
    timeout = aiohttp.ClientTimeout(total=REQUEST_TIMEOUT_SECONDS)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.get(f"https://api.telegram.org/bot{req.token}/getMe") as resp:
            data = await resp.json(content_type=None)
            return {"ok": bool(resp.status == 200 and data.get("ok")), "status": resp.status,
                    "bot": data.get("result"), "error": data.get("description")}


@app.post("/api/v1/send-manual")
async def send_manual(req: ManualSendRequest):
    """ارسال اختیاری پیام متنی از طریق ربات رسمی (توکن در سرور ذخیره نمی‌شود)."""
    if not req.token or not req.chat_id or not req.text.strip():
        return {"ok": False, "error": "missing_fields"}

    timeout = aiohttp.ClientTimeout(total=REQUEST_TIMEOUT_SECONDS)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        if req.platform == "telegram":
            url = f"https://api.telegram.org/bot{req.token}/sendMessage"
            payload = {"chat_id": req.chat_id, "text": req.text}
        elif req.platform == "bale":
            url = f"https://tapi.bale.ai/bot{req.token}/sendMessage"
            payload = {"chat_id": req.chat_id, "text": req.text}
        elif req.platform == "rubika":
            url = f"https://botapi.rubika.ir/v3/{req.token}/sendMessage"
            payload = {"chat_id": req.chat_id, "text": req.text}
        else:
            return {"ok": False, "error": "unsupported_platform"}

        async with session.post(url, json=payload) as resp:
            if resp.status == 200:
                return {"ok": True, "status": "sent"}
            return {"ok": False, "status": resp.status}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("pasargad_bridge:app", host="0.0.0.0", port=int(os.getenv("PORT", "8000")))
