const express  = require('express');
const router   = express.Router();
const multer   = require('multer');
const path     = require('path');
const fs       = require('fs');
const crypto   = require('crypto');
const AdmZip   = require('adm-zip');
const { bots } = require('../database');
const { findMainFile, findPkgDir } = require('../mainDetect');

function genId() {
  return Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
}

function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Não autorizado' });
  next();
}

// Nome de arquivo aleatório — NUNCA usa o originalname no disco (evita path traversal)
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const tmp = path.join('./uploads', 'tmp');
    fs.mkdirSync(tmp, { recursive: true });
    cb(null, tmp);
  },
  filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.zip`)
});

const upload = multer({
  storage,
  limits: { fileSize: 800 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (file.originalname.endsWith('.zip') || file.mimetype === 'application/zip') cb(null, true);
    else cb(new Error('Apenas arquivos .zip são permitidos'));
  }
});

// Extrai o zip com segurança: bloqueia path traversal (zip-slip),
// limita tamanho total descomprimido e quantidade de arquivos.
const MAX_UNZIP_TOTAL = 1.2 * 1024 * 1024 * 1024;  // 1.2GB no total
const MAX_UNZIP_FILES = 2000;

function safeExtract(zip, botDir) {
  const root = path.resolve(botDir);
  let total = 0;
  const entries = zip.getEntries();
  if (entries.length > MAX_UNZIP_FILES) throw new Error('ZIP com arquivos demais');

  for (const entry of entries) {
    const raw = entry.entryName.replace(/\\/g, '/');
    if (raw.startsWith('/') || /^[a-zA-Z]:\//.test(raw)) throw new Error('ZIP com caminho absoluto');
    if (/\.\./.test(raw.split('/').filter(Boolean).join('/'))) {
      if (raw.split('/').some(seg => seg === '..')) throw new Error('ZIP com caminho inválido');
    }
    const clean = raw.split('/').filter(seg => seg !== '..').join('/');
    const target = path.resolve(root, clean);
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error('ZIP com caminho inválido');

    if (entry.isDirectory) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }

    const data = entry.getData();
    if (!data) continue;
    total += data.length;
    if (total > MAX_UNZIP_TOTAL) throw new Error('ZIP muito grande para descomprimir');

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}

// POST /bots/upload
router.post('/upload', requireAuth, upload.single('botzip'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado' });

  const botName = String(req.body.botName || '').trim().slice(0, 40);
  if (!botName) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: 'Nome do bot é obrigatório' });
  }
  if (/[\x00-\x1f\x7f<>"'`]/.test(botName)) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: 'Nome do bot contém caracteres inválidos' });
  }

  try {
    const botId  = genId();
    const botDir = path.resolve('./bots', String(req.session.user.discord_id), botId);
    if (!botDir.startsWith(path.resolve('./bots'))) throw new Error('Caminho inválido');
    fs.mkdirSync(botDir, { recursive: true });

    const zip = new AdmZip(req.file.path);
    safeExtract(zip, botDir);
    fs.unlinkSync(req.file.path);

    // Detecta arquivo principal (inclusive dentro de subpastas)
    let detectedMain = (mainFileRaw(req.body.mainFile) || findMainFile(botDir) || 'index.js');

    // Garante que o main file fica DENTRO da pasta do bot
    const mainAbs = path.resolve(botDir, detectedMain);
    if (mainAbs !== botDir && !mainAbs.startsWith(botDir + path.sep)) {
      detectedMain = findMainFile(botDir) || 'index.js';
    }

    const pkgDir  = findPkgDir(botDir, detectedMain);
    let hasPkg  = false;
    if (pkgDir && pkgDir.startsWith(botDir)) hasPkg = true;

    await bots.insert({
      id:          botId,
      user_id:     req.session.user.discord_id,
      name:        botName,
      status:      'offline',
      pid:         null,
      main_file:   detectedMain,
      upload_path: botDir,
      logs:        '',
      uptime:      0,
      started_at:  null,
      created_at:  new Date(),
      updated_at:  new Date(),
    });

    if (hasPkg) {
      const { exec } = require('child_process');
      appendLog(botId, '[SISTEMA] Instalando dependencias (npm install)...');
      exec('npm install --omit=dev --no-audit --no-fund', { cwd: pkgDir, maxBuffer: 8 * 1024 * 1024 }, (err) => {
        if (err) appendLog(botId, `[SISTEMA] Erro ao instalar deps: ${err.message}`);
        else     appendLog(botId, '[SISTEMA] Dependencias instaladas com sucesso');
      });
    }

    res.json({ success: true, botId, message: `Bot "${botName}" criado!`, mainFile: detectedMain, hasPkg });
  } catch (err) {
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    res.status(500).json({ error: 'Erro ao processar arquivo: ' + err.message });
  }
});

function mainFileRaw(v) {
  return String(v || '').trim();
}

async function appendLog(botId, msg) {
  try {
    const bot = await bots.findOne({ id: botId });
    if (!bot) return;
    const ts      = new Date().toLocaleTimeString('pt-BR');
    const newLogs = (bot.logs || '') + `\n[${ts}] ${msg}`;
    await bots.update({ id: botId }, { $set: { logs: newLogs.slice(-8000) } });
  } catch (_) {}
}

module.exports = router;
