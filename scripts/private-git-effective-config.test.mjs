import test from 'node:test';
import assert from 'node:assert/strict';
import { privateGitEffectiveConfig as inspect } from './lib/private-git-effective-config.mjs';

const stream = rows => Buffer.from(rows.map(([scope, path, key, value]) => `${scope}\0file:${path}\0${key}\n${value}\0`).join(''));
const rejects = bytes => assert.throws(() => inspect(bytes), {message:'SOURCE_GIT_EFFECTIVE_CONFIGURATION_UNSUPPORTED'});

test('preserves system, two global and local override order without treating cross-layer overrides as duplicates', () => {
  const result = inspect(stream([['system','/etc/gitconfig','core.filemode','false'],
    ['global','/synthetic/home/.config/git/config','core.filemode','true'],
    ['global','/synthetic/home/.gitconfig','core.autocrlf','input'],
    ['local','/synthetic/repo/.git/config','core.filemode','false']]));
  assert.deepEqual(result.layers.map(layer=>layer.scope),['system','global','global','local']);
  assert.equal(result.config,'[core]\n\tfilemode = false\n[core]\n\tfilemode = true\n[core]\n\tautocrlf = input\n[core]\n\tfilemode = false\n');
  assert.deepEqual(result.keys,['core.autocrlf','core.filemode']);assert.ok(Object.isFrozen(result.layers));
});
test('retains internal file provenance and drops remote values from generated config', () => {
  const result=inspect(stream([['global','relative-config','remote.Origin.url','https://synthetic-private-value.invalid'],
    ['local','/synthetic/repo/.git/config','core.bare','false']]));
  assert.equal(result.layers[0].path,'relative-config');assert.equal(result.config.includes('synthetic-private-value'),false);
});
test('rejects environment/command/worktree scopes and reversed or excessive layers', () => {
  for (const scope of ['command','worktree','unknown']) rejects(stream([[scope,'/synthetic','core.filemode','true']]));
  rejects(stream([['local','/a','core.filemode','true'],['global','/b','core.filemode','false']]));
  rejects(stream([1,2,3].map(i=>['global','/g'+i,'core.filemode','true'])));
  rejects(stream([['system','/a','core.filemode','true'],['system','/b','core.filemode','false']]));
});
test('rejects unsupported settings in every layer and duplicate keys within a file', () => {
  for (const scope of ['system','global','local']) for (const key of ['include.path','core.fsmonitor','filter.x.clean','extensions.partialclone'])
    rejects(stream([[scope,'/synthetic',key,'synthetic-private-marker']]));
  rejects(stream([['global','/a','core.filemode','true'],['global','/a','core.filemode','false']]));
});
test('rejects invalid framing, origin kinds, UTF8, private path controls and size bounds', () => {
  for (const bytes of [Buffer.from('global\0file:/a\0'),Buffer.from('global\0command line:\0core.filemode\ntrue\0'),
    stream([['global','/a\nb','core.filemode','true']]),stream([['global','','core.filemode','true']]),
    Buffer.from([0xff,0,0]),Buffer.alloc(65_537),null]) rejects(bytes);
  const count=stream(Array.from({length:1025},()=>['global','/g','remote.o.url','x']));rejects(count);
  assert.deepEqual(inspect(Buffer.alloc(0)),{config:'',keys:[],layers:[],records:0});
});
test('does not silently strip BOM prefixes from scope or origin fields',()=>{
  rejects(Buffer.from('\ufeffglobal\0file:/a\0core.filemode\ntrue\0'));
  rejects(Buffer.from('global\0\ufefffile:/a\0core.filemode\ntrue\0'));
});
