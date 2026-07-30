require('dotenv').config();
const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');

const { generateCode } = require('./codes');
const { sendCodeEmail } = require('./mailer');
const { createPendingOrder, findPendingMatch, markFulfilled } = require('./pending-orders');
const { verifyIpn } = require('./paypal-ipn');
const { PLANS, DURATIONS, PRICES, FEATURES, FAQ, BOT_USERNAME, PAYPAL_ME_USERNAME, TRIAL_DAYS, PORT } = require('./config');
const { requireAuth, COOKIE_OPTS } = require('./auth-middleware');
const { getOrCreateProfile, activePlan, planLabel, activateCode } = require('./profiles');
const { getUserWatchlists, createWatchlist, setWatchlistStatus } = require('./watchlists');
const { saveSubscription } = require('./push');
const { supabase } = require('./db');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true, verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); } }));
app.use(express.static(path.join(__dirname, 'public')));

// Injecte la clé VAPID publique dans les vues /app/*
app.use('/app', (req, res, next) => {
  res.locals.vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '';
  next();
});

function priceFor(planKey, durationKey) {
  return PRICES[planKey] ? PRICES[planKey][durationKey] ?? null : null;
}

// ========== SITE PUBLIC ==========

app.get('/', (req, res) => {
  res.render('home', { plans: PLANS, durations: DURATIONS, features: FEATURES, faq: FAQ, botUsername: BOT_USERNAME, trialDays: TRIAL_DAYS, priceFor });
});

app.get('/checkout/:plan', (req, res) => {
  const plan = PLANS[req.params.plan];
  if (!plan) return res.redirect('/');
  res.render('checkout', { plan, planKey: req.params.plan, durations: DURATIONS, priceFor, botUsername: BOT_USERNAME, error: null });
});

app.post('/checkout/:plan/pay', async (req, res) => {
  const planKey = req.params.plan;
  const plan = PLANS[planKey];
  const { duration: durationKey, email } = req.body;
  const duration = DURATIONS[durationKey];
  if (!plan || !duration) return res.redirect('/');
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
    return res.render('checkout', { plan, planKey, durations: DURATIONS, priceFor, botUsername: BOT_USERNAME, error: 'Adresse e-mail invalide.' });
  }
  const price = priceFor(planKey, durationKey);
  await createPendingOrder({ email, plan: planKey, durationKey, durationMonths: duration.months, price });
  res.render('pending', { plan, duration, email, botUsername: BOT_USERNAME, paypalMeLink: `https://paypal.me/${PAYPAL_ME_USERNAME}/${price}EUR`, price });
});

app.post('/api/paypal/ipn', async (req, res) => {
  res.sendStatus(200);
  try {
    const verified = await verifyIpn(req.rawBody);
    if (!verified) return console.warn('[IPN] Non vérifiée, ignorée.');
    const { payment_status, mc_gross, mc_currency, payer_email } = req.body;
    if (payment_status !== 'Completed' || mc_currency !== 'EUR') return;
    const price = parseFloat(mc_gross);
    const order = await findPendingMatch(price, payer_email);
    if (!order) return console.warn(`[IPN] Aucune commande pour ${price} €.`);
    const plan = PLANS[order.plan];
    const entry = await generateCode(order.plan, order.duration_months, order.email);
    await sendCodeEmail(order.email, entry.code, plan.label, DURATIONS[order.duration_key].label);
    await markFulfilled(order.id);
    console.log(`[IPN] Code ${entry.code} envoyé à ${order.email}.`);
  } catch (e) {
    console.error('[IPN] Erreur:', e.message);
  }
});

app.get('/mentions-legales', (req, res) => res.render('legal', { title: 'Mentions légales', botUsername: BOT_USERNAME }));
app.get('/confidentialite', (req, res) => res.render('legal', { title: 'Politique de confidentialité', botUsername: BOT_USERNAME }));
app.get('/cgv', (req, res) => res.render('legal', { title: 'Conditions générales de vente', botUsername: BOT_USERNAME }));
app.get('/contact', (req, res) => res.render('legal', { title: 'Contact', botUsername: BOT_USERNAME }));

// ========== AUTH APP ==========

app.get('/app', (req, res) => res.redirect('/app/dashboard'));

app.get('/app/connexion', (req, res) => {
  if (req.cookies?.access_token) return res.redirect('/app/dashboard');
  res.render('app/login', { error: null, success: null, email: '' });
});

