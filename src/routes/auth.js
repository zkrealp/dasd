const express = require('express');
const router  = express.Router();
const axios   = require('axios');
const { users } = require('../database');

const DISCORD_API    = 'https://discord.com/api/v10';
const CLIENT_ID      = process.env.DISCORD_CLIENT_ID;
const CLIENT_SECRET  = process.env.DISCORD_CLIENT_SECRET;

// URL de callback: usa o domínio do Railway automaticamente se não configurada
function buildRedirectUri() {
  if (process.env.DISCORD_REDIRECT_URI) return process.env.DISCORD_REDIRECT_URI;
  const domain = process.env.RAILWAY_PUBLIC_DOMAIN || process.env.RAILWAY_STATIC_URL;
  if (domain) return `https://${domain}/auth/discord/callback`;
  return 'http://localhost:3000/auth/discord/callback';
}
const REDIRECT_URI = buildRedirectUri();

function genId() {
  return Math.random().toString(36).substring(2) + Date.now().toString(36);
}

// GET /auth/discord — redireciona para o OAuth2 do Discord
router.get('/discord', (req, res) => {
  const state = require('crypto').randomBytes(16).toString('hex');
  req.session.oauth_state = state;
  const params = new URLSearchParams({
    client_id:     CLIENT_ID,
    redirect_uri:  REDIRECT_URI,
    response_type: 'code',
    scope:         'identify email',
    state,
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params}`);
});

// GET /auth/callback — recebe o code do Discord
router.get('/discord/callback', async (req, res) => {
  const { code, state } = req.query;
  if (!code) return res.redirect('/?error=no_code');
  // Valida o state contra login CSRF
  if (!state || !req.session.oauth_state || state !== req.session.oauth_state) {
    return res.redirect('/?error=auth_failed');
  }
  req.session.oauth_state = null;

  try {
    // Troca code por token
    const tokenRes = await axios.post(
      `${DISCORD_API}/oauth2/token`,
      new URLSearchParams({
        client_id:     CLIENT_ID,
        client_secret: CLIENT_SECRET,
        grant_type:    'authorization_code',
        code,
        redirect_uri:  REDIRECT_URI,
      }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );

    const { access_token, refresh_token } = tokenRes.data;

    // Busca dados do usuário no Discord
    const userRes = await axios.get(`${DISCORD_API}/users/@me`, {
      headers: { Authorization: `Bearer ${access_token}` }
    });
    const du = userRes.data;

    const isAdmin = du.id === process.env.ADMIN_DISCORD_ID ? true : false;

    // Upsert
    const existing = await users.findOne({ discord_id: du.id });
    if (existing) {
      await users.update(
        { discord_id: du.id },
        { $set: { username: du.username, avatar: du.avatar, email: du.email, access_token, refresh_token, updated_at: new Date() } }
      );
    } else {
      await users.insert({
        id:            genId(),
        discord_id:    du.id,
        username:      du.username,
        discriminator: du.discriminator || '0',
        avatar:        du.avatar,
        email:         du.email,
        access_token,
        refresh_token,
        is_admin:      isAdmin,
        plan:          'free',
        created_at:    new Date(),
        updated_at:    new Date(),
      });
    }

    const user = await users.findOne({ discord_id: du.id });

    req.session.user = {
      id:         user.id,
      discord_id: user.discord_id,
      username:   user.username,
      avatar:     user.avatar,
      is_admin:   user.is_admin,
      plan:       user.plan,
      plan_name:  user.plan_name,
      plan_id:    user.plan_id,
      plan_features: user.plan_features,
      plan_active_until: user.plan_active_until
    };

    res.redirect('/dashboard');
  } catch (err) {
    console.error('[AUTH ERROR]', err.response?.data || err.message);
    res.redirect('/?error=auth_failed');
  }
});

// GET /auth/logout
router.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// GET /auth/me — verifica sessão (sempre busca dados frescos do banco)
router.get('/me', async (req, res) => {
  if (!req.session.user) return res.json({ authenticated: false });
  try {
    const fresh = await users.findOne({ discord_id: req.session.user.discord_id });
    if (fresh) {
      req.session.user = {
        id: fresh.id,
        discord_id: fresh.discord_id,
        username: fresh.username,
        avatar: fresh.avatar,
        is_admin: fresh.is_admin,
        plan: fresh.plan,
        plan_name: fresh.plan_name,
        plan_id: fresh.plan_id,
        plan_features: fresh.plan_features,
        plan_active_until: fresh.plan_active_until
      };
    }
  } catch (_) {}
  res.json({ authenticated: true, user: req.session.user, plans_launched: !!process.env.PLANS_LAUNCHED });
});

module.exports = router;
