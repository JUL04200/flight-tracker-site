const { supabase } = require('./db');

const PLAN_LIMITS = { free: 1, trial: 3, standard: 3, premium: Infinity, expired: 0 };

async function getUserWatchlists(userId) {
  const { data } = await supabase
    .from('watchlists').select('*')
    .eq('user_id', userId).neq('status', 'deleted')
    .order('created_at', { ascending: false });
  return data || [];
}

async function createWatchlist(userId, plan, { name, origin, destination, date, priceThreshold, type }) {
  const all = await getUserWatchlists(userId);
  const activeCount = all.filter(w => w.status === 'active').length;
  const limit = PLAN_LIMITS[plan] ?? 1;

  if (activeCount >= limit) {
    const nb = limit === 0 ? 'aucune' : `${limit} active${limit > 1 ? 's' : ''}`;
    return { success: false, error: `Votre plan autorise ${nb} surveillance${limit > 1 ? 's' : ''}. Passez à Premium pour en créer davantage.` };
  }

  const { data, error } = await supabase.from('watchlists').insert({
    user_id: userId,
    name: name?.trim(),
    origin: origin?.trim().toUpperCase(),
    destination: destination?.trim().toUpperCase(),
    date: date || null,
    price_threshold: priceThreshold ? parseFloat(priceThreshold) : null,
    type: type || 'price',
  }).select().single();

  if (error) return { success: false, error: error.message };
  return { success: true, watchlist: data };
}

async function setWatchlistStatus(userId, id, status) {
  await supabase.from('watchlists').update({ status }).eq('id', id).eq('user_id', userId);
}

module.exports = { getUserWatchlists, createWatchlist, setWatchlistStatus, PLAN_LIMITS };
