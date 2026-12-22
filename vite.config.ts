import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// The app source is shared with the Next.js build, which reads process.env.NEXT_PUBLIC_*.
const env = (name: string, value: string | undefined) => [`process.env.${name}`, JSON.stringify(value || "")] as const;

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  define: Object.fromEntries([
    env("NEXT_PUBLIC_RELEASE_NUMBER", process.env.VITE_RELEASE_NUMBER),
    env("NEXT_PUBLIC_CLOUD_URL", process.env.VITE_CLOUD_URL),
    env("NEXT_PUBLIC_VAPID_PUBLIC", process.env.VITE_VAPID_PUBLIC),
    env("NEXT_PUBLIC_RELAY_BROKERS", process.env.VITE_RELAY_BROKERS),
  ]),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
