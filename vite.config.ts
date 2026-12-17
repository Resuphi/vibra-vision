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
        background_color: '#F6F6F3',
        theme_color: '#F6F6F3',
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
        cleanupOutdatedCaches: true,
      },
    }),
  ];

  // Enable self-signed HTTPS only during local dev server (`npm run dev -- --host`)
  // so mobile browsers permit camera access over local Wi-Fi.
  if (command === 'serve') {
    plugins.push(basicSsl());
  }

  return {
    base: './',
    plugins,
  };
});
