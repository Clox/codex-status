'use strict';
const fs=require('node:fs'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const {TextDecoder}=require('node:util');
function allowedPath(relative) {
  if (typeof relative !== 'string' || relative.length > 500 || !relative ||
      path.isAbsolute(relative) || /[\x00-\x1f\x7f\\]/.test(relative)) return false;
  return !relative.split('/').some(p => !p || p === '.' || p === '..' || p.toLowerCase() === '.git' ||
    /^(?:\.env(?:\.|$)|\.ssh$|\.aws$|\.codex$|\.netrc$|\.npmrc$|auth\.json$|credentials(?:\.|$)|secrets(?:\.|$)|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|$))/i.test(p) ||
    /\.(?:pem|key|p12|pfx|kdbx)$/i.test(p));
}
function openProjectFile(root, relative, max) {
  if (!allowedPath(relative)) throw Error('FILE_PATH_INVALID');
  const parts=relative.split('/');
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
    if (actual !== path.join(root,relative) || !stat.isFile() || stat.nlink !== 1 || stat.size > max)
      throw Error('FILE_NOT_ALLOWED');
    return fd;
  } catch(error) {fs.closeSync(fd);throw error;}
}
function readProjectFile(root, relative) {
  const fd=openProjectFile(root,relative,262144);
  try {
    const buffer=Buffer.alloc(262145); let size=0, n;
    while(size<buffer.length && (n=fs.readSync(fd,buffer,size,buffer.length-size,null))) size+=n;
    if(size>262144 || buffer.subarray(0,size).includes(0)) throw Error('FILE_NOT_ALLOWED');
    let text;
    try { text=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,size)); }
    catch { throw Error('FILE_NOT_ALLOWED'); }
    return {name:path.basename(relative),text};
  } finally { fs.closeSync(fd); }
}
function readProjectArtifact(root,relative) {
  if (!allowedPath(relative)) throw Error('FILE_PATH_INVALID');
  const formats={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.pdf':'application/pdf'};
  const mime=formats[path.extname(relative).toLowerCase()];
  if (!mime) throw Error('ARTIFACT_TYPE_NOT_ALLOWED');
  const fd=openProjectFile(root,relative,2*1024*1024);
  try {
    const buffer=Buffer.alloc(2*1024*1024+1);let size=0,n;
    while(size<buffer.length && (n=fs.readSync(fd,buffer,size,buffer.length-size,null))) size+=n;
    if(size>2*1024*1024) throw Error('FILE_NOT_ALLOWED');
    const b=buffer.subarray(0,size);
    const valid=mime==='image/png' ? b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) :
      mime==='image/jpeg' ? b[0]===255 && b[1]===216 && b[2]===255 :
      mime==='image/webp' ? b.subarray(0,4).toString('ascii')==='RIFF' && b.subarray(8,12).toString('ascii')==='WEBP' :
      b.subarray(0,5).toString('ascii')==='%PDF-';
    if (!valid) throw Error('ARTIFACT_TYPE_NOT_ALLOWED');
    return {name:path.basename(relative),mime,dataUrl:'data:'+mime+';base64,'+b.toString('base64')};
  } finally {fs.closeSync(fd);}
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
    const names=git(['diff','--no-ext-diff','--no-textconv','--no-renames','--name-only','-z',base,'--'])
      .split('\0').filter(allowedPath);
    if (names.length > 1000) throw Error('DIFF_UNAVAILABLE');
    const diff=names.length ? git(['--literal-pathspecs','diff','--no-ext-diff','--no-textconv','--no-renames',
      '--no-color',base,'--',...names]) : '';
    const status=git(['status','--porcelain=v1','-z','--no-renames','--untracked-files=all'])
      .split('\0').filter(entry => entry.length > 3 && allowedPath(entry.slice(3)))
      .map(entry => entry.slice(0,3) + entry.slice(3)).join('\n');
    // Commit metadata is returned separately from the patch.
    const raw=git(['log','-10','-z','--format=%H%x00%aI%x00%s',base === 'HEAD' ? 'HEAD' : base+'..HEAD','--']).split('\0');
    const history=[];
    for (let i=0;i+2<raw.length;i+=3) {
      if (/^[a-f0-9]{40,64}$/.test(raw[i])) history.push({commit:raw[i],at:raw[i+1],title:raw[i+2].slice(0,300)});
    }
    return {diff,status,files:names,commits:history,base:baseBranch || 'HEAD'};
  } catch(error) {
    if(error.message==='WORKTREE_PATH_CHANGED') throw error;
    throw Error('DIFF_UNAVAILABLE');
  }
}
module.exports={readProjectFile,readProjectArtifact,reviewProjectDiff,allowedPath};
