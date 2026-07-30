const { supabase } = require('./db');

const COOKIE_OPTS = (res) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
});

async function requireAuth(req, res, next) {
  const token = req.cookies?.access_token;
  const refresh = req.cookies?.refresh_token;
  if (!token && !refresh) return res.redirect('/app/connexion');

  if (token) {
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (!error && user) {
      req.user = user;
      req.accessToken = token;
      return next();
    }
  }

  if (refresh) {
    const { data, error } = await supabase.auth.refreshSession({ refresh_token: refresh });
    if (!error && data.session) {
      const opts = COOKIE_OPTS(res);
      res.cookie('access_token', data.session.access_token, { ...opts, maxAge: 60 * 60 * 1000 });
      res.cookie('refresh_token', data.session.refresh_token, { ...opts, maxAge: 30 * 24 * 60 * 60 * 1000 });
      req.user = data.user;
      req.accessToken = data.session.access_token;
      return next();
    }
  }

  res.clearCookie('access_token');
  res.clearCookie('refresh_token');
  res.redirect('/app/connexion');
}

module.exports = { requireAuth, COOKIE_OPTS };
