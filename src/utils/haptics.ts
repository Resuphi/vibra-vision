import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

function safeVibrate(pattern: number | number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore on unsupported devices
    }
  }
}

/** Crisp micro-detent tick for switches, segmented controls, and tabs. */
export function hapticTick(): void {
  if (Capacitor.isNativePlatform()) {
    void Haptics.selectionChanged().catch(() => {
      void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    });
    return;
  }
  safeVibrate(8);
}

/** Distinct tactile click for starting/stopping a 3-second optical scan. */
export function hapticShutter(): void {
  if (Capacitor.isNativePlatform()) {
    void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    return;
  }
  safeVibrate(18);
}

/** Confirmation pulse when vibration frequency analysis completes. */
export function hapticSuccess(): void {
  if (Capacitor.isNativePlatform()) {
    void Haptics.notification({ type: NotificationType.Success }).catch(() => {});
    return;
  }
  safeVibrate([14, 40, 22]);
}

/** Subtle double-tap feedback for warnings or errors. */
export function hapticWarning(): void {
  if (Capacitor.isNativePlatform()) {
    void Haptics.notification({ type: NotificationType.Warning }).catch(() => {});
    return;
  }
  safeVibrate([20, 30, 20]);
}
