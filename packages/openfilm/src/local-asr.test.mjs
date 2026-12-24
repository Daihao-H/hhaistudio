import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeWindows, oneScript, piecesOf, timedWords, windowPlan, readSpeechWindow } from './local-asr.mjs';

test('speech uses bounded windows, handles short reads past 2 GiB and rejects truncated input',async()=>{
  const start=2**29+17;
  let calls=0;
  const file={async read(buffer,offset,length,position){
    assert.equal(position,start*4+offset);
    const bytesRead=Math.min(length,65537);
    buffer.fill(0,offset,offset+bytesRead);
    calls++;
    return {bytesRead};
  }};
  const window=await readSpeechWindow(file,start+16000*7200,start);
  assert.equal(window.length,30*16000);
  assert.ok(calls>1);
  assert.equal((await readSpeechWindow(file,start+13,start)).length,13);
  await assert.rejects(readSpeechWindow({read:async()=>({bytesRead:0})},100,0),/截断/);
});

test('Chinese is timed character by character, the piece\'s time shared; marks go with the word before them, full-width', () => {
  const { text, words } = timedWords([
    { text: '为了不再剪视频', timestamp: [0.14, 1.54] },
    { text: ', 我做了一个', timestamp: [1.54, 2.54] },
    { text: ' Cloud', timestamp: [2.6, 3] },
    { text: ' Code。', timestamp: [3, 3.4] },
  ], 4);
  assert.equal(text, '为了不再剪视频，我做了一个 Cloud Code。');
  assert.deepEqual(words.map((w) => w.token), ['为', '了', '不', '再', '剪', '视', '频，', '我', '做', '了', '一', '个', 'Cloud', 'Code。']);
  assert.deepEqual([words[0].start, words[0].end, words[6].end, words[7].start], [0.14, 0.34, 1.54, 1.54]);
  /* every word is where the text has it, in order (transcripts.mjs places them so) */
  let at = 0;
  for (const w of words) { at = text.indexOf(w.token, at); assert.ok(at >= 0, w.token); at += w.token.length; }
});

test('a last piece with no end ends with the recording; words between spaces stay whole', () => {
  const { words } = timedWords([{ text: ' Give ideas', timestamp: [0.2, 0.9] }, { text: ' a place.', timestamp: [1, null] }], 2.5);
  assert.deepEqual(words.map((w) => [w.token, w.end]), [['Give', 0.511], ['ideas', 0.9], ['a', 1.429], ['place.', 2.5]]);
  assert.deepEqual(piecesOf('— well, ok'), [{ token: 'well,', weight: 2 }, { token: 'ok', weight: 1 }]);
});

test('a transcript drifting between simplified and traditional Chinese is kept in the script most of it is in', () => {
  assert.equal(oneScript('为了不再剪视频，說不清的地方')('說不清的地方'), '说不清的地方');
  assert.equal(oneScript('說不清的地方，視頻也一樣，说')('说'), '說');
  assert.equal(oneScript('give ideas a place')('a place'), 'a place');
});

test('a recording up to 30 s is heard in one window; a longer one in 30 s windows, each 5 s before the last ended', () => {
  const at = (/** @type {number} */ seconds) => seconds * 16000;
  assert.deepEqual(windowPlan(at(5)), { starts: [0], total: 1 });
  assert.deepEqual(windowPlan(at(30)), { starts: [0], total: 1 });
  /* 60 s: 0–30, 25–55, then 50–60 (short) */
  assert.deepEqual(windowPlan(at(60)), { starts: [0, at(25), at(50)], total: 3 });
  /* 90 s: 0–30, 25–55, 50–80, 75–90 */
  assert.deepEqual(windowPlan(at(90)), { starts: [0, at(25), at(50), at(75)], total: 4 });
});

test('windows are one transcript: times moved to the recording, each word kept by the window whose middle heard it', () => {
  const merged = mergeWindows([
    { start: 0, chunks: [{ text: ' a', timestamp: [0, 1] }, { text: ' b', timestamp: [24, 26] }, { text: ' c', timestamp: [28, 29.5] }] },
    { start: 25 * 16000, chunks: [{ text: ' b', timestamp: [0, 1.2] }, { text: ' d', timestamp: [5, 6] }] },
  ]);
  /* the first window owns to 25 + 2.5 s: 'c' (28) is the next window's, and its 'b' (25) is the first one's */
  assert.deepEqual(merged, [
    { text: ' a', timestamp: [0, 1] },
    { text: ' b', timestamp: [24, 26] },
    { text: ' d', timestamp: [30, 31] },
  ]);
  /* and through timedWords, the same transcript they would make heard at once */
  assert.equal(timedWords(merged, 31).text, 'a b d');
});

test('the runtime is told its folder as a path its threads read, and on Windows as a file: address on one thread', async () => {
  const { folderAddress, threads } = await import('./local-asr.mjs');
  assert.equal(folderAddress('/home/me/models/ort.mjs', 'linux'), '/home/me/models/');
  if (process.platform === 'win32') {
    const url = new URL(folderAddress('C:\\Users\\me\\models\\ort.mjs'));
    assert.equal(url.protocol, 'file:');
    assert.ok(url.pathname.endsWith('/models/'));
    assert.equal(threads(), 1);
  } else assert.ok(threads() >= 1);
});
