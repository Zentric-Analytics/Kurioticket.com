const prefix='KT_PRIVATE_SOURCE_STAGE_V1 ';
const phases=new Set(['actor-start','allocation-ready','task-released','source-start','source-plan',
  'metadata-capture','external-capture','context-prepare','attributes-plan','worktree-bind',
  'context-compare','worktree-compare','source-finalize']);
const markerPrefixes=[...phases].map(phase=>`${prefix}${phase}`);

export function privateSourcePhase(value){return typeof value==='string'&&phases.has(value)?value:undefined;}
export function privateSourcePhaseLine(value){
  const phase=privateSourcePhase(value);
  if(phase===undefined)throw new Error('INVALID_PRIVATE_SOURCE_PHASE');
  return `${prefix}${phase}\n`;
}

/** Advisory only. No arbitrary stdout is retained or used for acceptance. */
export function createPrivateSourcePhaseObserver(){
  let phase,line='',discard=false,frozen=false;
  return Object.freeze({
    mark(value){if(!frozen){const known=privateSourcePhase(value);if(known!==undefined)phase=known;}},
    accept(chunk){
      if(frozen||!(chunk instanceof Uint8Array))return;
      for(const byte of chunk){
        if(byte===10){
          if(!discard&&line.startsWith(prefix)){
            const known=privateSourcePhase(line.slice(prefix.length));if(known!==undefined)phase=known;
          }
          line='';discard=false;
        }else if(!discard){
          if(byte<32||byte>126||line.length>=96){line='';discard=true;}
          else {
            const candidate=line+String.fromCharCode(byte);
            // Retain only a prefix of the closed protocol vocabulary, never
            // an arbitrary stdout excerpt (even inside the partial-line cap).
            if(markerPrefixes.some(marker=>marker.startsWith(candidate)))line=candidate;
            else {line='';discard=true;}
          }
        }
      }
    },
    freeze(){frozen=true;line='';discard=true;return phase;},
  });
}
