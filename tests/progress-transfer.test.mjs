import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exportProgress,importProgress,maxBackupSize} from '../src/playground/progress-transfer.ts';

const catalog = [{id:'first',counts:[2,1,1],previousStepCount:2},{id:'second',counts:[1,1]}];
const old = {index:2,answers:[1,0],choice:0};
const record = {index:0,answers:[0]};
const read = key => ({
  'scenario:first':JSON.stringify({...old,other:'do not include'}),
  'scenario:second':JSON.stringify(record),
  'last':'second','last-guide':'/x','secret':'do not include',
})[key] ?? null;
const empty = () => null;

test('round trip keeps previous completions, quiz choices and a pending next click without exporting other data', () => {
  const backup = exportProgress(catalog,read);
  assert.doesNotMatch(backup,/do not include|last-guide|secret/);
  const {changes,last} = importProgress(backup,catalog,empty);
  assert.equal(last,'second');
  assert.deepEqual(changes.get('first'),old);
  assert.deepEqual(changes.get('second').answers,[0]);
  assert.equal(importProgress(backup,catalog,read).changes.size,0);
});

test('a merge preserves longer local records and local quiz selections', () => {
  const backup = exportProgress(catalog,read);
  const local = key => key === 'scenario:first' ? JSON.stringify({...old,choice:1}) : JSON.stringify({index:1,answers:[0,0]});
  assert.equal(importProgress(backup,catalog,local).changes.size,0);
  const next = {index:2,answers:[1,0,0],stepCount:3};
  const extended = exportProgress(catalog,key => key === 'scenario:first' ? JSON.stringify(next) : null);
  assert.deepEqual(importProgress(extended,catalog,read).changes.get('first'),{...next,choice:0});
});

test('rejects the entire import on invalid IDs, duplicates, unknown fields, wrong versions or impossible answers', () => {
  const data = JSON.parse(exportProgress(catalog,read));
  for (const row of [{id:'__proto__'},{id:'first'},{answers:[1]},{index:-1},{other:true},{stepCount:500},{choice:2}]) {
    const changed = structuredClone(data);
    Object.assign(changed.lessons[1],row);
    assert.throws(() => importProgress(JSON.stringify(changed),catalog,empty));
  }
  for (const raw of ['{','null',' '.repeat(maxBackupSize+1),JSON.stringify({...data,last:'missing'}),JSON.stringify({...data,format:'wrong'})])
    assert.throws(() => importProgress(raw,catalog,empty));
});
