import {accessSync,constants,statSync,realpathSync} from 'node:fs';
import {posix} from 'node:path';

function reject(){throw new Error('SOURCE_GIT_EXECUTABLE_SELECTION_UNSUPPORTED');}
function canonical(path){
  return typeof path==='string'&&path.startsWith('/')&&posix.normalize(path)===path
    &&(path==='/'||!path.endsWith('/'))&&path.isWellFormed()&&Buffer.byteLength(path)<=4096
    &&!/[\x00-\x1f\x7f]/.test(path)&&path.slice(1).split('/').length<=64;
}

/**
 * INTERNAL Linux observation inside the supervised task. The effective first
 * executable regular `git` from the original PATH must resolve to the reviewed
 * canonical executable. Empty/relative/dot-component paths explicitly reject;
 * do not normalize across symlinks or infer a default when PATH is absent.
 * This does not attest bytes: the comparison context separately holds/hashes
 * the executable FD. Call before and after use; it is not an atomic PATH lease.
 * Paths and environment remain private, never diagnostic output.
 */
export function verifyPrivateGitExecutableSelection(expected,environment){
  try{
    if(process.platform!=='linux'||typeof process.getuid!=='function'||typeof process.geteuid!=='function'
      ||typeof process.getgid!=='function'||typeof process.getegid!=='function'
      ||process.getuid()!==process.geteuid()||process.getgid()!==process.getegid()
      ||!canonical(expected)||typeof environment?.PATH!=='string'
      ||!environment.PATH.isWellFormed()||Buffer.byteLength(environment.PATH)>4096)reject();
    const directories=environment.PATH.split(':');if(directories.length>128||!directories.every(canonical))reject();
    for(const directory of directories){
      const candidate=directory==='/'?'/git':directory+'/git';
      try{
        accessSync(candidate,constants.X_OK);if(!statSync(candidate).isFile())continue;
        if(realpathSync(candidate)!==expected)reject();return true;
      }catch(error){if(!['ENOENT','ENOTDIR','EACCES'].includes(error.code))throw error;}
    }
    reject();
  }catch{reject();}
}