app.post('/app/connexion', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.render('app/login', { error: 'Champs requis.', success: null, email: email || '' });

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return res.render('app/login', { error: 'Email ou mot de passe incorrect.', success: null, email });

  const opts = COOKIE_OPTS(res);
  res.cookie('access_token', data.session.access_token, { ...opts, maxAge: 60 * 60 * 1000 });
  res.cookie('refresh_token', data.session.refresh_token, { ...opts, maxAge: 30 * 24 * 60 * 60 * 1000 });
  res.redirect('/app/dashboard');
});

app.get('/app/inscription', (req, res) => {
  if (req.cookies?.access_token) return res.redirect('/app/dashboard');
  res.render('app/register', { error: null, email: '', trialDays: TRIAL_DAYS });
});

app.post('/app/inscription', async (req, res) => {
  const { email, password, password2 } = req.body;
  const fail = (msg) => res.render('app/register', { error: msg, email: email || '', trialDays: TRIAL_DAYS });

  if (!email || !password) return fail('Tous les champs sont requis.');
  if (password !== password2) return fail('Les mots de passe ne correspondent pas.');
  if (password.length < 8) return fail('Le mot de passe doit contenir au moins 8 caractères.');

  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return fail(error.message === 'User already registered' ? 'Un compte existe déjà avec cet e-mail.' : error.message);

  if (data.session) {
    const opts = COOKIE_OPTS(res);
    res.cookie('access_token', data.session.access_token, { ...opts, maxAge: 60 * 60 * 1000 });
    res.cookie('refresh_token', data.session.refresh_token, { ...opts, maxAge: 30 * 24 * 60 * 60 * 1000 });
    return res.redirect('/app/dashboard');
  }

  // Confirmation e-mail requise (paramètre Supabase)
  res.render('app/login', { error: null, success: 'Compte créé ! Vérifiez vos e-mails pour confirmer votre adresse.', email });
});

app.post('/app/deconnexion', (req, res) => {
  res.clearCookie('access_token');
  res.clearCookie('refresh_token');
  res.redirect('/app/connexion');
});

// ========== APP PROTÉGÉE ==========

app.get('/app/dashboard', requireAuth, async (req, res) => {
  const profile = await getOrCreateProfile(req.user.id);
  const plan = activePlan(profile);
  const watchlists = await getUserWatchlists(req.user.id);
  res.render('app/dashboard', { user: req.user, profile, plan, watchlists, PLANS });
});

app.get('/app/surveillance/nouvelle', requireAuth, async (req, res) => {
  const profile = await getOrCreateProfile(req.user.id);
  const plan = activePlan(profile);
  res.render('app/watchlist-new', { user: req.user, plan, error: null });
});

app.post('/app/surveillance/nouvelle', requireAuth, async (req, res) => {
  const profile = await getOrCreateProfile(req.user.id);
  const plan = activePlan(profile);
  const { name, origin, destination, date, priceThreshold, type } = req.body;

  if (!name || !origin || !destination) {
    return res.render('app/watchlist-new', { user: req.user, plan, error: 'Nom, départ et arrivée sont requis.' });
  }

  const result = await createWatchlist(req.user.id, plan, { name, origin, destination, date, priceThreshold, type });
  if (!result.success) return res.render('app/watchlist-new', { user: req.user, plan, error: result.error });
  res.redirect('/app/dashboard');
});

app.post('/app/surveillance/:id/status', requireAuth, async (req, res) => {
  const { status } = req.body;
  if (['active', 'paused', 'deleted'].includes(status)) {
    await setWatchlistStatus(req.user.id, req.params.id, status);
  }
  res.redirect('/app/dashboard');
});

app.get('/app/activer', requireAuth, async (req, res) => {
  const profile = await getOrCreateProfile(req.user.id);
  const plan = activePlan(profile);
  res.render('app/activate', { user: req.user, profile, plan, error: null, success: null });
});

app.post('/app/activer', requireAuth, async (req, res) => {
  const profile = await getOrCreateProfile(req.user.id);
  const plan = activePlan(profile);
  const result = await activateCode(req.user.id, req.body.code);

  if (!result.success) {
    return res.render('app/activate', { user: req.user, profile, plan, error: result.error, success: null });
  }

  const label = planLabel(result.plan);
  const expires = result.expiresAt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  res.render('app/activate', {
    user: req.user, profile, plan: result.plan,
    error: null,
    success: `Abonnement ${label} activé ! Valide jusqu'au ${expires}.`,
  });
});

// Push notification
app.post('/app/api/push-subscribe', requireAuth, async (req, res) => {
  try {
    await saveSubscription(req.user.id, req.body);
    res.sendStatus(200);
  } catch (e) {
    console.error('[PUSH] Erreur subscribe:', e.message);
    res.sendStatus(500);
  }
});

app.listen(PORT, () => console.log(`✈️  Flight Tracker running on http://localhost:${PORT}`));
