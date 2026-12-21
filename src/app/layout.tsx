import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/vazirmatn";
import "./globals.css";
import "../pasargad.css";
import "../telegram-routes.css";

export const metadata: Metadata = {
  title: "پاسارگاد | پیام‌رسان و رسانهٔ شخصی",
  description: "پاسارگاد، پیام‌رسان خصوصی، خانهٔ ریلزها و استوری‌های کورش بزرگ و دریافت کانال‌های عمومی تلگرام بدون فیلترشکن.",
  manifest: "/pasargad.webmanifest",
  icons: {
    icon: "/images/icon-192.png",
    apple: "/images/icon-192.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#101d2b",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fa" dir="rtl">
      <body className="overflow-hidden select-none antialiased">{children}</body>
    </html>
  );
}
