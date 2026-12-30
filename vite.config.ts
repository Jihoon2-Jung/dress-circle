/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const envBuildTarget = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env?.BUILD_TARGET;
  const isCapacitorBuild = mode === 'capacitor' || envBuildTarget === 'capacitor';

  return {
    base: isCapacitorBuild ? './' : '/dress-circle/',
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
