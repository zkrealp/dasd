const Datastore = require('nedb-promises');
const path = require('path');
const fs = require('fs');
const pg = require('./pg');

if (!fs.existsSync('./data')) fs.mkdirSync('./data', { recursive: true });

const users = Datastore.create({ filename: path.join('./data', 'users.db'), autoload: true });
const bots  = Datastore.create({ filename: path.join('./data', 'bots.db'),  autoload: true });
const dbs   = Datastore.create({ filename: path.join('./data', 'dbs.db'),   autoload: true });
const plans = Datastore.create({ filename: path.join('./data', 'plans.db'), autoload: true });
const purchases = Datastore.create({ filename: path.join('./data', 'purchases.db'), autoload: true });

// Índices únicos
users.ensureIndex({ fieldName: 'discord_id', unique: true });
bots.ensureIndex({ fieldName: 'id', unique: true });
dbs.ensureIndex({ fieldName: 'id', unique: true });
plans.ensureIndex({ fieldName: 'id', unique: true });
purchases.ensureIndex({ fieldName: 'id', unique: true });

// Planos padrão (criados só na primeira vez)
(async () => {
  try {
    const count = await plans.count({});
    if (count === 0) {
      await plans.insert([
        { id: 'plan-free', name: 'Free', price: 0, currency: 'R$', features: ['1 bot hospedado', 'RAM 256MB', 'Upload até 800MB', 'Logs em tempo real'], featured: false, custom: false, created_at: new Date() },
        { id: 'plan-pro', name: 'Pro', price: 15, currency: 'R$', features: ['5 bots hospedados', 'RAM 512MB por bot', 'Uptime garantido', 'Bancos de dados ilimitados', 'Suporte prioritário'], featured: true, custom: false, created_at: new Date() },
        { id: 'plan-ent', name: 'Enterprise', price: 40, currency: 'R$', features: ['Bots ilimitados', 'RAM 2GB por bot', 'SLA 99.9%', 'IP dedicado', 'Suporte 24/7'], featured: false, custom: false, created_at: new Date() }
      ]);
    }
  } catch (_) {}
})();

// ============================================================
// Persistência no Postgres (Railway)
// Quando DATABASE_URL existir, os dados são salvos também no
// Postgres e recarregados a cada deploy (o disco some no Railway).
// ============================================================
const COLLECTIONS = { users, bots, dbs, plans, purchases };
const persistTimers = {};

function schedulePersist(name) {
  if (!pg.isActive) return;
  if (persistTimers[name]) clearTimeout(persistTimers[name]);
  persistTimers[name] = setTimeout(async () => {
    try {
      const coll = COLLECTIONS[name];
      const docs = await coll.find({});
      await pg.persistCollection(name, docs);
    } catch (_) {}
  }, 250);
}

// Hook em insert/update/remove para sincronizar automaticamente
function hookCollection(name, coll) {
  const origInsert = coll.insert.bind(coll);
  const origUpdate = coll.update.bind(coll);
  const origRemove = coll.remove.bind(coll);

  coll.insert = async (...args) => {
    const r = await origInsert(...args);
    schedulePersist(name);
    return r;
  };
  coll.update = async (...args) => {
    const r = await origUpdate(...args);
    schedulePersist(name);
    return r;
  };
  coll.remove = async (...args) => {
    const r = await origRemove(...args);
    schedulePersist(name);
    return r;
  };
}

async function initPersistence() {
  if (!pg.isActive) return;
  try {
    await pg.ensureTables();

    // Restaura os arquivos .db (SQLite) dos usuários
    await pg.restoreDbFiles();

    for (const [name, coll] of Object.entries(COLLECTIONS)) {
      hookCollection(name, coll);
      const remote = await pg.loadCollection(name);
      if (Array.isArray(remote) && remote.length) {
        // Banco remoto é a fonte da verdade: substitui o conteúdo local
        await coll.remove({}, { multi: true });
        if (remote.length) await coll.insert(remote);
      } else {
        // Primeira vez: envia os dados locais (se houver) pro Postgres
        const docs = await coll.find({});
        await pg.persistCollection(name, docs);
      }
    }
    console.log('  [PG] Dados sincronizados com o PostgreSQL do Railway');
  } catch (e) {
    console.error('  [PG] Erro ao sincronizar:', e.message);
  }
}

module.exports = { users, bots, dbs, plans, purchases, initPersistence };
