const path = require('path');
const fs   = require('fs');

const MAIN_CANDIDATES = ['index.js', 'bot.js', 'main.js', 'app.js', 'src/index.js'];

function findMainFile(botDir) {
  const pkgPath = path.join(botDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg.main && fs.existsSync(path.join(botDir, pkg.main))) return pkg.main;
    } catch (_) {}
  }

  for (const f of MAIN_CANDIDATES) {
    if (fs.existsSync(path.join(botDir, f))) return f;
  }

  const found = [];
  const walk = (dir, depth) => {
    if (depth > 8) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (MAIN_CANDIDATES.includes(e.name)) found.push({ p: path.relative(botDir, full), depth });
    }
  };
  walk(botDir, 0);
  found.sort((a, b) => a.depth - b.depth || a.p.length - b.p.length);
  return found.length ? found[0].p : null;
}

function findPkgDir(botDir, mainFile) {
  if (mainFile) {
    let dir = path.dirname(path.join(botDir, mainFile));
    for (let i = 0; i < 6; i++) {
      if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  const result = [null];
  const walk = (dir, depth) => {
    if (result[0] || depth > 6) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (e.name === 'package.json') { result[0] = dir; return; }
    }
  };
  walk(botDir, 0);
  return result[0];
}

module.exports = { findMainFile, findPkgDir };
