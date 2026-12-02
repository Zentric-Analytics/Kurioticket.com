import {posix} from 'node:path';
const {isAbsolute,normalize}=posix;

const unsupported='SOURCE_GIT_INPUT_PLAN_UNSUPPORTED',unverified='SOURCE_GIT_RUNTIME_PATHS_UNVERIFIED';
function reject(code=unsupported){throw new Error(code);}
const allowed=new Set(['GIT_CONFIG_SYSTEM','GIT_CONFIG_GLOBAL','GIT_CONFIG_NOSYSTEM','GIT_ATTR_NOSYSTEM','GIT_CONFIG_COUNT','GIT_EXEC_PATH']);
/** Select BEFORE serialization. Never read unrelated or diagnostic env values. */
export function selectPrivateGitSourceEnvironment(env){
  try{
    if(!env||typeof env!=='object'||Array.isArray(env)||Object.keys(env).length>512)reject();
    const selected=Object.create(null);
    for(const key of Object.keys(env)){
      if(key.startsWith('GIT_TRACE'))continue;
      if(key.startsWith('GIT_')&&!allowed.has(key))reject();
      if(!allowed.has(key)&&key!=='HOME'&&key!=='XDG_CONFIG_HOME'&&key!=='PATH')continue;
      const value=env[key];if(typeof value!=='string'||!value.isWellFormed()||Buffer.byteLength(value)>4096)reject();
      selected[key]=value;
    }
    return Object.freeze(selected);
  }catch{reject();}
}
function pathValue(value){
  if(typeof value!=='string'||!value||!value.isWellFormed()||Buffer.byteLength(value)>4096
    ||/[\x00-\x1f\x7f]/.test(value)||normalize(value)!==value||(value!=='/'&&value.endsWith('/'))
    ||value.split('/').some(part=>part==='.'||part==='..'))reject();
  return value;
}
function absolute(value,cwd){
  pathValue(value);const path=isAbsolute(value)?value:cwd+'/'+value;
  if(Buffer.byteLength(path)>4096||path.slice(1).split('/').length>64)reject();return path;
}
function append(base,suffix){return base===''||base==='/'?'/'+suffix:base+'/'+suffix;}
function bool(value){
  if(value===undefined)return false;
  if(typeof value!=='string')reject();
  const lower=value.toLowerCase();
  if(['1','true','yes','on'].includes(lower))return true;
  if(['','0','false','no','off'].includes(lower))return false;
  // Git accepts further integer forms, but this explicit subset does not infer
  // their values. Unsupported input rejects instead of changing file coverage.
  reject();
}

/**
 * Pure original-environment file planning for the supported Git2.39 contract.
 * runtimePaths is an INTERNAL build/runtime policy: the caller must bind it to
 * the selected executable independently. Never expose it as CLI/environment
 * overrides or treat accepting this object as verification of the binary.
 * Paths stay private. Local config/worktree attributes still require separate
 * repository capture; explicit core.attributesFile remains unsupported by the
 * comparison-config validator and must reject before this default plan is used.
 */
export function planPrivateGitInputs(cwd,env,runtimePaths){
  try{
    pathValue(cwd);if(!isAbsolute(cwd)||cwd==='/'||cwd.slice(1).split('/').length>64)reject();
    if(!env||typeof env!=='object'||Array.isArray(env)||Object.keys(env).length>512)reject();
    const get=key=>Object.hasOwn(env,key)?env[key]:undefined;
    for(const key of Object.keys(env)){
      if(!key.startsWith('GIT_'))continue;
      if(key.startsWith('GIT_TRACE'))continue; // diagnostic targets are suppressed separately
      if(!allowed.has(key)||typeof env[key]!=='string')reject();
    }
    if(get('GIT_CONFIG_COUNT')!==undefined&&get('GIT_CONFIG_COUNT')!=='0')reject();
    if(get('GIT_EXEC_PATH')!==undefined){
      const path=pathValue(get('GIT_EXEC_PATH'));
      if(!isAbsolute(path)||path!==runtimePaths?.execPath)reject(unverified);
    }
    const configDisabled=bool(get('GIT_CONFIG_NOSYSTEM')),attributesDisabled=bool(get('GIT_ATTR_NOSYSTEM'));
    const config=[],attributes=[];
    function add(list,role,value){list.push(Object.freeze({role,path:absolute(value,cwd)}));}
    function builtIn(kind){
      const path=runtimePaths?.[kind];if(typeof path!=='string'||!isAbsolute(path))reject(unverified);
      return absolute(path,cwd);
    }
    if(!configDisabled)add(config,'system-config',get('GIT_CONFIG_SYSTEM')??builtIn('config'));
    const rawHome=get('HOME'),rawXdg=get('XDG_CONFIG_HOME');
    if(rawHome!==undefined&&rawHome!=='')pathValue(rawHome);
    if(rawXdg!==undefined&&rawXdg!=='')pathValue(rawXdg);
    // Git distinguishes HOME absent from HOME="". The latter constructs
    // root-level /.gitconfig and /.config/... paths; never map it to cwd.
    const xdg=rawXdg!==undefined&&rawXdg!==''?rawXdg:rawHome!==undefined?append(rawHome,'.config'):null;
    if(get('GIT_CONFIG_GLOBAL')!==undefined)add(config,'explicit-global-config',get('GIT_CONFIG_GLOBAL'));
    else{
      if(xdg!==null)add(config,'xdg-config',append(xdg,'git/config'));
      if(rawHome!==undefined)add(config,'home-config',append(rawHome,'.gitconfig'));
    }
    if(!attributesDisabled)add(attributes,'system-attributes',builtIn('attributes'));
    if(xdg!==null)add(attributes,'global-attributes',append(xdg,'git/attributes'));
    return Object.freeze({config:Object.freeze(config),attributes:Object.freeze(attributes),
      paths:Object.freeze([...new Set([...config,...attributes].map(entry=>entry.path))]),
      requiresLocalConfig:true,requiresWorktreeAttributes:true,
      configSystemDisabled:configDisabled,attributesSystemDisabled:attributesDisabled});
  }catch(error){if(error instanceof Error&&[unsupported,unverified].includes(error.message))throw error;reject();}
}
