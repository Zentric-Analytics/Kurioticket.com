import { constants, openSync, closeSync, fstatSync, lstatSync, readSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isAbsolute, normalize, join } from 'node:path';

const fields = ['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs','rdev'];
const location = ['dev','ino','mode','uid','gid'];
function reject() { throw new Error('SOURCE_GIT_EXTERNAL_INPUT_UNSUPPORTED'); }
function equal(a,b,keys=fields) { return keys.every(key=>a[key]===b[key]); }
function identity(stat,keys=fields) { return Object.freeze(Object.fromEntries(keys.map(key=>[key,stat[key]]))); }
function anchor(fd,name) { return `/proc/self/fd/${fd}/${name}`; }
function allowedOwner(stat) { return stat.uid===0n || stat.uid===BigInt(process.getuid()); }
function fingerprint(value) {
  return JSON.stringify(value,(_key,item)=>typeof item==='bigint'?item.toString():item);
}
function validPath(path) {
  return typeof path==='string' && isAbsolute(path) && normalize(path)===path && path!=='/' && !path.endsWith('/')
    && path.isWellFormed() && Buffer.byteLength(path)<=4096 && path.slice(1).split('/').length<=64 && !/[\x00-\x1f\x7f]/.test(path);
}

/**
 * Internal Linux snapshots for a finite, independently planned input list.
 * No discovery or default-path inference occurs here. All paths and bytes are
 * private, never operator logging values. Source directories are anchored for
 * each capture; no descriptor lease survives return. External config/default
 * attribute consumers must use captured bytes under isolation. The dedicated
 * live-worktree attribute validator uses these low-level snapshots only for
 * before/after detection; it deliberately preserves Git worktree/index reads.
 */
export function capturePrivateGitExternalInputs(paths) {
  try {
    if (process.platform!=='linux' || typeof process.getuid!=='function' || !constants.O_DIRECTORY
      // Up to 1024 applicable worktree attribute files plus 16 separately
      // planned external/config inputs. Byte/ancestry/file limits still apply;
      // all filesystem work must remain inside whole-task supervision.
      || !constants.O_NOFOLLOW || !constants.O_NONBLOCK || !Array.isArray(paths) || paths.length>1040
      || !paths.every(validPath)) reject();
    let totalBytes=0,metadataBytes=0,ancestorRecords=0;
    function charge(value){metadataBytes+=Buffer.byteLength(fingerprint(value));if(metadataBytes>4_194_304)reject();}
    const files=[];
    for (const path of new Set(paths)) {
      const descriptors=[],ancestors=[];
      let fileFd;
      try {
        function directory(at,absolute) {
          const before=lstatSync(at,{bigint:true});
          if (!before.isDirectory() || !allowedOwner(before)) reject();
          const fd=openSync(at,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
          descriptors.push(fd);
          if (!equal(before,fstatSync(fd,{bigint:true}),location)) reject();
          const ancestor=Object.freeze({path:absolute,identity:identity(before,location)});
          if(++ancestorRecords>16384)reject();charge(ancestor);ancestors.push(ancestor);
          return {fd,before};
        }
        const parts=path.slice(1).split('/');
        let current=directory('/','/'),absolute='/',missing=false,leaf;
        for (let index=0;index<parts.length;index++) {
          const at=anchor(current.fd,parts[index]);
          let observed;
          try { observed=lstatSync(at,{bigint:true}); }
          catch (error) { if (error.code==='ENOENT') { missing=true;break; } throw error; }
          if (index===parts.length-1) { leaf={at,before:observed};break; }
          absolute=join(absolute,parts[index]);current=directory(at,absolute);
        }
        let bytes=null,fileIdentity=null,hash=null;
        if (!missing) {
          const stat=leaf.before;
          const nullDevice=path==='/dev/null' && stat.isCharacterDevice() && stat.uid===0n && stat.rdev===259n;
          if ((!stat.isFile() && !nullDevice) || !allowedOwner(stat) || stat.nlink!==1n || stat.size>1_048_576n) reject();
          const size=nullDevice?0:Number(stat.size);
          totalBytes+=size;if (totalBytes>8_388_608) reject();
          fileFd=openSync(leaf.at,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
          if (!equal(stat,fstatSync(fileFd,{bigint:true}))) reject();
          const data=Buffer.alloc(size+1);let count=0;
          while (count<data.length) {
            const received=readSync(fileFd,data,count,data.length-count,nullDevice?null:count);
            if (!received) break;count+=received;
          }
          if (count!==size || !equal(stat,fstatSync(fileFd,{bigint:true})) || !equal(stat,lstatSync(leaf.at,{bigint:true}))) reject();
          bytes=data.subarray(0,count);fileIdentity=identity(stat);hash=createHash('sha256').update(bytes).digest('hex');
        }
        const parentIdentity=identity(current.before);
        if (!equal(current.before,fstatSync(current.fd,{bigint:true}))) reject();
        for (const parent of ancestors) if (!equal(parent.identity,lstatSync(parent.path,{bigint:true}),location)) reject();
        charge({path,exists:!missing,hash,identity:fileIdentity,parentIdentity});
        files.push(Object.freeze({path,exists:!missing,bytes,hash,identity:fileIdentity,parentIdentity,
          ancestors:Object.freeze(ancestors)}));
      } finally {
        let failed=false;
        if (fileFd!==undefined) {try {closeSync(fileFd);}catch {failed=true;}}
        for (const fd of descriptors.reverse()) {try {closeSync(fd);}catch {failed=true;}}
        if (failed) reject();
      }
    }
    const digest=createHash('sha256');
    for (const file of files) digest.update(fingerprint({path:file.path,exists:file.exists,hash:file.hash,
      identity:file.identity,parentIdentity:file.parentIdentity,ancestors:file.ancestors})+'\n');
    return Object.freeze({files:Object.freeze(files),totalBytes,metadataBytes,digest:digest.digest('hex')});
  } catch {reject();}
}

export function verifyPrivateGitExternalInputs(paths,before) {
  try {
    const after=capturePrivateGitExternalInputs(paths);
    if (!before || before.digest!==after.digest || before.files.length!==after.files.length) reject();
    for (let index=0;index<after.files.length;index++) {
      const old=before.files[index],fresh=after.files[index];
      if (fresh.exists && (!Buffer.isBuffer(old.bytes) || !old.bytes.equals(fresh.bytes))) reject();
    }
  } catch {reject();}
}

/** Trusted synchronous captured-byte use; not an atomic or adversarial lease. */
export function withPrivateGitExternalInputs(paths,consume) {
  try {
    if (typeof consume!=='function') reject();
    const before=capturePrivateGitExternalInputs(paths),value=consume(before);
    if (value && typeof value.then==='function') {
      try {Promise.prototype.then.call(value,undefined,()=>{});}catch {/* not a native Promise */}
      reject();
    }
    verifyPrivateGitExternalInputs(paths,before);return value;
  } catch {reject();}
}
