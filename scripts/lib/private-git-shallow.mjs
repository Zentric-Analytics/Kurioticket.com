export const privateGitShallowMaximumBytes=41*1024;

/** Supported SHA-1 subset; bytes and presence must be preserved, never normalized. */
export function inspectPrivateGitShallow(bytes){
  const reject=()=>{throw new Error('SOURCE_GIT_SHALLOW_UNSUPPORTED');};
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>privateGitShallowMaximumBytes||bytes.length%41)reject();
  const seen=new Set();
  for(let offset=0;offset<bytes.length;offset+=41){
    const oid=bytes.subarray(offset,offset+40);
    if(bytes[offset+40]!==10||[...oid].some(value=>!((value>=48&&value<=57)||(value>=97&&value<=102))))reject();
    const value=oid.toString('ascii');if(value==='0'.repeat(40)||seen.has(value))reject();seen.add(value);
  }
  return Object.freeze({records:seen.size});
}
