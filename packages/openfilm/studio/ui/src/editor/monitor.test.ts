import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitorPlan, monitorId } from './monitor.ts';

test('player file URLs match project-relative channel ids, including unicode names', () => {
  assert.equal(monitorId('/project/assets/%E9%9F%B3%20A.test.wav','/project/'),'assets/音 A.test');
  assert.equal(monitorId('/tone.wav','/'),'tone');
});
test('gain automation is additive, pan absolute, solo and mute gate the source', () => {
  const master = { id:'master', gainDb:0, pan:0, mute:false, solo:false, gainAutomation:[], panAutomation:[] };
  const voice = {...master,id:'voice',solo:true,gainDb:-3,pan:0.8,
    gainAutomation:[{atMs:0,value:0},{atMs:1000,value:-6}],
    panAutomation:[{atMs:0,value:-1},{atMs:1000,value:1}]};
  const plan = monitorPlan({tracks:[voice],master});
  assert.deepEqual(plan.level('voice',500),{gain:10**(-6/20),pan:0});
  assert.equal(plan.level('music',0).gain,0);
  assert.equal(plan.level(null,500).gain,1);
  assert.equal(monitorPlan({tracks:[{...voice,mute:true}],master}).level('voice',0).gain,0);
});
