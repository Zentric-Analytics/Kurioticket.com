import {posix} from 'node:path';
import {createPrivateGitSourceGuard} from './private-git-source-guard.mjs';
import {stagingSourceFailure,stagingSourceFailureCategory,stagingSourceFailurePhase} from './private-git-source-failure.mjs';

const profile=Object.freeze({executable:'/usr/bin/git',sha256:'2540879925a6881e3877ff7e3330746ba3027b04edf16a3a12dccd1644c4f32d',
  paths:Object.freeze({config:'/etc/gitconfig',attributes:'/etc/gitattributes',execPath:'/usr/lib/git-core'})});
const services=Object.freeze({catalog:'srv-dabmo50jo6nc73881d60',historical:'srv-d9qisaaju40c73bbago0'});
function reject(){throw new Error('STAGING_SOURCE_GUARD_FAILED');}

/**
 * Fixed INTERNAL profile from independent target descriptor hashes, official
 * Debian package/build rules and pinned upstream path resolution. No version,
 * environment or CLI can supply a different digest/path. See the repository
 * source-guard documentation. Fresh execution still validates bytes, original
 * PATH/config/attributes and source state; this constant is not a live attestation.
 */
export function stagingGitRuntimePolicy(role,environment){
  try{
    if(!Object.hasOwn(services,role)||environment?.RENDER!=='true'||environment.GITHUB_ACTIONS==='true'
      ||environment.RENDER_SERVICE_ID!==services[role])reject();
    return profile;
  }catch{reject();}
}

/** inspect injection is for isolated tests only; no CLI/environment seam. */
export async function verifyStagingDiagnosticSource(role,expected,environment,inspect){
  try{
    const policy=stagingGitRuntimePolicy(role,environment);
    if(!expected||typeof expected.root!=='string'||!expected.root.startsWith('/')||expected.root==='/'
      ||posix.normalize(expected.root)!==expected.root||Buffer.byteLength(expected.root)>4096
      ||typeof expected.sourceSha!=='string'||typeof expected.sourceTree!=='string'
      ||!/^[a-f0-9]{40}$/.test(expected.sourceSha)||!/^[a-f0-9]{40}$/.test(expected.sourceTree)
      ||expected.sourceSha==='0'.repeat(40)||expected.sourceTree==='0'.repeat(40))reject();
    const guard=inspect??createPrivateGitSourceGuard(policy,environment);
    if(typeof guard!=='function')reject();
    const result=await guard({root:expected.root,head:expected.sourceSha,tree:expected.sourceTree});
    if(result?.ok!==true){
      // Actor reasons are advisory diagnostics, never acceptance. Read only a
      // data property; malformed/unknown results collapse to a fixed category.
      const descriptor=result&&typeof result==='object'?Object.getOwnPropertyDescriptor(result,'reason'):undefined;
      const phase=result&&typeof result==='object'?Object.getOwnPropertyDescriptor(result,'phase'):undefined;
      throw stagingSourceFailure(descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined,
        phase&&Object.hasOwn(phase,'value')?phase.value:undefined);
    }
    if(result.value?.clean!==true||result.value.head!==expected.sourceSha||result.value.tree!==expected.sourceTree)reject();
    return Object.freeze({sourceSha:result.value.head,sourceTree:result.value.tree});
  }catch(error){throw stagingSourceFailure(stagingSourceFailureCategory(error),stagingSourceFailurePhase(error));}
}
