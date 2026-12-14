/** M2-3's wiring: the timeline's automatic crossfade switch, the edit-point model it reads, and the drop that honours it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
const mediaPlace = readFileSync(new URL('../lib/media-place.ts', import.meta.url), 'utf8');
const prefs = readFileSync(new URL('../lib/timeline-prefs.ts', import.meta.url), 'utf8');

test('the automatic crossfade switch is a timeline preference, on by default and shown in the toolbar', () => {
  assert.match(prefs, /autoCrossfade: boolean;/);
  assert.match(prefs, /autoCrossfade: true, crossfadeControls: true, agentCursors: true, agentCursorCount: 3,\s*(?:detachAudio: true,\s*)?clipCurveChannels: \{\},\s*\};/);
  assert.match(prefs, /openfilm\.timeline\.autoCrossfade/);
  assert.match(prefs, /autoCrossfade: read\('autoCrossfade'\)/);
  assert.match(timeline, /React\.useCallback\(\(pref: 'snap' \| 'magnet' \| 'linkage' \| 'timeRemapSpeedLabels' \| 'autoCrossfade' \| 'crossfadeControls'\)/);
  assert.match(timeline, /data-timeline-auto-crossfade=\{prefs\.autoCrossfade \? '1' : '0'\}/);
  assert.match(timeline, /onClick=\{\(\) => togglePref\('autoCrossfade'\)\}/);
});

test('a drop keeps its same-track crossfade only while the switch is on', () => {
  assert.match(mediaPlace, /autoCrossfade\?: boolean;/);
  assert.match(mediaPlace, /spec\.autoCrossfade !== false/);
  /* every way a file goes on the timeline hands the switch to the plan */
  const handed = project.match(/autoCrossfade: readTimelinePrefs\(\)\.autoCrossfade/g) ?? [];
  assert.ok(handed.length >= 5, `five placeMedia calls pass the switch, found ${handed.length}`);
});

test('the timeline reads its transitions from the edit-point model, so an authored fade is a mark (a bare overlap is not)', () => {
  assert.match(project, /import \{ transitionsOf \} from '@\/lib\/timeline\/transition-edit';/);
  assert.match(project, /const filmTransitions = React\.useMemo\(\(\) => transitionsOf\(editModelOf\(timelineTracks, clipLinks\), clipFacts\)/);
});
