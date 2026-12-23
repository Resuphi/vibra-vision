import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import '@fontsource-variable/manrope';
import '@fontsource-variable/space-grotesk';
import './index.css';
import './sinyal.css';
import App from './App.tsx';

// Native Capacitor APKs bundle assets locally — never use a PWA Service Worker inside WebView,
// and actively clear any stale Service Worker / Cache Storage left over from earlier APK installs.
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  if (Capacitor.isNativePlatform()) {
    void (async () => {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        let hadStaleSw = false;
        for (const reg of regs) {
          hadStaleSw = true;
          await reg.unregister();
        }
        if ('caches' in window) {
          const keys = await caches.keys();
          for (const key of keys) {
            await caches.delete(key);
          }
        }
        if (hadStaleSw && !sessionStorage.getItem('vv_sw_purged')) {
          sessionStorage.setItem('vv_sw_purged', '1');
          window.location.reload();
        }
      } catch {
        // Ignore cleanup errors on restricted WebViews
      }
    })();
  } else if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div className="instrument sinyal">
      <App />
    </div>
  </StrictMode>
);
