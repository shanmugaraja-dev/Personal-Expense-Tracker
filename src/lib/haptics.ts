/**
 * Subtle tactile vibration feedback on Android Chrome PWAs.
 * Silently no-ops on unsupported platforms (iOS Safari, desktop).
 */
export function hapticLight(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(10);
    }
  } catch {
    // ignore permission / browser restrictions
  }
}

export function hapticSuccess(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([10, 28, 12]);
    }
  } catch {
    // ignore
  }
}
