'use strict';
const fs=require('node:fs'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const {TextDecoder}=require('node:util');
function readProjectFile(root, relative) {
  if (typeof relative !== 'string' || relative.length > 500 || !relative ||
      path.isAbsolute(relative) || /[\x00-\x1f\\]/.test(relative)) throw Error('FILE_PATH_INVALID');
  const parts=relative.split('/');
  if (parts.some(p=>!p || p==='.' || p==='..' || p.toLowerCase()==='.git' ||
      /^(?:\.env(?:\.|$)|\.ssh$|\.aws$|\.codex$|\.netrc$|\.npmrc$|auth\.json$|credentials(?:\.|$)|secrets(?:\.|$))/i.test(p) ||
      /\.(?:pem|key|p12|pfx)$/i.test(p))) throw Error('FILE_PATH_INVALID');
  root=fs.realpathSync(root);
  let file=root;
  for (const part of parts) {
    file=path.join(file,part);
    if (fs.lstatSync(file).isSymbolicLink()) throw Error('FILE_PATH_INVALID');
  }
  try {
    execFileSync('git',['-c','core.fsmonitor=false','--literal-pathspecs','-C',root,'ls-files','--error-unmatch','--',relative],
      {stdio:'pipe',timeout:5000});
  } catch { throw Error('FILE_NOT_TRACKED'); }
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
    const actual=fs.realpathSync('/proc/self/fd/'+fd), stat=fs.fstatSync(fd);
    if (actual !== path.join(root,relative) || !stat.isFile() || stat.nlink !== 1 || stat.size > 262144)
      throw Error('FILE_NOT_ALLOWED');
    const buffer=Buffer.alloc(262145); let size=0, n;
    while(size<buffer.length && (n=fs.readSync(fd,buffer,size,buffer.length-size,null))) size+=n;
    if(size>262144 || buffer.subarray(0,size).includes(0)) throw Error('FILE_NOT_ALLOWED');
    let text;
    try { text=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,size)); }
    catch { throw Error('FILE_NOT_ALLOWED'); }
    return {name:path.basename(relative),text};
  } finally { fs.closeSync(fd); }
}
function reviewProjectDiff(root, baseBranch = null) {
  root=fs.realpathSync(root);
  const git=args=>execFileSync('git',['-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C',root,...args],
    {encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:10000,maxBuffer:1024*1024});
  try {
    if(fs.realpathSync(git(['rev-parse','--show-toplevel']).trim())!==root) throw Error('WORKTREE_PATH_CHANGED');
    let base='HEAD';
    if(baseBranch && baseBranch!=='HEAD') {
      if(!/^[A-Za-z0-9._/-]{1,160}$/.test(baseBranch) || baseBranch.includes('..') || baseBranch.startsWith('-'))
        throw Error('DIFF_UNAVAILABLE');
      const ref=baseBranch.startsWith('refs/') ? baseBranch :
        baseBranch.startsWith('origin/') ? 'refs/remotes/'+baseBranch : 'refs/heads/'+baseBranch;
      base=git(['rev-parse','--verify','--end-of-options',ref+'^{commit}']).trim();
    }
    const diff=git(['diff','--no-ext-diff','--no-textconv','--no-color',base,'--','.',
      ':(exclude,glob)**/.env*',':(exclude,glob)**/*.pem',':(exclude,glob)**/*.key',
      ':(exclude,glob)**/*.p12',':(exclude,glob)**/*.pfx',':(exclude,glob)**/auth.json',
      ':(exclude,glob)**/credentials*',':(exclude,glob)**/secrets*',':(exclude,glob)**/.npmrc',
      ':(exclude,glob)**/.netrc',':(exclude,glob)**/.ssh/**',':(exclude,glob)**/.aws/**',':(exclude,glob)**/.codex/**']);
    const status=git(['status','--porcelain=v1','--untracked-files=normal']);
    return {diff,status,base:baseBranch || 'HEAD'};
  } catch(error) {
    if(error.message==='WORKTREE_PATH_CHANGED') throw error;
    throw Error('DIFF_UNAVAILABLE');
  }
}
module.exports={readProjectFile,reviewProjectDiff};
