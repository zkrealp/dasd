const express    = require('express');
const router     = express.Router();
const { users, bots, dbs, plans, purchases } = require('../database');
const botRunner  = require('../botRunner');
const discord    = require('../discord');
const fs         = require('fs');
const path       = require('path');
const { DatabaseSync } = require('node:sqlite');

const DBS_DIR = path.join(__dirname, '..', '..', 'data', 'dbs');
const pg = require('../pg');

function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Não autorizado' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Não autorizado' });
  if (!req.session.user.is_admin) return res.status(403).json({ error: 'Apenas staff' });
  next();
}

// GET /api/staffs — admin only
router.get('/staffs', requireAdmin, async (req, res) => {
  try {
    const all = await users.find({});
    res.json(all.map(u => {
      const { access_token, refresh_token, ...safe } = u;
      return {
        ...safe,
        is_admin: !!u.is_admin,
        is_owner: u.discord_id === process.env.ADMIN_DISCORD_ID
      };
    }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /api/staffs/:id — admin only (ajusta is_admin / plan)
router.put('/staffs/:id', requireAdmin, async (req, res) => {
  try {
    const target = await users.findOne({ id: req.params.id });
    if (!target) return res.status(404).json({ error: 'Usuário não encontrado' });
    if (target.discord_id === process.env.ADMIN_DISCORD_ID) {
      return res.status(400).json({ error: 'Não é possível alterar o dono' });
    }
    const set = {};
    if (typeof req.body.is_admin === 'boolean') set.is_admin = req.body.is_admin;
    if (typeof req.body.plan === 'string' && /^(free|pro|enterprise)$/.test(req.body.plan)) set.plan = req.body.plan;
    if (Object.keys(set).length === 0) return res.status(400).json({ error: 'Nada para atualizar' });
    await users.update({ id: target.id }, { $set: { ...set, updated_at: new Date() } });
    res.json({ success: true, user: { ...target, ...set } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/user
router.get('/user', requireAuth, async (req, res) => {
  try {
    const user = await users.findOne({ discord_id: req.session.user.discord_id });
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });
    const { access_token, refresh_token, ...safe } = user;
    res.json(safe);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/bots
router.get('/bots', requireAuth, async (req, res) => {
  try {
    const list = await bots.find({ user_id: req.session.user.discord_id }).sort({ created_at: -1 });
    res.json(list);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/bots/:id
router.get('/bots/:id', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    res.json(bot);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/bots/:id/start
router.post('/bots/:id/start', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    if (bot.status === 'online') return res.status(400).json({ error: 'Bot já está online' });
    await botRunner.startBot(bot);
    res.json({ success: true, message: 'Bot iniciado' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/bots/:id/stop
router.post('/bots/:id/stop', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    await botRunner.stopBot(bot.id);
    res.json({ success: true, message: 'Bot parado' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/bots/:id/restart
router.post('/bots/:id/restart', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    await botRunner.stopBot(bot.id);
    await new Promise(r => setTimeout(r, 1000));
    const updated = await bots.findOne({ id: bot.id });
    await botRunner.startBot(updated);
    res.json({ success: true, message: 'Bot reiniciado' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/bots/:id
router.delete('/bots/:id', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    try { await botRunner.stopBot(bot.id); } catch (_) {}
    if (bot.upload_path && fs.existsSync(bot.upload_path)) {
      fs.rmSync(bot.upload_path, { recursive: true, force: true });
    }
    await bots.remove({ id: bot.id }, {});
    res.json({ success: true, message: 'Bot deletado' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/bots/:id/logs
router.get('/bots/:id/logs', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    res.json({ logs: bot.logs || '' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /api/bots/:id
router.put('/bots/:id', requireAuth, async (req, res) => {
  try {
    const { name, main_file } = req.body;
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    await bots.update({ id: bot.id }, { $set: { name: name || bot.name, main_file: main_file || bot.main_file } });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---------- Gerenciador de arquivos do bot ----------

function resolveBotPath(bot, relPath) {
  const botDir = path.resolve(bot.upload_path);
  const rel = String(relPath || '').replace(/\\/g, '/');
  const target = path.resolve(botDir, rel);
  const root = process.platform === 'win32' ? botDir.toLowerCase() : botDir;
  const tgt  = process.platform === 'win32' ? target.toLowerCase() : target;
  if (tgt !== root && !tgt.startsWith(root + path.sep)) return null;
  return target;
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.github']);

// GET /api/bots/:id/files?path=... — lista pasta
router.get('/bots/:id/files', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    const dir = resolveBotPath(bot, req.query.path);
    if (!dir) return res.status(400).json({ error: 'Caminho inválido' });
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory())
      return res.status(404).json({ error: 'Pasta não encontrada' });

    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .filter(e => !(e.isDirectory() && SKIP_DIRS.has(e.name)))
      .map(e => {
        const full = path.join(dir, e.name);
        let size = 0;
        if (e.isFile()) { try { size = fs.statSync(full).size; } catch (_) {} }
        return { name: e.name, type: e.isDirectory() ? 'dir' : 'file', size };
      })
      .sort((a, b) =>
        (a.type === 'dir' ? 0 : 1) - (b.type === 'dir' ? 0 : 1) || a.name.localeCompare(b.name));

    res.json({ path: String(req.query.path || '').replace(/\\/g, '/'), entries });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/bots/:id/file?path=... — conteúdo de um arquivo de texto
router.get('/bots/:id/file', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    const file = resolveBotPath(bot, req.query.path);
    if (!file) return res.status(400).json({ error: 'Caminho inválido' });
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory())
      return res.status(404).json({ error: 'Arquivo não encontrado' });

    const size = fs.statSync(file).size;
    if (size > 5 * 1024 * 1024)
      return res.status(400).json({ error: 'Arquivo muito grande para editar (máx 5MB)' });

    const buf = fs.readFileSync(file);
    if (buf.includes(0)) return res.status(400).json({ error: 'Arquivo binário não pode ser editado' });

    res.json({ path: String(req.query.path || '').replace(/\\/g, '/'), name: path.basename(file), size, content: buf.toString('utf8') });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /api/bots/:id/file?path=... — salva (ou cria) arquivo de texto
router.put('/bots/:id/file', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    const rel = String(req.query.path || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (!rel || rel === '.') return res.status(400).json({ error: 'Nome de arquivo inválido' });

    const file = resolveBotPath(bot, rel);
    if (!file) return res.status(400).json({ error: 'Caminho inválido' });
    if (fs.existsSync(file) && fs.statSync(file).isDirectory())
      return res.status(400).json({ error: 'Não é possível salvar sobre uma pasta' });

    fs.mkdirSync(path.dirname(file), { recursive: true });
    const content = String(req.body.content ?? '');
    if (Buffer.byteLength(content, 'utf8') > 5 * 1024 * 1024)
      return res.status(400).json({ error: 'Arquivo muito grande para salvar (máx 5MB)' });
    fs.writeFileSync(file, content, 'utf8');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/bots/:id/file?path=... — apaga arquivo ou pasta vazia
router.delete('/bots/:id/file', requireAuth, async (req, res) => {
  try {
    const bot = await bots.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!bot) return res.status(404).json({ error: 'Bot não encontrado' });
    const file = resolveBotPath(bot, req.query.path);
    if (!file || file === path.resolve(bot.upload_path))
      return res.status(400).json({ error: 'Caminho inválido' });
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'Arquivo não encontrado' });

    if (fs.statSync(file).isDirectory()) fs.rmdirSync(file, { recursive: false });
    else fs.unlinkSync(file);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/stats
router.get('/stats', requireAuth, async (req, res) => {
  try {
    const all    = await bots.find({ user_id: req.session.user.discord_id });
    const online = all.filter(b => b.status === 'online').length;
    res.json({ totalBots: all.length, onlineBots: online });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/staffs/stats — admin only (contagem de pessoas / online / bots)
router.get('/staffs/stats', requireAdmin, async (req, res) => {
  try {
    const allUsers = await users.find({});
    const allBots  = await bots.find({});
    res.json({ users: allUsers.length, online: activeUsers.size, bots: allBots.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---------- Anúncios em tempo real (SSE) ----------
let lastAnnouncement = null;
const activeUsers = new Set();   // discord_ids com página aberta
const annClients  = new Set();   // conexões SSE ativas

// GET /api/announcements/stream — mantém conexão aberta e recebe avisos na hora
router.get('/announcements/stream', requireAuth, (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders();

  const id = req.session.user.discord_id;
  activeUsers.add(id);

  const send = (obj) => { try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch (_) {} };
  if (lastAnnouncement) send(lastAnnouncement);

  annClients.add(res);
  const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 25000);

  req.on('close', () => {
    clearInterval(hb);
    annClients.delete(res);
    activeUsers.delete(id);
  });
});

// POST /api/announcements — admin envia aviso pra todo mundo online agora
router.post('/announcements', requireAdmin, (req, res) => {
  const message = String(req.body.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Escreva uma mensagem' });
  const announcement = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    message,
    date: new Date(),
    author: req.session.user.username || 'admin'
  };
  lastAnnouncement = announcement;
  annClients.forEach(c => { try { c.write(`data: ${JSON.stringify(announcement)}\n\n`); } catch (_) {} });
  res.json({ success: true, announcement });
});

// ---------- Compras / Tickets de plano ----------
function genPurchaseId() {
  return Math.random().toString(36).substring(2, 8) + Date.now().toString(36);
}

function normalizePlanSlug(name) {
  const low = String(name || '').toLowerCase().trim();
  if (['free', 'pro', 'enterprise'].includes(low)) return low;
  return low.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'pro';
}

// POST /api/purchases — abre um ticket de compra no Discord e registra a compra pendente
router.post('/purchases', requireAuth, async (req, res) => {
  try {
    const user = await users.findOne({ discord_id: req.session.user.discord_id });
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });

    const plan = await plans.findOne({ id: String(req.body.planId || '') });
    if (!plan) return res.status(404).json({ error: 'Plano não encontrado' });
    if (!(plan.price > 0)) return res.status(400).json({ error: 'Plano gratuito não precisa de compra' });

    // Se já existe compra pendente, devolve o ticket existente
    const existing = await purchases.findOne({ discord_id: user.discord_id, status: 'pending' });
    if (existing) {
      return res.json({ success: true, ticketUrl: existing.ticket_url, existing: true, purchase: existing });
    }

    const channel = await discord.createPurchaseTicket({
      buyerName: user.username || 'usuario',
      buyerId: user.discord_id,
      planName: plan.name,
      price: plan.price,
      currency: plan.currency || 'R$'
    });

    const ticketUrl = `https://discord.com/channels/${channel.guild_id}/${channel.id}`;
    const rec = {
      id: genPurchaseId(),
      user_id: user.id,
      discord_id: user.discord_id,
      username: user.username,
      plan_id: plan.id,
      plan_name: plan.name,
      price: plan.price,
      currency: plan.currency || 'R$',
      channel_id: channel.id,
      guild_id: channel.guild_id,
      ticket_url: ticketUrl,
      status: 'pending',
      created_at: new Date(),
      updated_at: new Date()
    };
    await purchases.insert(rec);
    res.json({ success: true, ticketUrl, existing: false, purchase: rec });
  } catch (e) {
    res.status(502).json({ error: 'Erro ao abrir ticket no Discord: ' + e.message });
  }
});

// GET /api/purchases — admin: lista compras (pendentes primeiro)
router.get('/purchases', requireAdmin, async (req, res) => {
  try {
    const list = await purchases.find({});
    const sortVal = p => (p.status === 'pending' ? 0 : p.status === 'accepted' ? 1 : 2);
    list.sort((a, b) => sortVal(a) - sortVal(b) || new Date(b.created_at) - new Date(a.created_at));
    res.json(list);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/purchases/:id/accept — admin: confirma pagamento e ativa o plano
router.post('/purchases/:id/accept', requireAdmin, async (req, res) => {
  try {
    const p = await purchases.findOne({ id: req.params.id });
    if (!p) return res.status(404).json({ error: 'Compra não encontrada' });
    if (p.status !== 'pending') return res.status(400).json({ error: 'Essa compra já foi decidida' });

    const user = await users.findOne({ discord_id: p.discord_id });
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });

    const plan = await plans.findOne({ id: p.plan_id });
    const slug = normalizePlanSlug(p.plan_name);

    await users.update({ discord_id: user.discord_id }, {
      $set: {
        plan_id: p.plan_id,
        plan: slug,
        plan_name: p.plan_name,
        plan_features: (plan && plan.features) || [],
        plan_price: p.price,
        plan_currency: p.currency || 'R$',
        plan_active_until: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        updated_at: new Date()
      }
    });

    await purchases.update({ id: p.id }, {
      $set: { status: 'accepted', decided_at: new Date(), decided_by: req.session.user.discord_id, updated_at: new Date() }
    });

    try {
      await discord.sendChannelMessage(p.channel_id,
        `✅ **Pagamento confirmado!** O plano **${p.plan_name}** foi ativado para <@${user.discord_id}>. Obrigado!`);
    } catch (_) {}

    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/purchases/:id/reject — admin: recusa pagamento
router.post('/purchases/:id/reject', requireAdmin, async (req, res) => {
  try {
    const p = await purchases.findOne({ id: req.params.id });
    if (!p) return res.status(404).json({ error: 'Compra não encontrada' });
    if (p.status !== 'pending') return res.status(400).json({ error: 'Essa compra já foi decidida' });

    await purchases.update({ id: p.id }, {
      $set: { status: 'rejected', decided_at: new Date(), decided_by: req.session.user.discord_id, updated_at: new Date() }
    });

    try {
      await discord.sendChannelMessage(p.channel_id,
        `❌ **Pagamento não confirmado.** O ticket de compra do plano **${p.plan_name}** foi recusado. Fale com a staff se achar que é um engano.`);
    } catch (_) {}

    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/purchases/:id — admin: fecha o ticket e remove o registro
router.delete('/purchases/:id', requireAdmin, async (req, res) => {
  try {
    const p = await purchases.findOne({ id: req.params.id });
    if (!p) return res.status(404).json({ error: 'Compra não encontrada' });
    if (p.channel_id) { try { await discord.closeChannel(p.channel_id); } catch (_) {} }
    await purchases.remove({ id: p.id }, {});
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---------- Planos (custom) ----------
function parseFeatures(v) {
  const arr = Array.isArray(v) ? v : String(v || '').split('\n');
  return arr.map(f => String(f).trim()).filter(Boolean).slice(0, 12);
}

router.get('/plans', async (req, res) => {
  try {
    const list = await plans.find({}).sort({ price: 1 });
    res.json(list);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/plans', requireAdmin, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim().slice(0, 40);
    if (!name) return res.status(400).json({ error: 'Nome do plano obrigatório' });
    const price = parseFloat(req.body.price);
    if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Preço inválido' });
    const rec = {
      id: genDbId(),
      name,
      price,
      currency: 'R$',
      features: parseFeatures(req.body.features),
      featured: !!req.body.featured,
      custom: true,
      created_at: new Date()
    };
    await plans.insert(rec);
    res.json({ success: true, plan: rec });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/plans/:id', requireAdmin, async (req, res) => {
  try {
    const plan = await plans.findOne({ id: req.params.id });
    if (!plan) return res.status(404).json({ error: 'Plano não encontrado' });
    const set = {};
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim().slice(0, 40);
      if (!name) return res.status(400).json({ error: 'Nome do plano obrigatório' });
      set.name = name;
    }
    if (req.body.price !== undefined) {
      const price = parseFloat(req.body.price);
      if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Preço inválido' });
      set.price = price;
    }
    if (req.body.features !== undefined) set.features = parseFeatures(req.body.features);
    if (req.body.featured !== undefined) set.featured = !!req.body.featured;
    await plans.update({ id: plan.id }, { $set: set });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/plans/:id', requireAdmin, async (req, res) => {
  try {
    await plans.remove({ id: req.params.id }, {});
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---------- Databases (SQLite / MySQL / Postgres / etc.) ----------
function genDbId() {
  return Math.random().toString(36).substring(2, 8) + Date.now().toString(36);
}

const DB_TYPES = ['sqlite', 'mysql', 'postgresql', 'mariadb', 'mongodb', 'redis'];
const DB_DEFAULT_PORTS = {
  sqlite: null,
  mysql: '3306',
  postgresql: '5432',
  mariadb: '3306',
  mongodb: '27017',
  redis: '6379'
};

function sanitizeConnStr(v, max) {
  return String(v || '').trim().slice(0, max || 100);
}

router.get('/databases', requireAuth, async (req, res) => {
  try {
    const list = await dbs.find({ user_id: req.session.user.discord_id }).sort({ created_at: -1 });
    res.json(list);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/databases', requireAuth, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim().replace(/[^a-zA-Z0-9_\-]/g, '');
    if (!name) return res.status(400).json({ error: 'Nome inválido (use letras, números, - e _)' });

    let type = String(req.body.type || 'sqlite').toLowerCase();
    if (!DB_TYPES.includes(type)) type = 'sqlite';

    // Para SQLite: cria o arquivo físico
    let filename = null;
    let size = 0;
    if (type === 'sqlite') {
      fs.mkdirSync(DBS_DIR, { recursive: true });
      filename = req.session.user.discord_id + '_' + name + '.db';
      const file = path.join(DBS_DIR, filename);
      if (fs.existsSync(file)) return res.status(400).json({ error: 'Já existe um banco com esse nome' });
      const db = new DatabaseSync(file);
      db.exec('PRAGMA journal_mode = WAL;');
      db.close();
      await pg.backupDbFile(filename);
    } else {
      // Para servidores externos: valida duplicidade por nome+tipo
      const dup = await dbs.findOne({ user_id: req.session.user.discord_id, name, type });
      if (dup) return res.status(400).json({ error: 'Já existe um banco com esse nome e tipo' });
    }

    const conn = {
      host: sanitizeConnStr(req.body.host, 120) || 'localhost',
      port: sanitizeConnStr(req.body.port, 8) || (DB_DEFAULT_PORTS[type] || ''),
      username: sanitizeConnStr(req.body.username, 80),
      password: sanitizeConnStr(req.body.password, 120),
      dbname: sanitizeConnStr(req.body.dbname, 80) || name
    };

    const rec = {
      id: genDbId(),
      user_id: req.session.user.discord_id,
      name,
      type,
      filename,
      ...conn,
      size,
      created_at: new Date(),
      updated_at: new Date()
    };
    await dbs.insert(rec);
    res.json({ success: true, db: rec });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/databases/:id', requireAuth, async (req, res) => {
  try {
    const rec = await dbs.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!rec) return res.status(404).json({ error: 'Banco não encontrado' });
    await dbs.remove({ id: rec.id }, {});
    if (rec.filename) {
      const f = path.join(DBS_DIR, rec.filename);
      try { fs.rmSync(f, { force: true }); fs.rmSync(f + '-wal', { force: true }); fs.rmSync(f + '-shm', { force: true }); } catch (_) {}
      await pg.deleteDbFileBackup(rec.filename);
    }
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/databases/:id/download', requireAuth, (req, res) => {
  (async () => {
    const rec = await dbs.findOne({ id: req.params.id, user_id: req.session.user.discord_id });
    if (!rec) return res.status(404).json({ error: 'Banco não encontrado' });
    if (!rec.filename) return res.status(400).json({ error: 'Esse tipo de banco não possui arquivo local' });
    const f = path.join(DBS_DIR, rec.filename);
    if (!fs.existsSync(f)) return res.status(404).json({ error: 'Arquivo não existe' });
    res.download(f, rec.filename);
  })().catch(e => res.status(500).json({ error: e.message }));
});

module.exports = router;
