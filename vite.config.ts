import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const configDirname = path.dirname(fileURLToPath(import.meta.url));

const DEV_PREVIEW_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; media-src 'self' blob: data: lossless-media:; img-src 'self' data: blob: lossless-media:; font-src 'self' data: blob: lossless-media:; connect-src 'self' ws: wss: blob: data: lossless-media:; object-src 'none'; base-uri 'none';";

const PROD_WEB_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob: data:; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none';";

const PROD_ANDROID_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob: data:; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none';";

export function resolveWebCspPolicy(command: 'serve' | 'build', mode: string): string {
  if (command === 'serve') {
    return DEV_PREVIEW_CSP;
  }
  return mode === 'android' ? PROD_ANDROID_CSP : PROD_WEB_CSP;
}

function webCspPlugin(command: 'serve' | 'build', mode: string) {
  const csp = resolveWebCspPolicy(command, mode);
  return {
    name: 'doremi-web-csp',
    transformIndexHtml(html: string) {
      return html.replace(
        /<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=(?:"[^"]*"|'[^']*')\s*\/?>/i,
        `<meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      );
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const isBuild = command === 'build';
  const runtimeMode = !isBuild
    ? 'web-preview'
    : mode === 'android'
      ? 'android-bundle'
      : 'web-production';

  return {
    root: path.resolve(configDirname, 'src/renderer'),
    base: isBuild ? './' : '/',
    define: {
      __DOREMI_TRACE_BUILD__: JSON.stringify({
        buildId: process.env.DOREMI_BUILD_ID ?? null,
        sourceRevision: process.env.DOREMI_SOURCE_REVISION ?? null,
        runtimeMode,
      }),
    },
    plugins: [react(), tailwindcss(), webCspPlugin(command, mode)],
    resolve: {
      alias: {
        '@shared': path.resolve(configDirname, 'src/shared'),
        '@renderer': path.resolve(configDirname, 'src/renderer/src'),
      },
    },
    build: {
      outDir: path.resolve(configDirname, 'dist'),
      emptyOutDir: true,
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
