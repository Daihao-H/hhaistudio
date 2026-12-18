import {test} from 'node:test';
import assert from 'node:assert/strict';
import {segments,csvDialogue} from './analysis-segments.ts';

test('trimmed double-speed clip uses source cues but seeks on timeline, including boundaries',()=>{
  const rows=segments([2,3,4],[
    {startMs:3000,endMs:4300,text:'second'},
    {startMs:1000,endMs:2000,text:'before'},
    {startMs:2000,endMs:3000,text:'first'},
    {startMs:2900,endMs:3100,text:'both'},
    {startMs:4000,endMs:5000,text:'after'},
  ],8000,2);
  assert.deepEqual(rows.map(r=>[r.ms,r.text]),[[8000,'first both'],[8500,'both second']]);
  assert.equal(segments([2,3,4],[],8000,0.5)[1].ms,10000);
});
test('quotes CSV text and prevents spreadsheet formula interpretation',()=>{
  assert.equal(csvDialogue(' a,"b"\nc '),'"a,""b"" c"');
  assert.equal(csvDialogue('  =1+1'),'"'+String.fromCharCode(39)+'=1+1"');
});
