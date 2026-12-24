import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {openQueue,projectArguments} from './hgc-open.mjs';

test('files resolve against the requesting process; flags, urls and archives are ignored',()=>{
  const cwd=resolve('测试 目录');
  assert.deepEqual(projectArguments(['--log=a.hgc','a.hgca','https://a/b.hgc','a.hgc.bak','片段.HGC'],cwd),[resolve(cwd,'片段.HGC')]);
});

test('opening waits for Studio, deduplicates while pending and resumes after restart',async()=>{
  const opened=[],errors=[];
  const queue=openQueue(async path=>{
    opened.push(path);
    if(path.endsWith('bad.hgc'))throw Error('bad');
  },e=>errors.push(e));
  await queue.add(['bad.hgc','剪辑.hgc','./剪辑.hgc'],process.cwd());
  assert.equal(opened.length,0);
  await queue.ready(true);
  assert.deepEqual(opened,[resolve('bad.hgc'),resolve('剪辑.hgc')]);
  assert.equal(errors.length,1);
  await queue.ready(false);
  await queue.add(['剪辑.hgc'],process.cwd());
  assert.equal(opened.length,2);
  await queue.ready(true);
  assert.equal(opened.length,3);
});
