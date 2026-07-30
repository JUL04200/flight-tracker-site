const { supabase } = require('./db');
const { TRIAL_DAYS } = require('./config');

async function getOrCreateProfile(userId) {
  const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
  if (data) return data;

  const trialExpires = new Date();
  trialExpires.setDate(trialExpires.getDate() + TRIAL_DAYS);

  const { data: created } = await supabase.from('profiles').insert({
    id: userId,
    plan: 'trial',
    plan_expires_at: trialExpires.toISOString(),
    trial_used: true,
    trial_expires_at: trialExpires.toISOString(),
  }).select().single();

  return created;
}

// Renvoie le plan effectif : 'trial' | 'standard' | 'premium' | 'expired' | 'free'
function activePlan(profile) {
  if (!profile || profile.plan === 'free') return 'free';
  if (profile.plan_expires_at && new Date(profile.plan_expires_at) > new Date()) return profile.plan;
  return 'expired';
}

function planLabel(plan) {
  return { trial: 'Essai Premium', standard: 'Standard', premium: 'Premium', expired: 'Expiré', free: 'Gratuit' }[plan] || plan;
}

async function activateCode(userId, rawCode) {
  const code = rawCode?.trim().toUpperCase();
  const { data: entry } = await supabase.from('codes').select('*').eq('code', code).eq('status', 'unused').maybeSingle();
  if (!entry) return { success: false, error: 'Code invalide ou déjà utilisé.' };

  const expires = new Date();
  expires.setMonth(expires.getMonth() + entry.duration_months);

  await supabase.from('codes').update({ status: 'used', used_by: userId, used_at: new Date().toISOString() }).eq('code', code);
  await supabase.from('profiles').upsert({ id: userId, plan: entry.plan, plan_expires_at: expires.toISOString() });

  return { success: true, plan: entry.plan, expiresAt: expires };
}

module.exports = { getOrCreateProfile, activePlan, planLabel, activateCode };
