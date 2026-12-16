import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSource } from './helpers/source-module.mjs';

function browser({ owner, journal, orphan = false, identity = 'current' } = {}) {
  const ownerKey = 'pixel-resume-owner';
  const marker = 'pixel-resume:download';
  const file = 'pixel-resume-' + 'a'.repeat(64) + '.zip';
  const files = new Set(['unrelated.zip']);
  if (orphan) files.add(file);
  const store = {
    getItem(key) { return this[key] ?? null; },
    setItem(key,value) { this[key] = value; },
    removeItem(key) { delete this[key]; },
  };
  if (owner) store[ownerKey] = owner;
  if (journal) store[marker] = 'record';
  const state = {blocked:true,reads:0,failures:0,stops:0};
  const directory = {
    async *keys(){ yield* files; },
    async removeEntry(name) { files.delete(name); },
    async getFileHandle(name) { files.add(name); },
  };
  const navigator = {
    storage: {async getDirectory() {
      state.reads++;
      if (state.blocked) throw Error('Storage unavailable');
      return directory;
    }},
    locks: { request: async (_,options,fn) => (fn ?? options)() },
  };
  const win = new EventTarget();
  const api = loadSource('lib/media/resumable/lifecycle.ts', {}, {
    navigator, document:new EventTarget(), window:win, localStorage:store,
    AbortSignal, crypto, setInterval:()=>1, clearInterval:()=>{},
  });
  return {
    state, files, file, store,
    start:()=>api.watchDownloadSession(async()=>identity,15000,()=>state.failures++),
    active:()=>api.onDownloadCleanup(()=>state.stops++),
    focus:()=>win.dispatchEvent(new Event('focus')),
  };
}
const flush = () => new Promise(resolve=>setImmediate(resolve));

test('an unavailable first storage probe retries without assuming the directory is empty', async () => {
  const b=browser({orphan:true});
  const stop=b.start();
  try {
    await flush();
    assert.equal(b.state.reads,1);
    assert.equal(b.state.failures,0);
    assert.equal(b.store.getItem('pixel-resume-owner'),null);
    assert.ok(b.files.has(b.file));
    b.state.blocked=false;
    b.focus();
    await flush();
    assert.equal(b.store.getItem('pixel-resume-owner'),'current');
    assert.ok(!b.files.has(b.file));
    assert.ok(b.files.has('unrelated.zip'));
  } finally {stop();}
});

for (const [name,options] of [
  ['prior account', {owner:'previous'}],
  ['retained download record', {journal:true}],
  ['active transfer', {active:true}],
]) test('storage errors during cleanup still warn for '+name,async()=>{
  const b=browser(options);
  const release=options.active?b.active():()=>{};
  const stop=b.start();
  try{
    await flush();
    assert.equal(b.state.failures,1);
    if (options.active) assert.ok(b.state.stops>0);
    assert.notEqual(b.store.getItem('pixel-resume-owner'),'current');
    if (options.journal) assert.ok(b.store.getItem('pixel-resume:download'));
  }finally{stop();release();}
});
