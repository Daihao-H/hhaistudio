import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const motion = readFileSync(new URL('./ClipMotionSection.tsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('./effects/EffectChainPanel.tsx', import.meta.url), 'utf8');
const card = readFileSync(new URL('./effects/EffectCard.tsx', import.meta.url), 'utf8');
const paramControl = readFileSync(new URL('./effects/EffectParamControl.tsx', import.meta.url), 'utf8');
const diamond = readFileSync(new URL('./KeyframeDiamond.tsx', import.meta.url), 'utf8');
const inspector = readFileSync(new URL('./FilmInspector.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');

test('transform fields read the unified motion channels and write a diamond at the playhead', () => {
  /* the parameter rows own the diamonds now (the motion section's duplicate fields are gone) */
  assert.doesNotMatch(motion, /motionChannels\(/);
  assert.match(inspector, /motionChannels\(clip, keyframes\.keyframes\)/);
  assert.match(inspector, /channelValueAt\(channel, at, clip\)/);
  assert.match(inspector, /<KeyframeDiamond/);
  assert.match(diamond, /data-param-keyframe=/);
  assert.match(diamond, /<Diamond/);
  assert.match(diamond, /commit\(\{ \.\.\.\(channel \?\? empty\), points \}\)/);
  assert.match(inspector, /setKeyframeSelection/);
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
  /* the inspector's volume row uses every one of them */
  assert.match(inspector, /volumeChannelOf\(clip\)/);
  assert.match(inspector, /channelSecondsOf\(clip, 'source-local', host\.filmSeconds\)/);
});

test('effect and fixed panels share the selected channel instead of keeping private selections', () => {
  assert.match(panel, /useKeyframeSelection\(\)/);
  assert.match(panel, /sharedSelection\.key\.startsWith\('effect\.'\)/);
  assert.match(panel, /setKeyframeSelection\(\{ loc, clipId: typeof clip\?\.id/);
  assert.match(panel, /setKeyframeSelection\(\{ loc, clipId: clip\?\.id/);
});

test('ProjectView supplies the parameter host and fixed-card keyframe bridge', () => {
  assert.match(project, /keyframes: film\.film\?\.keyframes/);
  assert.match(project, /filmSeconds: timeMs \/ 1000/);
  assert.match(project, /keyframeCommitRef\.current\(block, channel\)/);
  assert.match(project, /paramKeyframes=\{paramKeyframes\}/);
  assert.match(project, /keyframeClip: \(loc\) =>/);
  assert.match(project, /commitKeyframe: \(loc, channel\) =>/);
  assert.match(project, /commitKeyframeChannel\(block, channel\)\.then\(\(err\) => \{ if \(err\) toast\.showError\(err\); \}\)/);
  /* a cleared animation leaves no declarations: the write removes the attribute instead of sending "" */
  assert.match(project, /prop === 'style' && value === '' \? null : value/);
});

test('the animation switch is wired on the inspector, the parameter and the effect card', () => {
  /* a parameter row has one icon: its switch is in the diamond's right-click menu, points untouched */
  assert.doesNotMatch(motion, /data-transform-switch=/);
  assert.match(diamond, /param-keyframe-switch/);
  assert.match(inspector, /\{ \.\.\.channel, enabled: channel\.enabled === false \}/);
  /* a parameter's switch writes through the panel: one edit, frames kept */
  assert.match(paramControl, /data-fx-animation=/);
  assert.match(paramControl, /keyframe\.onEnabledChange/);
  assert.match(card, /enabled: !isKeyframeOff\(inst, spec\.key\)/);
  assert.match(card, /keyframes\.onEnabledChange!/);
  assert.match(panel, /onEnabledChange: \(key: string\) =>/);
  assert.match(panel, /actions\.setParamAnimation\?\.\(loc, inst\.id, key, isKeyframeOff\(inst, key\)\)/);
  assert.match(project, /setParamAnimation: film\.fx\.setParamAnimation/);
});
