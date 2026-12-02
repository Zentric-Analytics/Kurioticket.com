import test from 'node:test';
import assert from 'node:assert/strict';
import {runFlightCacheFixture} from './lib/fixture-lifecycle.mjs';
for(const failed of [[],['profile'],['cleanup'],['disconnect'],['profile','cleanup','disconnect']]){
  test(`fixture attempts every resource phase after ${failed.join('/')||'success'}`,async()=>{
    const calls=[],events=[];
    const step=phase=>async()=>{calls.push(phase);if(failed.includes(phase))throw Object.assign(new Error('synthetic_private_marker'),{code:'private_code'});};
    const passed=await runFlightCacheFixture({profile:step('profile'),cleanup:step('cleanup'),disconnect:step('disconnect'),onFailure:event=>events.push(event)});
    assert.equal(passed,failed.length===0);assert.deepEqual(calls,['profile','cleanup','disconnect']);assert.deepEqual(events,failed.map(phase=>({phase,code:'unexpected'})));assert.doesNotMatch(JSON.stringify(events),/synthetic_private_marker|private_code/);
  });
}
test('throwing failure sink cannot skip cleanup or disconnect',async()=>{const calls=[];const passed=await runFlightCacheFixture({profile:async()=>{throw Error('synthetic');},cleanup:async()=>{calls.push('cleanup');throw Error('synthetic');},disconnect:async()=>{calls.push('disconnect');},onFailure:()=>{throw Error('sink');}});assert.equal(passed,false);assert.deepEqual(calls,['cleanup','disconnect']);});
test('unknown error accessors cannot escape the sanitized terminal boundary',async()=>{let closed=false;const events=[];const passed=await runFlightCacheFixture({profile:async()=>{throw Object.defineProperty({},'code',{get(){throw Error('private error accessor');}});},cleanup:async()=>{},disconnect:async()=>{closed=true;},onFailure:event=>events.push(event)});assert.equal(passed,false);assert.equal(closed,true);assert.deepEqual(events,[{phase:'profile',code:'unexpected'}]);});
