import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const motion = readFileSync(new URL('./ClipMotionSection.tsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('./effects/EffectChainPanel.tsx', import.meta.url), 'utf8');
const card = readFileSync(new URL('./effects/EffectCard.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');

test('transform fields read the unified motion channels and write a diamond at the playhead', () => {
  assert.match(motion, /motionChannels\(host\.clip, host\.keyframes\)/);
  assert.match(motion, /channelValueAt\(channel, host\.timeSecs, host\.clip\)/);
  assert.match(motion, /data-transform-keyframe=/);
  assert.match(motion, /<Diamond/);
  assert.match(motion, /host\.commitKeyframe/);
  assert.match(motion, /setKeyframeSelection/);
});

test('fixed speed and volume cards expose keyframe controls through the shared bridge', () => {
  assert.match(panel, /fixedChannelOf\(clip, id\)/);
  assert.match(panel, /speedChannelOf\(clip\)/);
  assert.match(panel, /volumeChannelOf\(clip\)/);
  assert.match(panel, /framesFor: \(\) => channelFrames\(channel\)/);
  assert.match(panel, /localSourceTimeOf\(clip \?\? \{\}, atFilm\)/);
  assert.match(panel, /Math\.min\(sourceLength - 0\.001, atLocalSource\)/);
  assert.match(panel, /actions\.commitKeyframe\?\.\(loc, \{ \.\.\.channel, points \}\)/);
  assert.match(card, /keyframes\.framesFor\?\.\(spec\.key\)/);
  assert.match(card, /keyframes\?\.valueAt\?\.\(spec\.key, keyframes\.at\)/);
});

test('effect and fixed panels share the selected channel instead of keeping private selections', () => {
  assert.match(panel, /useKeyframeSelection\(\)/);
  assert.match(panel, /sharedSelection\.key\.startsWith\('effect\.'\)/);
  assert.match(panel, /setKeyframeSelection\(\{ loc, clipId: typeof clip\?\.id/);
  assert.match(panel, /setKeyframeSelection\(\{ loc, clipId: clip\?\.id/);
});

test('ProjectView supplies the transform host and fixed-card keyframe bridge', () => {
  assert.match(project, /clip: \{ \.\.\.\(clip as unknown as ChannelClip\), id: clip\.id \}/);
  assert.match(project, /timeSecs: Math\.max\(0, Math\.min/);
  assert.match(project, /commitKeyframe: \(channel\) => \{ void keyframeCommitRef\.current/);
  assert.match(project, /keyframeClip: \(loc\) =>/);
  assert.match(project, /commitKeyframe: \(loc, channel\) =>/);
  assert.match(project, /commitKeyframeChannel\(block, channel\)\.then\(\(err\) => \{ if \(err\) toast\.showError\(err\); \}\)/);
});
