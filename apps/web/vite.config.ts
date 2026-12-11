import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const url = process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL;
  const origin = url ? new URL(url).origin : "";
  const headers = {
    "Content-Security-Policy": [
      "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
      "font-src 'self'", "manifest-src 'self'", "frame-ancestors 'none'", "base-uri 'none'",
      "form-action 'self'", "object-src 'none'",
      ["connect-src 'self'", origin, origin.replace(/^http/, "ws")].filter(Boolean).join(" "),
    ].join("; "),
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Cache-Control": "no-store",
  };
  return {
    base: "./",
    resolve: {
      dedupe: ["react", "react-dom"],
    },
    plugins: [react(), tailwind(), {
      name: "static-host-headers",
      generateBundle() {
        const source = "/*\n" + Object.entries(headers).map(([name, value]) => "  " + name + ": " + value).join("\n") + "\n";
        this.emitFile({ type: "asset", fileName: "_headers", source });
      },
    }],
    preview: { headers },
  };
});
