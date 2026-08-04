const { spawn } = require('child_process');
const path      = require('path');
const fs        = require('fs');
const kill      = require('tree-kill');
const { bots }  = require('./database');
const { findMainFile, findPkgDir } = require('./mainDetect');

const activeProcesses = new Map(); // botId -> { process, startTime }

// Ambiente controlado do processo do bot: NÃO vaza segredos do servidor
// (tokens, secrets, credenciais de banco do painel). Só vars inofensivas.
const SAFE_ENV_KEYS = [
  'PATH', 'Path', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP',
  'COMSPEC', 'SystemRoot', 'OS', 'NODE_VERSION', 'LANG', 'LANGUAGE', 'LC_ALL'
];

function botEnv() {
  const env = {};
  for (const k of SAFE_ENV_KEYS) {
    if (process.env[k] !== undefined) env[k] = process.env[k];
  }
  env.NODE_ENV = process.env.NODE_ENV || 'production';
  return env;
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

async function startBot(bot) {
  if (activeProcesses.has(bot.id)) throw new Error('Bot já está rodando');

  const botDir = path.resolve(bot.upload_path);
  if (!fs.existsSync(botDir)) throw new Error('Pasta do bot não encontrada');

  // Garante que upload_path aponta pra dentro de ./bots (defesa contra path manipulado)
  const botsRoot = path.resolve('./bots');
  if (botDir !== botsRoot && !botDir.startsWith(botsRoot + path.sep)) {
    throw new Error('Caminho do bot inválido');
  }

  let mainFile = bot.main_file || 'index.js';
  let mainPath = path.resolve(botDir, mainFile);

  // main_file nunca pode sair da pasta do bot
  if (mainPath !== botDir && !mainPath.startsWith(botDir + path.sep)) {
    mainFile = 'index.js';
    mainPath = path.resolve(botDir, mainFile);
  }

  // Tenta redetectar automaticamente se o main_file salvo não existe mais
  if (!fs.existsSync(mainPath)) {
    const detected = findMainFile(botDir);
    if (detected) {
      mainFile = detected;
      mainPath = path.resolve(botDir, mainFile);
      if (mainPath !== botDir && !mainPath.startsWith(botDir + path.sep)) {
        throw new Error('Arquivo principal inválido');
      }
      await bots.update({ id: bot.id }, { $set: { main_file: mainFile } });
      appendLog(bot.id, `[SISTEMA] Arquivo principal corrigido para: ${mainFile}`);
    }
  }

  if (!fs.existsSync(mainPath)) throw new Error(`Arquivo "${mainFile}" não encontrado`);

  // Roda a partir da pasta do projeto (onde fica .env / package.json)
  let projectDir = findPkgDir(botDir, mainFile) || path.dirname(mainPath);
  if (projectDir !== botDir && !projectDir.startsWith(botDir + path.sep)) {
    projectDir = path.dirname(mainPath);
  }

  return new Promise((resolve, reject) => {
    appendLog(bot.id, `[SISTEMA] Iniciando: node ${mainFile}`);

    const proc = spawn('node', [mainPath], {
      cwd:   projectDir,
      env:   botEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    bots.update({ id: bot.id }, { $set: { status: 'starting', pid: proc.pid, started_at: new Date(), updated_at: new Date() } });

    activeProcesses.set(bot.id, { process: proc, startTime: Date.now() });

    let resolved = false;

    proc.stdout.on('data', d => { const m = d.toString().trim(); if (m) appendLog(bot.id, m); });
    proc.stderr.on('data', d => { const m = d.toString().trim(); if (m) appendLog(bot.id, `[ERR] ${m}`); });

    // Considera online após 2s sem crash
    setTimeout(async () => {
      if (!resolved && activeProcesses.has(bot.id)) {
        resolved = true;
        await bots.update({ id: bot.id }, { $set: { status: 'online', updated_at: new Date() } });
        appendLog(bot.id, '[SISTEMA] Bot ONLINE ✓');
        resolve();
      }
    }, 2000);

    proc.on('close', async code => {
      activeProcesses.delete(bot.id);
      await bots.update({ id: bot.id }, { $set: { status: 'offline', pid: null, updated_at: new Date() } });
      appendLog(bot.id, `[SISTEMA] Bot encerrado (codigo: ${code})`);
      if (!resolved) { resolved = true; reject(new Error(`Bot fechou com código ${code}`)); }
    });

    proc.on('error', async err => {
      activeProcesses.delete(bot.id);
      await bots.update({ id: bot.id }, { $set: { status: 'offline', pid: null } });
      appendLog(bot.id, `[SISTEMA] Erro: ${err.message}`);
      if (!resolved) { resolved = true; reject(err); }
    });
  });
}

async function stopBot(botId) {
  const entry = activeProcesses.get(botId);
  if (!entry) {
    await bots.update({ id: botId }, { $set: { status: 'offline', pid: null } });
    return;
  }
  return new Promise(resolve => {
    appendLog(botId, '[SISTEMA] Encerrando bot...');
    kill(entry.process.pid, 'SIGTERM', async () => {
      activeProcesses.delete(botId);
      await bots.update({ id: botId }, { $set: { status: 'offline', pid: null, updated_at: new Date() } });
      appendLog(botId, '[SISTEMA] Bot encerrado pelo usuario');
      resolve();
    });
  });
}

// Ao iniciar: marca todos offline
bots.update({}, { $set: { status: 'offline', pid: null } }, { multi: true }).catch(() => {});

// Atualiza uptime a cada 30s
setInterval(() => {
  for (const [botId, entry] of activeProcesses.entries()) {
    const uptime = Math.floor((Date.now() - entry.startTime) / 1000);
    bots.update({ id: botId }, { $set: { uptime } }).catch(() => {});
  }
}, 30000);

module.exports = { startBot, stopBot };
