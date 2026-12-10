'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function resolveCodexAuth(command = 'codex-auth', platform = process.platform) {
  if (/\.m?js$/i.test(command)) return { executable: process.execPath, prefixArgs: [command] };
  if (platform !== 'win32') return { executable: command, prefixArgs: [] };

  let resolved = command;
  if (!path.isAbsolute(command) && !command.includes(path.sep)) {
    const result = spawnSync('where.exe', [command], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 2_000,
    });
    if (result.status !== 0) return null;
    const candidates = String(result.stdout || '').split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    resolved = candidates.find(value => /\.exe$/i.test(value)) ||
      candidates.find(value => /\.(cmd|bat)$/i.test(value)) || candidates[0];
    if (!resolved) return null;
  }
  // `where.exe` may return the extensionless npm shim before its `.cmd` file.
  // Node cannot spawn that shim directly; resolve it to the real script first.
  if (!path.extname(resolved)) {
    const script = ['.exe', '.cmd', '.bat']
      .map(extension => `${resolved}${extension}`)
      .find(candidate => fs.existsSync(candidate));
    if (script) resolved = script;
  }
  if (/\.(cmd|bat)$/i.test(resolved)) {
    const packageEntry = path.join(path.dirname(resolved), 'node_modules', '@loongphy', 'codex-auth', 'bin', 'codex-auth.js');
    if (fs.existsSync(packageEntry)) return { executable: process.execPath, prefixArgs: [packageEntry] };
    return null;
  }
  if (!fs.existsSync(resolved)) return null;
  return { executable: resolved, prefixArgs: [] };
}

function runCodexAuth(command, args, options = {}) {
  const resolved = resolveCodexAuth(command);
  if (!resolved) return { status: 127, error: new Error('CODEX_AUTH_NOT_FOUND') };
  return spawnSync(resolved.executable, [...resolved.prefixArgs, ...args], {
    stdio: options.stdio || 'ignore',
    timeout: options.timeout || 60_000,
    windowsHide: true,
    encoding: options.encoding,
    env: options.env,
  });
}

module.exports = { resolveCodexAuth, runCodexAuth };
