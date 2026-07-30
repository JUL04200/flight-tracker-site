const webpush = require('web-push');
const { supabase } = require('./db');

if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    `mailto:${process.env.VAPID_EMAIL || 'contact@flighttracker.app'}`,
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
} else {
  console.warn('[PUSH] Clés VAPID manquantes — notifications push désactivées.');
}

async function saveSubscription(userId, subscription) {
  if (!subscription?.endpoint) return;
  const { error } = await supabase.from('push_subscriptions').upsert({
    user_id: userId,
    endpoint: subscription.endpoint,
    subscription,
  }, { onConflict: 'endpoint' });
  if (error) console.error('[PUSH] Erreur sauvegarde:', error.message);
}

async function sendPushToUser(userId, { title, body, url = '/app/dashboard' }) {
  if (!process.env.VAPID_PUBLIC_KEY) return;
  const { data: subs } = await supabase.from('push_subscriptions').select('endpoint, subscription').eq('user_id', userId);
  if (!subs?.length) return;

  const payload = JSON.stringify({ title, body, url });
  for (const row of subs) {
    try {
      await webpush.sendNotification(row.subscription, payload);
    } catch (e) {
      if (e.statusCode === 410 || e.statusCode === 404) {
        await supabase.from('push_subscriptions').delete().eq('endpoint', row.endpoint);
      }
    }
  }
}

module.exports = { saveSubscription, sendPushToUser };
