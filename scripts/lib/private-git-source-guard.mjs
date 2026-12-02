import {posix} from 'node:path';
import {selectPrivateGitSourceEnvironment} from './private-git-input-plan.mjs';
import {runPrivateSourceArtifactTask} from './private-source-artifact-task.mjs';

function reject(){throw new Error('SOURCE_GIT_GUARD_POLICY_UNVERIFIED');}
function path(value){
  return typeof value==='string'&&value.startsWith('/')&&value!=='/'&&posix.normalize(value)===value
    &&!value.endsWith('/')&&value.isWellFormed()&&Buffer.byteLength(value)<=4096&&!/[\x00-\x1f\x7f]/.test(value);
}

/**
 * INTERNAL creator factory. Policy must come from independently attested build
 * evidence and reviewed code, NEVER operator/CLI/environment overrides. This
 * function validates its shape, not its provenance. originalEnvironment is the
 * service's original process.env (injectable for isolated tests only). No
 * arbitrary task module, PID, cleanup path or timeout can be selected here.
 * ok:true only proves execution; source acceptance also requires value.clean
 * to be explicitly true. Dirty content must never pass on ok alone.
 * Caller adoption/target policy and full fault/capacity acceptance remain open.
 */
export function createPrivateGitSourceGuard(policy,originalEnvironment=process.env){
  let bound;
  try{
    const executable=policy?.executable,sha256=policy?.sha256,paths=policy?.paths;
    const config=paths?.config,attributes=paths?.attributes,execPath=paths?.execPath;
    if(!path(executable)||typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256)||![config,attributes,execPath].every(path))reject();
    bound={git:Object.freeze({path:executable,digest:sha256}),runtimePaths:Object.freeze({config,attributes,execPath})};
  }catch{reject();}
  return async function inspectSource(request,options={}){
    try{
      if(!request||typeof request!=='object'||!options||typeof options!=='object')throw Error();
      const {root,head,tree}=request,{signal}=options;
      if(!path(root)||typeof head!=='string'||typeof tree!=='string'||!/^[a-f0-9]{40}$/.test(head)||!/^[a-f0-9]{40}$/.test(tree)
        ||head==='0'.repeat(40)||tree==='0'.repeat(40))throw Error();
      // Minimize BEFORE serialization/IPC, never stringify process.env.
      const environment=selectPrivateGitSourceEnvironment(originalEnvironment);
      return await runPrivateSourceArtifactTask(new URL('./private-git-source-task.mjs',import.meta.url),
        JSON.stringify({root,head,tree,environment,...bound}),{timeoutMs:2000,signal});
    }catch{return Object.freeze({ok:false,reason:'source-configuration-unsupported'});}
  };
}
