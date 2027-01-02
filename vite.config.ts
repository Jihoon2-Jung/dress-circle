/// <reference types="vitest" />
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

function resolveAppVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
      version?: string;
    };
    return pkg.version?.trim() || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function resolveAppCommit(): string {
  const envSha = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env?.GITHUB_SHA?.trim();
  if (envSha) return envSha.slice(0, 7);
  try {
    return (
      execSync('git rev-parse --short HEAD', {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || 'dev'
    );
  } catch {
    return 'dev';
  }
}

function resolveBuildDateKst(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export default defineConfig(({ mode }) => {
  const envBuildTarget = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env?.BUILD_TARGET;
  const isCapacitorBuild = mode === 'capacitor' || envBuildTarget === 'capacitor';
  const appVersion = resolveAppVersion();
  const appCommit = resolveAppCommit();
  const appBuildDate = resolveBuildDateKst();

  return {
    base: isCapacitorBuild ? './' : '/dress-circle/',
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_COMMIT__: JSON.stringify(appCommit),
      __APP_BUILD_DATE__: JSON.stringify(appBuildDate),
    },
    resolve: {
      alias: {
        '@': new URL('./src', import.meta.url).pathname,
      },
    },
    plugins: [
      react(),
      ...(isCapacitorBuild
        ? [
            {
              name: 'strip-web-gis-script-for-capacitor',
              transformIndexHtml(html: string) {
                return html.replace(
                  /\s*<script[^>]*accounts\.google\.com\/gsi\/client[^>]*><\/script>\s*/gi,
                  '\n',
                );
              },
            },
          ]
        : [
            VitePWA({
              registerType: 'autoUpdate',
              includeAssets: [
                'favicon.svg',
                'icons/icon-192.png',
                'icons/icon-512.png',
                'icons/apple-touch-icon.png',
              ],
              manifest: {
                name: 'Dress Circle',
                short_name: 'Dress Circle',
                description: '개인 연극·공연 관극 후기 아카이브 앱',
                theme_color: '#6B1D2F',
                background_color: '#101013',
                display: 'standalone',
                start_url: '/dress-circle/',
                scope: '/dress-circle/',
                lang: 'ko',
                icons: [
                  {
                    src: 'icons/icon-192.png',
                    sizes: '192x192',
                    type: 'image/png',
                  },
                  {
                    src: 'icons/icon-512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'any maskable',
                  },
                ],
              },
              workbox: {
                globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
                runtimeCaching: [
                  {
                    urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/gh\/orioncactus\/pretendard.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'pretendard-font-cache',
                      expiration: {
                        maxEntries: 20,
                        maxAgeSeconds: 60 * 60 * 24 * 365,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                ],
              },
            }),
          ]),
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'react-router-dom', 'zustand', 'zod', 'idb'],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      testTimeout: 20000,
      include: ['tests/**/*.{test,spec}.{ts,tsx}'],
      setupFiles: ['./tests/setup.ts'],
    },
  };
});
