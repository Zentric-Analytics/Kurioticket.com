import test from 'node:test';
import assert from 'node:assert/strict';
import {createPrivateSourcePhaseObserver,privateSourcePhase,privateSourcePhaseLine} from './lib/private-source-phase.mjs';

const phases=['actor-start','allocation-ready','task-released','source-start','source-plan','metadata-capture',
  'external-capture','context-prepare','attributes-plan','worktree-bind','context-compare','worktree-compare','source-finalize'];

test('closed phase vocabulary accepts only exact strings without coercion',()=>{
  for(const phase of phases)assert.equal(privateSourcePhase(phase),phase);
  for(const value of [null,undefined,0,{},'unknown','SOURCE-PLAN','source-plan\nsecret',new String('source-plan'),
    {toString(){assert.fail('must not coerce');}}]){
    assert.equal(privateSourcePhase(value),undefined);
    assert.throws(()=>privateSourcePhaseLine(value),/INVALID_PRIVATE_SOURCE_PHASE/);
  }
});

test('each complete marker survives every byte split and byte-at-a-time delivery',()=>{
  for(const phase of phases){
    const bytes=Buffer.from(privateSourcePhaseLine(phase));
    for(let split=0;split<=bytes.length;split++){
      const observer=createPrivateSourcePhaseObserver();
      observer.accept(bytes.subarray(0,split));observer.accept(bytes.subarray(split));
      assert.equal(observer.freeze(),phase);
    }
    const observer=createPrivateSourcePhaseObserver();
    for(const byte of bytes)observer.accept(Uint8Array.of(byte));
    assert.equal(observer.freeze(),phase);
  }
});

test('arbitrary, malformed, unknown and oversized lines cannot replace an observed phase',()=>{
  const observer=createPrivateSourcePhaseObserver();observer.mark('source-plan');
  for(const value of ['synthetic-private-marker\n','x'+privateSourcePhaseLine('worktree-compare'),
    'KT_PRIVATE_SOURCE_STAGE_V1 unknown\n','KT_PRIVATE_SOURCE_STAGE_V1 source-plan extra\n',
    'KT_PRIVATE_SOURCE_STAGE_V1 source-finalize\r\n','\u0000'+privateSourcePhaseLine('source-finalize'),
    '\ufeff'+privateSourcePhaseLine('source-finalize'),'X'.repeat(65536)+privateSourcePhaseLine('source-finalize')])
    observer.accept(Buffer.from(value));
  assert.equal(observer.freeze(),'source-plan');
});

test('a discarded oversized line recovers only at newline and retains no raw text',()=>{
  const observer=createPrivateSourcePhaseObserver();
  observer.accept(Buffer.from('synthetic-private-marker'.repeat(1000)));
  observer.accept(Buffer.from('\n'+privateSourcePhaseLine('metadata-capture')));
  assert.equal(observer.freeze(),'metadata-capture');
  assert.equal(JSON.stringify(observer),'{}');
});

test('terminal freeze ignores truncated markers and every late update',()=>{
  const observer=createPrivateSourcePhaseObserver();observer.mark('allocation-ready');
  observer.accept(Buffer.from(privateSourcePhaseLine('worktree-compare').slice(0,-1)));
  assert.equal(observer.freeze(),'allocation-ready');
  observer.accept(Buffer.from('\n'+privateSourcePhaseLine('source-finalize')));
  observer.mark('source-finalize');assert.equal(observer.freeze(),'allocation-ready');
  assert.equal(createPrivateSourcePhaseObserver().freeze(),undefined);
});
