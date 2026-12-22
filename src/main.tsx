import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/vazirmatn";
import "./app/globals.css";
import "./pasargad.css";
import "./telegram-routes.css";
import App from "./App";
import { isNativeApp } from "./core/native";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

/** The APK ships its files itself; an old service worker would block native media routes. */
async function removeServiceWorkers() {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((registration) => registration.unregister()));
  if ("caches" in window) await Promise.all((await caches.keys()).map((key) => caches.delete(key)));
  if (navigator.serviceWorker.controller && !sessionStorage.getItem("pasargad_sw_removed")) {
    sessionStorage.setItem("pasargad_sw_removed", "1");
    window.location.reload();
  }
}

if ("serviceWorker" in navigator) {
  if (isNativeApp()) {
    void removeServiceWorkers().catch(() => {});
  } else if (import.meta.env.PROD) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}pasargad-worker.js`).catch(() => {});
    });
  }
}
