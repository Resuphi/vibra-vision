import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig, type PluginOption } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  const plugins: PluginOption[] = [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // Register SW manually in src/main.tsx ONLY for web browsers (never inside Capacitor Android APK)
      injectRegister: false,
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'VibraVision — Optik Titreşim Ölçer',
        short_name: 'VibraVision',
        description:
          'Sunucusuz, %100 cihaz içi çalışan optik titreşim frekansı ve hareket büyütme ölçüm cihazı.',
        lang: 'tr',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#101311',
        theme_color: '#101311',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
      },
    }),
  ];

  if (command === 'serve') {
    plugins.push(basicSsl());
  }

  return {
    base: './',
    plugins,
  };
});
