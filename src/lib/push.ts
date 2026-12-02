import { apiFetch } from './format';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function isPushNotificationSupported(): Promise<boolean> {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function getSubscriptionStatus(): Promise<boolean> {
  try {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted' ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      return false;
    }

    const reg = await navigator.serviceWorker.ready;
    const localSub = await reg.pushManager.getSubscription();
    if (!localSub) return false;

    const res = await apiFetch<{ subscribed: boolean }>('/api/notifications/status');
    return res.subscribed;
  } catch {
    return false;
  }
}

export async function subscribeToPushNotifications(): Promise<{ success: boolean; message?: string }> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Push notifications are not supported on this browser.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was denied. Please allow notifications in your browser settings.');
  }

  const reg = await navigator.serviceWorker.ready;

  // Fetch VAPID public key from backend
  const { publicKey } = await apiFetch<{ publicKey: string }>('/api/notifications/vapid-public-key');
  const convertedKey = urlBase64ToUint8Array(publicKey);

  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) {
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: convertedKey as unknown as BufferSource,
    });
  }

  const subJson = subscription.toJSON();
  if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
    throw new Error('Failed to generate push subscription keys.');
  }

  await apiFetch('/api/notifications/subscribe', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: subJson.endpoint,
      keys: {
        p256dh: subJson.keys.p256dh,
        auth: subJson.keys.auth,
      },
    }),
  });

  return { success: true, message: '9 PM Daily reminder active!' };
}

export async function unsubscribeFromPushNotifications(): Promise<void> {
  let endpoint: string | undefined;
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const subscription = await reg.pushManager.getSubscription();
      if (subscription) {
        endpoint = subscription.endpoint;
        await subscription.unsubscribe();
      }
    } catch {
      // Proceed to clear server subscription regardless
    }
  }
  await apiFetch('/api/notifications/unsubscribe', {
    method: 'POST',
    body: JSON.stringify(endpoint ? { endpoint } : {}),
  });
}

export async function sendTestPushNotification(): Promise<void> {
  await apiFetch('/api/notifications/test-push', { method: 'POST' });
}
