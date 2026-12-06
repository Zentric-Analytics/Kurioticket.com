import {withPrivateGitMetadata} from './private-git-metadata.mjs';
import {withPrivateGitContext} from './private-git-context.mjs';
import {withPrivateGitExternalInputs} from './private-git-external-inputs.mjs';
import {planPrivateGitInputs,selectPrivateGitSourceEnvironment} from './private-git-input-plan.mjs';
import {privateGitIndexPaths} from './private-git-index-format.mjs';
import {planPrivateGitWorktreeAttributes,withPrivateGitWorktreeAttributeValidation} from './private-git-worktree-attributes.mjs';
import {mergePrivateGitAttributeFrames} from './private-git-attributes.mjs';
import {verifyPrivateGitExecutableSelection} from './private-git-executable-selection.mjs';
import {privateSourcePhaseLine} from './private-source-phase.mjs';

function reject(){throw new Error('SOURCE_GIT_TASK_REJECTED');}

/**
 * INTERNAL actor task, not a CLI. All source paths/bytes remain private.
 * The creator must bind git.digest and runtimePaths to independent executable/
 * build evidence; accepting task input is NOT that attestation. Expected HEAD
 * and tree come from the caller's protected artifact contract. No operator
 * may override binary/runtime paths. environment contains only approved
 * original PATH/HOME/XDG/Git selection settings, never arbitrary process.env.
 * The scratch receipt comes separately from the registered artifact actor.
 * Source snapshots are bounded change detectors, not an atomic lease.
 */
export default function privateGitSourceTask(input,{scratch}){
  const observe=phase=>{
    try{process.stdout.write(privateSourcePhaseLine(phase));}
    catch{/* Synchronous diagnostic sink failures cannot change source checks. */}
  };
  try{
    observe('source-start');
    if(!input||typeof input!=='object'||!input.git||typeof input.head!=='string'||typeof input.tree!=='string'
      ||!/^([a-f0-9]{40})$/.test(input.head)||!/^([a-f0-9]{40})$/.test(input.tree)
      ||input.head==='0'.repeat(40)||input.tree==='0'.repeat(40)||!scratch)reject();
    observe('source-plan');
    const environment=selectPrivateGitSourceEnvironment(input.environment);
    const plan=planPrivateGitInputs(input.root,environment,input.runtimePaths);
    verifyPrivateGitExecutableSelection(input.git.path,environment);
    observe('metadata-capture');
    const value=withPrivateGitMetadata(input.root,(metadata,lease)=>{
      observe('external-capture');
      return withPrivateGitExternalInputs(plan.paths,external=>{
      const context={git:input.git,lease,metadata,head:input.head,scratch};
      observe('context-prepare');
      const prepared=withPrivateGitContext({...context,config:'',attributes:Buffer.alloc(0)},view=>{
        if(view.head()!==input.head||view.tree()!==input.tree)reject();
        const selected=[];let configRecords=0;
        for(const file of plan.config){
          const captured=external.files.find(entry=>entry.path===file.path);if(!captured)reject();
          if(captured.exists){const layer=view.parseConfig(captured.bytes);selected.push(layer.config);configRecords+=layer.records;}
        }
        if(metadata.files.config){
          const local=view.parseConfig(metadata.files.config.bytes);selected.push(local.config);configRecords+=local.records;
        }
        if(configRecords>1024)reject();
        const headEntries=view.entries();
        observe('attributes-plan');
        const attributes=planPrivateGitWorktreeAttributes(input.root,headEntries.map(entry=>entry.path),privateGitIndexPaths(metadata.files.index.bytes));
        const frames=plan.attributes.flatMap(frame=>{
          const captured=external.files.find(entry=>entry.path===frame.path);if(!captured)reject();
          return captured.exists?[{role:frame.role,bytes:captured.bytes}]:[];
        });
        return {config:selected.join(''),attributes,merged:mergePrivateGitAttributeFrames(frames),configRecords,headEntries:headEntries.length};
      });
      // Unlike external config/default attributes, these remain live Git
      // worktree reads under held anchors, bounded by before/after validation.
      observe('worktree-bind');
      return withPrivateGitWorktreeAttributeValidation(prepared.attributes,worktree=>{
        // Acceptance limits, not peak retention: independent captures can
        // temporarily retain 16MiB file bytes +8MiB charged metadata before
        // this combined check (plus repository/index/context data and objects).
        if(external.totalBytes+worktree.totalBytes>8_388_608||external.metadataBytes+worktree.metadataBytes>4_194_304)reject();
        observe('context-compare');
        const result=withPrivateGitContext({...context,config:prepared.config,attributes:prepared.merged},view=>{
          if(view.head()!==input.head||view.tree()!==input.tree)reject();
          observe('worktree-compare');
          return {head:input.head,tree:input.tree,clean:view.compare(),diagnostics:view.diagnostics()};
        });
        return Object.freeze({...result,summary:Object.freeze({configFiles:plan.config.length+(metadata.files.config?1:0),configRecords:prepared.configRecords,
          externalFiles:external.files.length,attributeFiles:worktree.files.length,headEntries:prepared.headEntries,
          capturedFileBytes:external.totalBytes+worktree.totalBytes,capturedMetadataBytes:external.metadataBytes+worktree.metadataBytes})});
      });
    });});
    observe('source-finalize');
    verifyPrivateGitExecutableSelection(input.git.path,environment);return value;
  }catch{reject();}
}
