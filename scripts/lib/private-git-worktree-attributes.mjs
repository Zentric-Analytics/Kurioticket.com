import {posix} from 'node:path';
import {capturePrivateGitExternalInputs,verifyPrivateGitExternalInputs} from './private-git-external-inputs.mjs';

function reject(){throw new Error('SOURCE_GIT_WORKTREE_ATTRIBUTES_UNSUPPORTED');}

/**
 * Pure INTERNAL plan for diff HEAD's supported HEAD/index path union. Every
 * applicable root/ancestor .gitattributes is included, including missing and
 * currently untracked files. A removed index path still comes from HEAD; an
 * added/intent/unmerged path still comes from index. This is not a capture or
 * mutation lease. Caller must bind both inputs to the same private comparison,
 * snapshot all planned presence/absence before and after use, and preserve
 * Git's index fallback when a worktree attribute file is absent.
 * Non-UTF8/control/noncanonical/deep paths explicitly reject, never normalize.
 */
export function planPrivateGitWorktreeAttributes(worktree,headPaths,indexPaths){
  try{
    if(typeof worktree!=='string'||!worktree.startsWith('/')||worktree==='/'||posix.normalize(worktree)!==worktree
      ||worktree.endsWith('/')||/[\x00-\x1f\x7f]/.test(worktree)||!worktree.isWellFormed()
      ||Buffer.byteLength(worktree)>4096||worktree.slice(1).split('/').length>64
      ||!Array.isArray(headPaths)||!Array.isArray(indexPaths)||headPaths.length>10000||indexPaths.length>10000)reject();
    const relative=new Set(['.gitattributes']),seen=new Set(),decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});let nameBytes=0;
    for(const bytes of [...headPaths,...indexPaths]){
      if(!Buffer.isBuffer(bytes)||bytes.length===0||bytes.length>4096)reject();
      nameBytes+=bytes.length;if(nameBytes>2_097_152)reject();
      const path=decoder.decode(bytes),parts=path.split('/');
      if(/[\x00-\x1f\x7f]/.test(path)||path.startsWith('/')||parts.length>64||parts.some(part=>!part||part==='.'||part==='..'))reject();
      if(seen.has(path))continue;seen.add(path);
      for(let count=1;count<parts.length;count++){
        relative.add(parts.slice(0,count).join('/')+'/.gitattributes');if(relative.size>1024)reject();
      }
    }
    const paths=[...relative].sort().map(path=>worktree+'/'+path);
    if(paths.some(path=>Buffer.byteLength(path)>4096||path.slice(1).split('/').length>64))reject();
    return Object.freeze(paths);
  }catch{reject();}
}

/**
 * LIVE worktree attribute change detection, not private-byte substitution.
 * Git must read the held worktree/index so missing files keep index fallback.
 * Before/after captures detect changes; they do not eliminate transient races.
 */
export function withPrivateGitWorktreeAttributeValidation(paths,consume){
  try{
    if(!Array.isArray(paths)||paths.length>1024||!paths.every(path=>typeof path==='string'&&path.endsWith('/.gitattributes'))
      ||typeof consume!=='function')reject();
    const before=capturePrivateGitExternalInputs(paths),value=consume(before);
    if(value&&typeof value.then==='function'){try{Promise.prototype.then.call(value,undefined,()=>{});}catch{}reject();}
    verifyPrivateGitExternalInputs(paths,before);return value;
  }catch{reject();}
}
