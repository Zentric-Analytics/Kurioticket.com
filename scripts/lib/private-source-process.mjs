import {openSync,readSync,closeSync,opendirSync} from 'node:fs';

function reject(){throw new Error('SOURCE_PROCESS_REJECTED');}
function pidValue(pid){return Number.isSafeInteger(pid)&&pid>1&&pid<=2147483647;}
function boundedStat(path){
  let fd;
  try{
    fd=openSync(path,'r');const bytes=Buffer.alloc(4097);let size=0,count;
    while(size<bytes.length&&(count=readSync(fd,bytes,size,bytes.length-size,null))!==0)size+=count;
    if(size===0||size>4096)reject();
    const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(0,size));
    const end=raw.lastIndexOf(') '),start=raw.indexOf(' (');
    if(start<1||end<=start)reject();
    const pid=Number(raw.slice(0,start)),fields=raw.slice(end+2).trimEnd().split(' ');
    if(!pidValue(pid)||fields.length<20||!fields.every(field=>field.length>0)
      ||!/^[RSDZTWXxKIP]$/.test(fields[0])
      ||![fields[1],fields[2],fields[3],fields[19]].every(field=>/^\d{1,20}$/.test(field)))reject();
    return Object.freeze({pid,state:fields[0],ppid:Number(fields[1]),group:Number(fields[2]),session:Number(fields[3]),start:fields[19]});
  }finally{if(fd!==undefined)closeSync(fd);}
}

/** Internal kernel observation, not permission to signal an arbitrary PID. */
export function observeSourceProcess(pid){
  if(process.platform!=='linux'||!pidValue(pid))reject();
  try{const observed=boundedStat(`/proc/${pid}/stat`);if(observed.pid!==pid)reject();return observed;}
  catch(error){if(error.code==='ENOENT')return null;reject();}
}

/**
 * Caller must supply its actual newly spawned detached ChildProcess, while
 * that child is waiting and cannot exit. No CLI/PID input may reach this API.
 * The receipt is an observation; creator ownership is established by spawn.
 */
export function registerCreatedSourceGroup(child){
  try{
    if(!child||!pidValue(child.pid)||child.exitCode!==null||child.signalCode!==null)reject();
    const observed=observeSourceProcess(child.pid);
    if(!observed||observed.ppid!==process.pid||observed.group!==child.pid||observed.session!==child.pid
      ||['Z','X','x'].includes(observed.state))reject();
    return Object.freeze({pid:observed.pid,start:observed.start});
  }catch{reject();}
}

/**
 * Internal actor-owned receipt only. Refuse absent/replaced leaders instead of
 * guessing ownership of a recycled group number. The normal actor retains its
 * leader until a single KILL. Kernel observation then signal is not atomic;
 * hostile PID churn/escape is outside this trusted bounded-task contract.
 */
export function signalRegisteredSourceGroup(receipt,signal){
  try{
    if(!receipt||!pidValue(receipt.pid)||typeof receipt.start!=='string'||!/^\d{1,20}$/.test(receipt.start)
      ||!['SIGTERM','SIGKILL'].includes(signal))reject();
    const leader=observeSourceProcess(receipt.pid);
    if(!leader)return false;
    if(leader.start!==receipt.start||leader.group!==receipt.pid||leader.session!==receipt.pid)reject();
    if(['Z','X','x'].includes(leader.state))return false;
    process.kill(-receipt.pid,signal);return true;
  }catch(error){if(error.code==='ESRCH')return false;reject();}
}

/**
 * Conservative post-termination check only. Requires actor-owned registration
 * and signals already sent. No detached descendants are supported. A missing
 * leader alone is insufficient: scan every matching group's individual tasks
 * because a zombie leader may still have live threads. Uncertainty rejects.
 * This bounded synchronous scan belongs in a supervised cleanup worker.
 */
export function sourceGroupHasNoLiveWriters(receipt){
  let directory;
  try{
    if(process.platform!=='linux'||!receipt||!pidValue(receipt.pid)||typeof receipt.start!=='string'
      ||!/^\d{1,20}$/.test(receipt.start))reject();
    const leader=observeSourceProcess(receipt.pid);
    if(leader&&(leader.start!==receipt.start||leader.group!==receipt.pid||leader.session!==receipt.pid))reject();
    directory=opendirSync('/proc');let entry,count=0;
    while((entry=directory.readSync())!==null){
      if(++count>16384)reject();if(!/^\d+$/.test(entry.name))continue;
      const pid=Number(entry.name);if(!pidValue(pid))continue;
      const observed=observeSourceProcess(pid);if(!observed||observed.group!==receipt.pid)continue;
      if(observed.session!==receipt.pid||BigInt(observed.start)<BigInt(receipt.start))reject();
      let tasks;
      try{
        tasks=opendirSync(`/proc/${pid}/task`);let task,threads=0;
        while((task=tasks.readSync())!==null){
          if(++threads>1024||!/^\d+$/.test(task.name))reject();
          let stat;try{stat=boundedStat(`/proc/${pid}/task/${task.name}/stat`);}
          catch(error){if(error.code==='ENOENT')continue;throw error;}
          if(stat.group!==receipt.pid||stat.session!==receipt.pid||!['Z','X','x'].includes(stat.state))return false;
        }
      }catch(error){if(error.code!=='ENOENT'||observeSourceProcess(pid)!==null)throw error;}
      finally{if(tasks)tasks.closeSync();}
    }
    return true;
  }catch{reject();}
  finally{if(directory){try{directory.closeSync();}catch{reject();}}}
}
