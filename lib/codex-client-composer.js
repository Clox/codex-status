'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_BYTES = 6 * 1024 * 1024;
function attachmentInput(body = {}) {
  const images = body.images ?? [], files = body.files ?? [];
  if (!Array.isArray(images) || !Array.isArray(files) || images.length + files.length > 4)
    throw Error('INVALID_ATTACHMENTS');
  for (const url of images) {
    const match = typeof url === 'string' && url.length <= 2 * 1024 * 1024 &&
      /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
    if (!match || match[2].length % 4 !== 0) throw Error('INVALID_IMAGES');
    const bytes = Buffer.from(match[2], 'base64');
    const valid = match[1] === 'png' ? bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) :
      match[1] === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 :
      match[1] === 'gif' ? ['GIF87a','GIF89a'].includes(bytes.subarray(0,6).toString('ascii')) :
      bytes.subarray(0,4).toString('ascii') === 'RIFF' && bytes.subarray(8,12).toString('ascii') === 'WEBP';
    if (!valid) throw Error('INVALID_IMAGES');
  }
  for (const file of files) {
    if (!file || typeof file.name !== 'string' || !/^[^/\\\x00-\x1f\x7f]{1,120}$/.test(file.name) ||
      file.name === '.' || file.name === '..' || typeof file.text !== 'string' ||
      Buffer.byteLength(file.text) > 262144 || file.text.includes('\0')) throw Error('INVALID_FILES');
  }
  if (Buffer.byteLength(JSON.stringify({images,files})) > MAX_BYTES) throw Error('ATTACHMENTS_TOO_LARGE');
  return { images: [...images], files: files.map(({name,text})=>({name,text})) };
}
function draftValue(body) {
  if (typeof body.text !== 'string' || body.text.length > 100000) throw Error('INVALID_DRAFT');
  return { text:body.text, ...attachmentInput(body) };
}
function preferenceValues(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('INVALID_PREFERENCES');
  const result = {};
  for (const key of ['model','effort','mode']) {
    const value = input[key];
    if (value == null || value === '') continue;
    if (typeof value !== 'string' || value.length > (key === 'model' ? 100 : 20) || !/^[\w.:-]+$/.test(value))
      throw Error('INVALID_PREFERENCES');
    if (key === 'mode' && !['default','plan'].includes(value)) throw Error('INVALID_PREFERENCES');
    result[key] = value;
  }
  return result;
}
class ComposerStore {
  constructor(root) {
    this.root = path.join(root,'composer');
    fs.mkdirSync(this.root,{recursive:true,mode:0o700});
    fs.chmodSync(this.root,0o700);
  }
  file(key) { return path.join(this.root,crypto.createHash('sha256').update(key).digest('hex')+'.json'); }
  read(key, fallback) {
    try { return JSON.parse(fs.readFileSync(this.file(key),'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
  }
  write(key, revision, value, fallback) {
    const file = this.file(key), current = this.read(key,fallback);
    if (revision !== current.revision) throw Error('DRAFT_CONFLICT');
    const next = { ...value, revision:crypto.randomUUID(), updatedAt:Date.now() };
    const serialized=JSON.stringify(next);
    // Bound private storage, including attachments retained in other drafts.
    const files=fs.readdirSync(this.root).filter(n=>/^[a-f0-9]{64}\.json$/.test(n));
    if (!files.includes(path.basename(file)) && files.length>=2000) throw Error('DRAFT_STORAGE_FULL');
    let bytes=Buffer.byteLength(serialized);
    for (const name of files) if (name!==path.basename(file)) bytes+=fs.statSync(path.join(this.root,name)).size;
    if (bytes>128*1024*1024) throw Error('DRAFT_STORAGE_FULL');
    const tmp = file+'.'+crypto.randomUUID();
    let fd;
    try {
      fd=fs.openSync(tmp,'wx',0o600); fs.writeFileSync(fd,serialized); fs.fsyncSync(fd);
      fs.closeSync(fd); fd=null; fs.renameSync(tmp,file);
      const dir=fs.openSync(this.root,'r'); try {fs.fsyncSync(dir);} finally {fs.closeSync(dir);}
    } finally {
      if (fd != null) fs.closeSync(fd);
      try {fs.unlinkSync(tmp);} catch(error) {if(error.code!=='ENOENT') throw error;}
    }
    return next;
  }
}
module.exports = { ComposerStore, attachmentInput, draftValue, preferenceValues };
