'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { acquireOperationLock } = require('./codex-operation-lock');
const git = (cwd, args, options = {}) => execFileSync('git', ['-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C', cwd, ...args],
  { encoding:'utf8', stdio:['ignore','pipe','pipe'], timeout:60000, maxBuffer:128 * 1024 * 1024, ...options });
const common = cwd => fs.realpathSync(git(cwd, ['rev-parse','--path-format=absolute','--git-common-dir']).trim());
function configure(base, source) {
  const file = path.join(base, 'release-source.json');
  const temp = file + '.' + crypto.randomUUID();
  fs.writeFileSync(temp, JSON.stringify({ common:common(source) }), {mode:0o600,flag:'wx'});
  fs.renameSync(temp, file);
}
function digest(root) {
  const hash = crypto.createHash('sha256');
  function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      if (dir === root && name === 'prepared.json') continue;
      const file = path.join(dir,name), stat = fs.lstatSync(file);
      if (stat.isDirectory()) walk(file);
      else if (stat.isFile()) {
        hash.update(path.relative(root,file) + '\0' + (stat.mode & 0o777) + '\0' + stat.size + '\0');
        hash.update(fs.readFileSync(file));
      } else throw Error('RELEASE_UNSAFE_FILE');
    }
  }
  walk(root); return hash.digest('hex');
}
function list(base) {
  if (!base) return [];
  const releases = path.join(base,'releases');
  const link = name => { try { return fs.realpathSync(path.join(base,name)); } catch { return null; } };
  const current = link('current'), previous = link('previous');
  return fs.readdirSync(releases, {withFileTypes:true}).filter(d=>d.isDirectory() && /^release\.[A-Za-z0-9]+$/.test(d.name))
    .flatMap(d => {
      try {
        const c = JSON.parse(fs.readFileSync(path.join(releases,d.name,'prepared.json'),'utf8'));
        if (c.id !== d.name || !/^[a-f0-9]{40,64}$/.test(c.commit)) throw Error('RELEASE_INVALID');
        const location = path.join(releases,d.name);
        return [{ ...c, status: location === current ? 'active' : location === previous ? 'rollback' : 'prepared' }];
      }
      catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    }).sort((a,b)=>b.createdAt-a.createdAt);
}
function eligible(base, source) {
  if (!base) return false;
  try { return common(source) === JSON.parse(fs.readFileSync(path.join(base,'release-source.json'),'utf8')).common; }
  catch { return false; }
}
function prepare(base, source, threadId) {
  if (!base) throw Error('RELEASE_NOT_CONFIGURED');
  const config = JSON.parse(fs.readFileSync(path.join(base,'release-source.json'),'utf8'));
  if (common(source) !== config.common) throw Error('RELEASE_SOURCE_MISMATCH');
  if (git(source,['status','--porcelain','--untracked-files=normal']).trim()) throw Error('RELEASE_SOURCE_DIRTY');
  const commit = git(source,['rev-parse','HEAD']).trim();
  const releaseLock = acquireOperationLock(path.join(base,'release-prepare.lock'));
  let destination;
  try {
    const existing = list(base).find(r=>r.commit===commit);
    if (existing) { verify(base,existing.id); return existing; }
    const names = git(source,['ls-tree','-rz','--full-tree',commit,'--','bin','lib','web']);
    for (const entry of names.split('\0').filter(Boolean)) {
      const match = /^(100644|100755) blob [a-f0-9]+\t(.+)$/.exec(entry);
      if (!match || match[2].split('/').some(s=>!s || s==='.' || s==='..')) throw Error('RELEASE_UNSAFE_FILE');
    }
    const archive = git(source,['archive','--format=tar',commit,'--','bin','lib','web'],{encoding:null});
    destination = fs.mkdtempSync(path.join(base,'releases','release.'));
    execFileSync('tar',['-xf','-','-C',destination,'--no-same-owner'],{input:archive,timeout:60000});
    fs.writeFileSync(path.join(destination,'launcher'),git(source,['show',commit+':dev/codex-status-dev']),{mode:0o755});
    fs.mkdirSync(path.join(destination,'systemd'));
    fs.writeFileSync(path.join(destination,'systemd','codex-status-dev-mobile.service'),
      git(source,['show',commit+':systemd/codex-status-dev-mobile.service']));
    if (git(source,['ls-tree','--name-only',commit,'--','systemd/codex-status-dev-notifier.service']).trim())
      fs.writeFileSync(path.join(destination,'systemd','codex-status-dev-notifier.service'),
        git(source,['show',commit+':systemd/codex-status-dev-notifier.service']));
    fs.writeFileSync(path.join(destination,'commit'),commit+'\n');
    fs.writeFileSync(path.join(destination,'source-status'),'');
    execFileSync(process.execPath,['--check',path.join(destination,'bin','codex-client-daemon.js')]);
    execFileSync(process.execPath,['--check',path.join(destination,'lib','codex-client-manager.js')]);
    let branch = null;
    try { branch = git(source,['symbolic-ref','--quiet','--short','HEAD']).trim() || null; } catch {}
    const summary = git(source,['show','-s','--format=%s',commit]).trim().slice(0,500);
    let changes=null;
    try {
      const active=fs.readFileSync(path.join(base,'current','commit'),'utf8').trim();
      if (/^[a-f0-9]{40,64}$/.test(active)) {
        const files=git(source,['diff','--no-ext-diff','--no-textconv','--name-only','-z',active,commit,'--','bin','lib','web']);
        const subjects=git(source,['log','-10','--format=%s',active+'..'+commit,'--']).trim().split('\n').filter(Boolean);
        changes={baseCommit:active,filesChanged:files.split('\0').filter(Boolean).length,
          subjects:subjects.map(s=>s.slice(0,200))};
      }
    } catch {}
    const candidate = {id:path.basename(destination),commit,branch,summary,threadId,createdAt:Date.now(),
      changes,checks:[{name:'Node syntax',result:'passed'}],digest:digest(destination)};
    fs.writeFileSync(path.join(destination,'prepared.json'),JSON.stringify(candidate),{mode:0o600,flag:'wx'});
    return candidate;
  } catch (error) {
    if (destination) fs.rmSync(destination,{recursive:true,force:true});
    throw error;
  } finally { releaseLock(); }
}
function verify(base, id) {
  if (!/^release\.[A-Za-z0-9]+$/.test(id || '')) throw Error('RELEASE_INVALID');
  const root = path.join(base,'releases',id);
  if (!fs.lstatSync(root).isDirectory()) throw Error('RELEASE_INVALID');
  const candidate = JSON.parse(fs.readFileSync(path.join(root,'prepared.json'),'utf8'));
  if (candidate.id !== id || !/^[a-f0-9]{40,64}$/.test(candidate.commit) ||
      fs.readFileSync(path.join(root,'commit'),'utf8').trim() !== candidate.commit ||
      candidate.digest !== digest(root)) throw Error('RELEASE_CHANGED');
  return candidate;
}
module.exports = { configure, prepare, list, verify, eligible };
