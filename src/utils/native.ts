import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { StatusBar, Style } from '@capacitor/status-bar';

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * Match Android / iOS system status bar to the warm off-white Braun instrument bezel.
 */
export async function initNativeChrome(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setBackgroundColor({ color: '#F6F6F3' });
    // Style.Light displays dark icons on a light background in Capacitor StatusBar
    await StatusBar.setStyle({ style: Style.Light });
  } catch {
    // Non-fatal on older WebViews / platforms
  }
}

/**
 * Subscribe to the Android hardware back button.
 * Return `true` from `onBack` to consume the event (e.g., close ResultView);
 * return `false` to let the app exit cleanly.
 */
export function registerHardwareBackHandler(onBack: () => boolean): () => void {
  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }

  let removed = false;
  const listenerPromise = CapacitorApp.addListener('backButton', () => {
    const handled = onBack();
    if (!handled) {
      void CapacitorApp.exitApp();
    }
  });

  return () => {
    if (removed) return;
    removed = true;
    void listenerPromise.then((handle) => handle.remove());
  };
}

/**
 * Export a rendered engineering report canvas as PNG.
 * On native Android/iOS, writes to cache and opens the native Share/Save sheet;
 * on desktop/mobile web, triggers a standard file download.
 */
export async function exportCanvasAsPng(
  canvas: HTMLCanvasElement,
  filename: string
): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const base64Data = dataUrl.split(',')[1];
      if (!base64Data) throw new Error('PNG verisi üretilemedi.');

      const saved = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });

      await Share.share({
        title: 'VibraVision Ölçüm Raporu',
        text: `Optik titreşim analiz raporu (${filename})`,
        url: saved.uri,
        dialogTitle: 'Ölçüm Raporunu Kaydet veya Paylaş',
      });
      return;
    } catch {
      // Fallback to browser download below if share was dismissed/unavailable
    }
  }

  if (canvas.toBlob) {
    await new Promise<void>((resolve) => {
      canvas.toBlob((blob) => {
        if (!blob) {
          resolve();
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => {
          URL.revokeObjectURL(url);
          resolve();
        }, 800);
      }, 'image/png');
    });
  } else {
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = filename;
    link.click();
  }
}
