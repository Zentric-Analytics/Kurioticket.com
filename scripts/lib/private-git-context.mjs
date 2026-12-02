import {constants,openSync,closeSync,readSync,writeSync,fstatSync,lstatSync,mkdtempSync,mkdirSync,
  realpathSync,rmSync,opendirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {join,posix} from 'node:path';
import {privateGitComparisonConfig} from './private-git-comparison-config.mjs';
import {inspectPrivateGitIndexFormat} from './private-git-index-format.mjs';
import {stampPrivateGitIndex} from './private-git-index-timestamp.mjs';
import {inspectPrivateGitPackedRefs} from './private-git-packed-refs.mjs';
import {inspectPrivateGitShallow,privateGitShallowMaximumBytes} from './private-git-shallow.mjs';

const fields=['dev','ino','mode','uid','gid','nlink','size','mtimeNs','ctimeNs'];
const directories=['home','xdg','git-helpers','objects','objects/info','refs'];
const fileCaps=new Map([['HEAD',41],['config',66_048],['attributes',2_097_154],['objects/info/alternates',4096],['index',1_048_576],['index.lock',0],['shallow',privateGitShallowMaximumBytes]]);
function reject(){throw new Error('PRIVATE_GIT_CONTEXT_REJECTED');}
function equal(a,b,keys=fields){return keys.every(key=>a[key]===b[key]);}
function hash(bytes){return createHash('sha256').update(bytes).digest('hex');}
function anchor(path){
  if(typeof path!=='string'||path.length>128||!new RegExp(`^/proc/${process.pid}/fd/[0-9]+/\\.$`).test(path))reject();
  const stat=lstatSync(path,{bigint:true});if(!stat.isDirectory()||stat.uid!==BigInt(process.getuid()))reject();return path;
}
function boundedLayout(root,complete,shallowExpected=false){
  const seen=new Set();let total=0;
  function walk(directory,prefix=''){
    let iterator;
    try{
      iterator=opendirSync(directory);let entry,count=0;
      while((entry=iterator.readSync())!==null){
        if(++count>16||seen.size>=13)reject();const name=prefix+entry.name;
        if(!directories.includes(name)&&!fileCaps.has(name))reject();seen.add(name);
        const path=join(root,name),stat=lstatSync(path,{bigint:true});if(stat.uid!==BigInt(process.getuid()))reject();
        if(directories.includes(name)){
          if(!stat.isDirectory()||(stat.mode&0o777n)!==0o700n)reject();walk(path,name+'/');
        }else{
          if(!stat.isFile()||stat.nlink!==1n||(stat.mode&0o777n)!==0o600n||stat.size>BigInt(fileCaps.get(name)))reject();
          total+=Number(stat.size);if(total>4_194_304)reject();
        }
      }
    }finally{if(iterator){try{iterator.closeSync();}catch{reject();}}}
  }
  walk(root);
  if(complete&&(seen.has('shallow')!==shallowExpected
    ||seen.size!==directories.length+fileCaps.size-(shallowExpected?0:1)))reject();
}
/** Internal cleanup-policy inspection; caller must establish ownership/no writers. */
export function verifyPrivateGitContextLayout(root,complete=false){
  if(process.platform!=='linux'||typeof root!=='string'||typeof complete!=='boolean')reject();
  try{boundedLayout(root,complete);}catch{reject();}
}
function generatedConfig(value){
  if(typeof value!=='string'||Buffer.byteLength(value)>65_536)reject();
  const records=value.match(/\[core\]\n\t[a-z]+ = [a-z0-9]+\n/g)??[];
  if(records.length>1024||records.join('')!==value)reject();
  for(const record of records){const match=/\t([a-z]+) = ([a-z0-9]+)\n/.exec(record);
    privateGitComparisonConfig(Buffer.from(`core.${match[1]}\n${match[2]}\0`));}
  return value;
}
function sourceHead(metadata){
  function content(file){if(!file||!Buffer.isBuffer(file.bytes)||hash(file.bytes)!==file.digest)reject();return file.bytes;}
  const packed=metadata?.files?.['packed-refs'];
  if(packed)inspectPrivateGitPackedRefs(content(packed));
  const bytes=content(metadata?.files?.HEAD);if(bytes.length>4096||[...bytes].some(byte=>byte>127))reject();
  const value=bytes.toString('ascii'),direct=/^([a-f0-9]{40})\n?$/.exec(value);
  if(direct)return direct[1];
  const symbolic=/^ref: (refs\/[A-Za-z0-9._/-]+)\n?$/.exec(value);if(!symbolic)reject();const name=symbolic[1];
  if(name.includes('..')||name.includes('//')||name.endsWith('/')||name.endsWith('.')
    ||name.split('/').some(part=>part.startsWith('.')||part.endsWith('.lock')))reject();
  const loose=metadata.files[name];
  if(loose){const oid=content(loose);if(oid.length>41||[...oid].some(byte=>byte>127))reject();
    const match=/^([a-f0-9]{40})\n?$/.exec(oid.toString('ascii'));if(!match)reject();return match[1];}
  if(packed){const line=content(packed).toString('ascii').split('\n').find(line=>line.slice(41)===name&&/^[a-f0-9]{40} /.test(line));
    if(line)return line.slice(0,40);}
  reject();
}
function readHash(fd,stat,limit){
  if(!stat.isFile()||stat.nlink!==1n||stat.size<0n||stat.size>BigInt(limit))reject();
  const buffer=Buffer.alloc(65_536),digest=createHash('sha256');let offset=0;
  while(offset<Number(stat.size)){
    const count=readSync(fd,buffer,0,Math.min(buffer.length,Number(stat.size)-offset),offset);
    if(!count)reject();digest.update(buffer.subarray(0,count));offset+=count;
  }
  if(readSync(fd,buffer,0,1,offset)!==0||!equal(stat,fstatSync(fd,{bigint:true})))reject();
  return digest.digest('hex');
}

/**
 * INTERNAL trusted synchronous comparison context, not a complete source guard.
 * git.digest must come from independent executable attestation, never operator
 * input. lease must remain live in withPrivateGitMetadata. Caller must prove
 * all config/attribute/environment inputs beforehand. Passed metadata must come
 * from the still-live repository scope; source HEAD and packed refs are checked.
 * Only fixed read/compare commands are exposed. Invoke inside the supervised
 * task; normal finally cleanup is not yet a creator-death artifact coordinator.
 */
export function withPrivateGitContext({git,lease,metadata,head,config,attributes,scratch},consume){
  let binaryFd,root,rootIdentity;const manifest=new Map();
  try{
    if(process.platform!=='linux'||typeof process.getuid!=='function'||!constants.O_NOFOLLOW||!constants.O_NONBLOCK
      ||typeof consume!=='function'||typeof head!=='string'||!/^[a-f0-9]{40}$/.test(head)||head==='0'.repeat(40)
      ||!git||typeof git.path!=='string'||!posix.isAbsolute(git.path)||posix.normalize(git.path)!==git.path
      ||typeof git.digest!=='string'||!/^[a-f0-9]{64}$/.test(git.digest))reject();
    const worktree=anchor(lease?.worktreePath),objects=anchor(lease?.objectsPath);
    if(sourceHead(metadata)!==head)reject();const index=metadata?.files?.index;
    if(!index||!Buffer.isBuffer(index.bytes)||index.bytes.length>1_048_576||typeof index.digest!=='string'
      ||index.identity?.uid!==BigInt(process.getuid())||index.identity?.nlink!==1n)reject();
    const indexBytes=Buffer.from(index.bytes);if(hash(indexBytes)!==index.digest)reject();
    inspectPrivateGitIndexFormat(indexBytes);config=generatedConfig(config);
    const shallow=metadata?.files?.shallow;let shallowBytes=null;
    if(shallow){
      if(!Buffer.isBuffer(shallow.bytes)||hash(shallow.bytes)!==shallow.digest
        ||shallow.identity?.uid!==BigInt(process.getuid())||shallow.identity?.nlink!==1n)reject();
      inspectPrivateGitShallow(shallow.bytes);shallowBytes=Buffer.from(shallow.bytes);
    }
    if(!Buffer.isBuffer(attributes)||attributes.length>2_097_154)reject();const attributeBytes=Buffer.from(attributes);
    const binaryBefore=lstatSync(git.path,{bigint:true});
    if(!binaryBefore.isFile()||![0n,BigInt(process.getuid())].includes(binaryBefore.uid)||!(binaryBefore.mode&0o111n)
      ||(binaryBefore.mode&0o6022n))reject();
    binaryFd=openSync(git.path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    if(!equal(binaryBefore,fstatSync(binaryFd,{bigint:true})))reject();
    const magic=Buffer.alloc(4);if(readSync(binaryFd,magic,0,4,0)!==4||!magic.equals(Buffer.from([0x7f,69,76,70])))reject();
    if(readHash(binaryFd,binaryBefore,16_777_216)!==git.digest)reject();
    const temp=lstatSync('/tmp',{bigint:true});if(!temp.isDirectory()||![0n,BigInt(process.getuid())].includes(temp.uid)
      ||((temp.mode&0o022n)&&!(temp.mode&0o1000n)))reject();
    // The source actor supplies this creator-allocated root only after its
    // separate supervisor has acknowledged cleanup ownership. Identity checks
    // here do not replace that handshake. Standalone allocation remains for
    // narrow component callers/tests, not the final forced-exit source adapter.
    let prefix='/tmp/kt-private-source-';
    if(scratch!==undefined){
      if(!scratch||typeof scratch.path!=='string'||!/^\/tmp\/kt-source-task-[A-Za-z0-9]{6}$/.test(scratch.path)
        ||!['dev','ino','uid'].every(key=>typeof scratch[key]==='string'&&/^\d{1,20}$/.test(scratch[key])))reject();
      const parent=lstatSync(scratch.path,{bigint:true});
      if(!parent.isDirectory()||String(parent.dev)!==scratch.dev||String(parent.ino)!==scratch.ino
        ||String(parent.uid)!==scratch.uid||parent.uid!==BigInt(process.getuid())||(parent.mode&0o777n)!==0o700n
        ||realpathSync(scratch.path)!==scratch.path)reject();
      let iterator;try{iterator=opendirSync(scratch.path);if(iterator.readSync()!==null)reject();}
      finally{if(iterator)iterator.closeSync();}
      prefix=join(scratch.path,'context-');
    }
    root=mkdtempSync(prefix);rootIdentity=lstatSync(root,{bigint:true});
    if(!rootIdentity.isDirectory()||rootIdentity.uid!==BigInt(process.getuid())||(rootIdentity.mode&0o777n)!==0o700n||realpathSync(root)!==root)reject();
    for(const name of directories)mkdirSync(join(root,name),{mode:0o700});
    function write(name,bytes,stamp){
      let fd;
      try{
        fd=openSync(join(root,name),'wx+',0o600);let offset=0;
        while(offset<bytes.length){const count=writeSync(fd,bytes,offset,bytes.length-offset);if(!count)reject();offset+=count;}
        if(stamp!==undefined)stampPrivateGitIndex(fd,stamp);
        const stat=fstatSync(fd,{bigint:true});if(stat.uid!==BigInt(process.getuid())||(stat.mode&0o777n)!==0o600n)reject();
        const digest=readHash(fd,stat,2_097_154);if(digest!==hash(bytes))reject();manifest.set(name,{stat,digest});
      }finally{if(fd!==undefined){try{closeSync(fd);}catch{reject();}}}
    }
    write('HEAD',Buffer.from(head+'\n'));
    // Git must see the same captured shallow boundaries from its first startup,
    // including bootstrap parsing. Never fetch or alter the original checkout.
    if(shallowBytes)write('shallow',shallowBytes);
    write('config',Buffer.from('[core]\n\trepositoryformatversion = 0\n\tbare = false\n'+config+'[core]\n\tattributesfile = '+join(root,'attributes')+'\n'));
    write('attributes',attributeBytes);write('objects/info/alternates',Buffer.from(objects+'\n'));
    write('index',indexBytes,index.identity.mtimeNs);write('index.lock',Buffer.alloc(0));
    const env={PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C',HOME:join(root,'home'),XDG_CONFIG_HOME:join(root,'xdg'),
      GIT_DIR:root,GIT_COMMON_DIR:root,GIT_WORK_TREE:worktree,GIT_INDEX_FILE:join(root,'index'),GIT_EXEC_PATH:join(root,'git-helpers'),
      GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_ATTR_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',
      GIT_TRACE:'0',GIT_TRACE2:'0',GIT_TRACE2_PERF:'0',GIT_TRACE2_EVENT:'0',GIT_TRACE2_CONFIG_PARAMS:'',GIT_TRACE2_ENV_VARS:''};
    const executable=`/proc/${process.pid}/fd/${binaryFd}`;
    const diagnostics=[];let commands=0;
    function parseConfig(raw){
      try{
        if(++commands>16||!Buffer.isBuffer(raw)||raw.length>1_048_576)reject();
        // Startup reads only this already-created safe private context. The
        // captured original file is stdin data, never a path reopened by Git.
        // --no-includes applies to builtin parsing; private startup isolation
        // is what prevents early include reads before that option is handled.
        const result=spawnSync(executable,['config','--file','-','--no-includes','--null','--list'],
          {cwd:root,env,input:Buffer.from(raw),timeout:2000,maxBuffer:65536,stdio:['pipe','pipe','pipe']});
        if(result.error||result.signal||result.status!==0||!Buffer.isBuffer(result.stdout)
          ||!Buffer.isBuffer(result.stderr)||result.stderr.length!==0)reject();
        return privateGitComparisonConfig(result.stdout);
      }catch{reject();}
    }
    function command(args,compare=false,treeList=false){
      try{
        if(++commands>16)reject();
        const result=spawnSync(executable,args,{cwd:worktree,env,timeout:2000,
          maxBuffer:treeList?1_048_576:65536,stdio:['ignore','pipe','pipe']});
        if(result.error||result.signal||!Buffer.isBuffer(result.stdout)||!Buffer.isBuffer(result.stderr)||result.stderr.length>65_536)reject();
        if(result.stderr.length){
          const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(result.stderr);
          if(!text.endsWith('\n'))reject();const lines=text.slice(0,-1).split('\n');
          if(lines.some(line=>!/^warning: in the working copy of '[^\r\n]*', (?:CRLF will be replaced by LF|LF will be replaced by CRLF) the next time Git touches it$/.test(line)))reject();
          diagnostics.push(Object.freeze({command:args[0],condition:'LINE_ENDING_CONVERSION',count:lines.length,bytes:result.stderr.length}));
        }
        if(compare&&result.stdout.length!==0)reject();
        if(compare&&result.status===1)return false;
        if(result.status!==0)reject();const output=result.stdout;
        if(treeList)return output;
        if(compare)return true;
        if(output.length!==41||output[40]!==10||[...output.subarray(0,40)].some(byte=>byte>127))reject();
        const oid=output.subarray(0,40).toString('ascii');if(!/^[a-f0-9]{40}$/.test(oid))reject();return oid;
      }catch{reject();}
    }
    let headEntries;
    function entries(){
      if(!headEntries){
        const bytes=command(['ls-tree','-rz','--full-tree','HEAD'],false,true),result=[];
        let cursor=0,previous;
        while(cursor<bytes.length){
          const end=bytes.indexOf(0,cursor),tab=bytes.indexOf(9,cursor);
          if(end<cursor||tab<=cursor||tab>=end||result.length>=10_000)reject();
          const header=bytes.subarray(cursor,tab);
          if([...header].some(byte=>byte<32||byte>126))reject();
          const match=/^(100644|100755|120000) blob ([a-f0-9]{40})$/.exec(header.toString('ascii'));
          if(!match||match[2]==='0'.repeat(40))reject(); // HEAD gitlinks are unsupported even if staged away.
          const path=Buffer.from(bytes.subarray(tab+1,end));
          if(!path.length||(previous&&Buffer.compare(previous,path)>=0))reject();
          let start=0;
          for(let index=0;index<=path.length;index++)if(index===path.length||path[index]===47){
            const length=index-start;if(!length||(length===1&&path[start]===46)||(length===2&&path[start]===46&&path[start+1]===46))reject();start=index+1;
          }
          result.push({mode:match[1],oid:match[2],path});previous=path;cursor=end+1;
        }
        headEntries=result;
      }
      return headEntries.map(entry=>Object.freeze({...entry,path:Buffer.from(entry.path)}));
    }
    const value=consume(Object.freeze({head:()=>command(['rev-parse','--verify','HEAD']),tree:()=>command(['rev-parse','--verify','HEAD^{tree}']),
      entries,parseConfig,diagnostics:()=>Object.freeze([...diagnostics]),compare:()=>{entries();return command(['diff','--quiet','HEAD','--','.'],true);}}));
    if(value&&typeof value.then==='function'){try{Promise.prototype.then.call(value,undefined,()=>{});}catch{}reject();}
    if(hash(index.bytes)!==index.digest||(shallow&&hash(shallow.bytes)!==shallow.digest)
      ||!equal(binaryBefore,fstatSync(binaryFd,{bigint:true})))reject();
    for(const [name,expected]of manifest){let fd;
      try{
        const path=join(root,name),stat=lstatSync(path,{bigint:true});if(!equal(stat,expected.stat))reject();
        fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
        if(!equal(stat,fstatSync(fd,{bigint:true}))||readHash(fd,stat,2_097_154)!==expected.digest)reject();
      }finally{if(fd!==undefined){try{closeSync(fd);}catch{reject();}}}
    }
    boundedLayout(root,true,shallowBytes!==null);return value;
  }catch{reject();}
  finally{
    let failed=false;
    if(root){try{const stat=lstatSync(root,{bigint:true});
      if(!rootIdentity||!stat.isDirectory()||!equal(stat,rootIdentity,['dev','ino','uid','gid','mode'])||realpathSync(root)!==root)failed=true;
      else {boundedLayout(root,false);rmSync(root,{recursive:true});}
    }catch{failed=true;}}
    if(binaryFd!==undefined){try{closeSync(binaryFd);}catch{failed=true;}}
    if(failed)reject();
  }
}
