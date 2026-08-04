const { Pool } = require('pg');

// DATABASE_URL é fornecido pelo Railway quando você adiciona um banco PostgreSQL.
// Se não existir, o app roda em modo local (arquivos NeDB normais).
const DATABASE_URL =
  process.env.DATABASE_URL ||
  process.env.DATABASE_PUBLIC_URL ||
  process.env.POSTGRES_URL ||
  null;

let pool = null;

if (DATABASE_URL) {
  pool = new Pool({
    connectionString: DATABASE_URL,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 30000,
    max: 5,
    ssl: { rejectUnauthorized: false }
  });
}

async function ensureTables() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS collections (
      name TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS dbfiles (
      name TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
  `);
}

// Salva a coleção inteira (JSON) no Postgres
async function persistCollection(name, docs) {
  if (!pool) return;
  const data = JSON.stringify(docs);
  await pool.query(
    `INSERT INTO collections (name, data) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data`,
    [name, data]
  );
}

async function loadCollection(name) {
  if (!pool) return null;
  const r = await pool.query('SELECT data FROM collections WHERE name = $1', [name]);
  if (!r.rows[0]) return null;
  try { return JSON.parse(r.rows[0].data); } catch (_) { return null; }
}

async function backupDbFile(filename) {
  if (!pool) return;
  const fs = require('fs');
  const path = require('path');
  const file = path.join(__dirname, '..', 'data', 'dbs', filename);
  if (!fs.existsSync(file)) return;
  const data = fs.readFileSync(file).toString('base64');
  await pool.query(
    `INSERT INTO dbfiles (name, data) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data`,
    [filename, data]
  );
}

async function deleteDbFileBackup(filename) {
  if (!pool) return;
  await pool.query('DELETE FROM dbfiles WHERE name = $1', [filename]);
}

async function restoreDbFiles() {
  if (!pool) return;
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '..', 'data', 'dbs');
  fs.mkdirSync(dir, { recursive: true });
  const r = await pool.query('SELECT name, data FROM dbfiles');
  for (const row of r.rows) {
    try {
      fs.writeFileSync(path.join(dir, row.name), Buffer.from(row.data, 'base64'));
    } catch (_) {}
  }
}

module.exports = {
  pool,
  isActive: !!pool,
  DATABASE_URL,
  ensureTables,
  persistCollection,
  loadCollection,
  backupDbFile,
  deleteDbFileBackup,
  restoreDbFiles
};
