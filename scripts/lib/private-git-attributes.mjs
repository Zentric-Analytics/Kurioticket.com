function reject(){throw new Error('SOURCE_GIT_ATTRIBUTE_FRAMES_UNSUPPORTED');}

/**
 * INTERNAL captured external frames only, low-to-high system/global order.
 * Git2.39 reads both with root-relative matching and macro permission. Joining
 * preserves reverse rule/macro precedence after stripping each file's initial
 * UTF8 BOM and supplying a missing final line boundary. Worktree/index/info
 * frames are not flattened here. Caller must prove capture, absence, runtime
 * paths and all applicable worktree attributes separately. No discovery occurs.
 * Embedded NUL is outside this supported subset; bytes stay private.
 */
export function mergePrivateGitAttributeFrames(frames){
  try{
    if(!Array.isArray(frames)||frames.length>2)reject();
    const chunks=[];let rank=-1,total=0;
    for(const frame of frames){
      const next=frame?.role==='system-attributes'?0:frame?.role==='global-attributes'?1:-1;
      if(next<=rank||next<0||!Buffer.isBuffer(frame.bytes)||frame.bytes.length>1_048_576||frame.bytes.includes(0))reject();
      rank=next;let bytes=frame.bytes;
      if(bytes.length>=3&&bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf)bytes=bytes.subarray(3);
      if(!bytes.length)continue;
      chunks.push(bytes);total+=bytes.length;
      if(bytes[bytes.length-1]!==10){chunks.push(Buffer.from('\n'));total++;}
    }
    if(total>2_097_154)reject();return Buffer.concat(chunks,total);
  }catch{reject();}
}
