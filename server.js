require('dotenv').config();
const express = require('express');
const session = require('express-session');
const helmet  = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto  = require('crypto');
const path    = require('path');
const fs      = require('fs');

const pg = require('./src/pg');
const { initPersistence } = require('./src/database');

const app  = express();
const PORT = process.env.PORT || 3000;

// Garante pastas necessárias
['uploads', 'bots', 'data'].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

// SESSION_SECRET forte: se não existir, gera um e salva no .env
(function ensureSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) return;
  const secret = crypto.randomBytes(48).toString('hex');
  try {
    const envPath = path.join(__dirname, '.env');
    let txt = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    if (/^SESSION_SECRET=.*$/m.test(txt)) {
      txt = txt.replace(/^SESSION_SECRET=.*$/m, 'SESSION_SECRET=' + secret);
    } else {
      txt += (txt.endsWith('\n') ? '' : '\n') + 'SESSION_SECRET=' + secret + '\n';
    }
    fs.writeFileSync(envPath, txt, 'utf8');
    process.env.SESSION_SECRET = secret;
    console.log('  SESSION_SECRET gerado automaticamente (salvo no .env)');
  } catch (_) {
    process.env.SESSION_SECRET = secret;
  }
})();

app.set('trust proxy', 1);

// Headers de segurança
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

// Limite de corpo
app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Rate limiting global por IP (protege contra brute force / abuso)
app.use('/auth', rateLimit({ windowMs: 5 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false }));
app.use('/bots', rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false }));

// Proteção CSRF: para métodos que mudam estado, rejeita se vier de outro site
app.use((req, res, next) => {
  const m = req.method;
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return next();
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const fromBrowser = !!(origin || referer);
  if (!fromBrowser) return next(); // chamadas sem Origin (curl, etc.) permitidas
  const host = req.headers.host;
  const check = (v) => {
    try {
      const u = new URL(v);
      if (u.host === host) return true;
      if (host.includes('localhost') && /^localhost(:\d+)?$/.test(u.host)) return true;
      return false;
    } catch (_) { return false; }
  };
  if (origin && !check(origin)) return res.status(403).json({ error: 'Origem bloqueada' });
  if (referer && !check(referer)) return res.status(403).json({ error: 'Origem bloqueada' });
  next();
});

// Serve arquivos estáticos com cache curto (evita cachear conteúdo dinâmico)
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: 0,
  etag: true
}));

// Sessão — guardada no Postgres no Railway (sobrevive a restarts) ou em memória no local
let sessionStore;
if (pg.isActive) {
  const PgStore = require('connect-pg-simple')(session);
  sessionStore = new PgStore({ pool: pg.pool, createTableIfMissing: true });
}

app.use(session({
  secret:            process.env.SESSION_SECRET,
  store:             sessionStore,
  resave:            false,
  saveUninitialized: false,
  name:              'realpecado.sid',
  cookie: {
    secure:   'auto',
    httpOnly: true,
    sameSite: 'lax',
    maxAge:   7 * 24 * 60 * 60 * 1000, // 7 dias
  }
}));

// Rotas
app.use('/auth', require('./src/routes/auth'));
app.use('/bots', require('./src/routes/bots'));
app.use('/api',  require('./src/routes/api'));

// Páginas
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.get('/plans', (req, res) => {
  const owner = process.env.ADMIN_DISCORD_ID;
  if (!req.session.user) return res.redirect('/');
  if (req.session.user.discord_id !== owner) return res.redirect('/dashboard');
  res.sendFile(path.join(__dirname, 'public', 'plans.html'));
});

app.get('/dashboard', (req, res) => {
  if (!req.session.user) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

app.get('/profile', (req, res) => {
  if (!req.session.user) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'profile.html'));
});

app.get('/staff', (req, res) => {
  if (!req.session.user) return res.redirect('/');
  if (!req.session.user.is_admin) return res.redirect('/dashboard');
  res.sendFile(path.join(__dirname, 'public', 'staff.html'));
});

app.get('/databases', (req, res) => {
  if (!req.session.user) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'databases.html'));
});

app.get('/docs', (req, res) => {
  if (!req.session.user) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'docs.html'));
});

app.get('/support', (req, res) => {
  if (!req.session.user) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'support.html'));
});

app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'public', '404.html')));

initPersistence().finally(() => {
  app.listen(PORT, () => {
    console.log('');
    console.log('  REALPECADO - Hospedagem de Bots Discord');
    console.log('  ========================================');
    console.log(`  ONLINE em: ${pg.isActive ? 'https://' + (process.env.RAILWAY_PUBLIC_DOMAIN || 'railway.app') : 'http://localhost:' + PORT}`);
    console.log(`  Banco de dados: ${pg.isActive ? 'PostgreSQL (Railway)' : 'local (arquivos)'}`);
    console.log('');
  });
});
