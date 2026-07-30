/* Flight Tracker PWA — Service Worker + Push */

function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - b64.length % 4) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

async function setupPush(reg) {
  const vapidKey = document.querySelector('meta[name="vapid-key"]')?.content;
  if (!vapidKey) return;
  if (!('PushManager' in window)) return;

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return;

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      });
    }

    await fetch('/app/api/push-subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub),
    });
  } catch (e) {
    console.warn('[FT] Push setup failed:', e.message);
  }
}

async function init() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    // Only request push on authenticated app pages
    if (document.body.dataset.authPage === 'true') {
      await setupPush(reg);
    }
  } catch (e) {
    console.warn('[FT] SW registration failed:', e.message);
  }
}

document.addEventListener('DOMContentLoaded', init);

// Type-switch on watchlist form: show/hide price threshold
document.addEventListener('DOMContentLoaded', () => {
  const typeInputs = document.querySelectorAll('input[name="type"]');
  const thresholdField = document.getElementById('price-threshold-field');
  if (!typeInputs.length || !thresholdField) return;

  function toggle() {
    const selected = document.querySelector('input[name="type"]:checked')?.value;
    thresholdField.style.display = selected === 'price' ? '' : 'none';
  }
  typeInputs.forEach(i => i.addEventListener('change', toggle));
  toggle();
});
