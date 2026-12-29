/// <reference types="vite/client" />
interface ImportMetaEnv { readonly VITE_RELEASE_NUMBER?: string; readonly VITE_CLOUD_URL?: string; readonly VITE_VAPID_PUBLIC?: string; readonly VITE_RELAY_BROKERS?: string }
interface ImportMeta { readonly env: ImportMetaEnv }
