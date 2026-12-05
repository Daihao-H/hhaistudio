/*
 * Satellite windows talk over one channel per project. These check the two things a reader of that channel depends on:
 * a window's own words are never handed back to it, and a window of another project never hears ours (and ours never
 * hears it) even when the channel is shared. The bus takes its channel from a factory, so a test drives it by hand —
 * no `BroadcastChannel` and no second window.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SATELLITE_PANELS, broadcastChannelFactory, createProjectStateBus, satellitePanelOf, stateChannelName,
  type SatelliteStateEvent, type StateChannelFactory, type StateChannelLike,
} from './satellite-window.ts';

/** A `BroadcastChannel` as a test likes it: what one channel posts, the others on its name hear — never itself. */
function fakeChannels(): { factory: StateChannelFactory; posted: { name: string; data: unknown }[] } {
  const rooms = new Map<string, Set<StateChannelLike & { name: string }>>();
  const posted: { name: string; data: unknown }[] = [];
  const factory: StateChannelFactory = (name) => {
    const channel = {
      name,
      onmessage: null as ((event: { data: unknown }) => void) | null,
      postMessage(data: unknown) {
        posted.push({ name, data });
        for (const other of rooms.get(name) ?? []) {
          if (other !== channel) other.onmessage?.({ data: structuredClone(data) });
        }
      },
      close() { rooms.get(name)?.delete(channel); },
    };
    const room = rooms.get(name) ?? new Set();
    room.add(channel);
    rooms.set(name, room);
    return channel;
  };
  return { factory, posted };
}

const room = fakeChannels();
const heard = (bus: ReturnType<typeof createProjectStateBus>): SatelliteStateEvent[] => {
  const events: SatelliteStateEvent[] = [];
  bus.subscribe((event) => events.push(event));
  return events;
};

test('a panel window is read from the address, the timeline\'s included', () => {
  for (const panel of SATELLITE_PANELS) {
    assert.equal(satellitePanelOf(`?scope=satellite&panel=${panel}`), panel);
  }
  assert.equal(satellitePanelOf('?scope=satellite&panel=timeline'), 'timeline');
  /* an ordinary window, an unknown panel (an older or a newer build) */
  assert.equal(satellitePanelOf('?panel=timeline'), null);
  assert.equal(satellitePanelOf('?scope=satellite&panel=roman'), null);
  assert.equal(satellitePanelOf(''), null);
});

test('the channel is one per project, and says so in its name', () => {
  assert.equal(stateChannelName('films/launch'), 'openfilm:ui:films/launch');
  /* different projects, different channels — even with folders of the same name, the projectId filters below */
  assert.notEqual(stateChannelName('a/launch'), stateChannelName('b/launch'));
});

test('what one window states, its siblings hear, numbered, and it does not hear itself', () => {
  const projectId = 'films/one';
  const main = createProjectStateBus({ projectId, windowId: 'main', channel: room.factory });
  const mixer = createProjectStateBus({ projectId, windowId: 'mixer', channel: room.factory });
  const own = heard(main);
  const theirs = heard(mixer);
  assert.equal(main.publish({ playheadMs: 1200 }), true);
  assert.deepEqual(theirs, [{ type: 'state', projectId, windowId: 'main', revision: 1, patch: { playheadMs: 1200 } }]);
  assert.deepEqual(own, [], 'a window is not told what it just said');
  /* the revision only grows, and a window counts on from what it heard: its next word is newer than the last */
  assert.equal(mixer.revision(), 1);
  mixer.publish({ selection: ['open'] });
  assert.equal(mixer.revision(), 2);
  /* and the first window hears it, numbered on from the message it had heard — the publisher's own is not echoed */
  assert.deepEqual(own, [{ type: 'state', projectId, windowId: 'mixer', revision: 2, patch: { selection: ['open'] } }]);
  main.dispose();
  mixer.dispose();
});

test('a window of another project is heard by nobody, however the channel is named', () => {
  /* both windows are on one channel, as two projects whose folders share a name would be */
  const one = createProjectStateBus({ projectId: 'a/launch', windowId: 'one', channel: room.factory });
  const two = createProjectStateBus({ projectId: 'b/launch', windowId: 'two', channel: room.factory });
  /* and one that talks on a's channel while saying it is b */
  const liar = createProjectStateBus({ projectId: 'b/launch', windowId: 'three', channel: () => room.factory(stateChannelName('a/launch')) });
  const oneEvents = heard(one);
  const twoEvents = heard(two);
  two.publish({ playheadMs: 900 });
  assert.equal(oneEvents.length, 0, 'another project\'s playhead is not ours');
  assert.equal(twoEvents.length, 0, 'and a window still does not hear itself');
  one.publish({ playheadMs: 300 });
  assert.deepEqual(oneEvents, [], 'the publisher hears nothing of its own');
  assert.equal(twoEvents.length, 0);
  /* the whole channel is one project's: only the window that shares the projectId is answered */
  const sibling = createProjectStateBus({ projectId: 'a/launch', windowId: 'sibling', channel: room.factory });
  const siblingEvents = heard(sibling);
  one.publish({ playheadMs: 310 });
  assert.equal(siblingEvents.length, 1);
  assert.equal(twoEvents.length, 0);
  assert.equal(liar.revision(), 0, 'a message whose projectId is not this window\'s is dropped, on any channel');
  for (const bus of [one, two, liar, sibling]) bus.dispose();
});

test('a window that is going says so, and the others take it as a close', () => {
  const projectId = 'films/two';
  const timeline = createProjectStateBus({ projectId, windowId: 'timeline', channel: room.factory });
  const scopes = createProjectStateBus({ projectId, windowId: 'scopes', channel: room.factory });
  const events = heard(scopes);
  timeline.close();
  assert.deepEqual(events, [{ type: 'close', projectId, windowId: 'timeline', revision: 1 }]);
  timeline.dispose();
  scopes.dispose();
});

test('a message that is not one of ours is dropped, and so is one older than what was shown', () => {
  const projectId = 'films/three';
  const channels = fakeChannels();
  const me = createProjectStateBus({ projectId, windowId: 'me', channel: channels.factory });
  const events = heard(me);
  const sender = channels.factory(stateChannelName(projectId)) as StateChannelLike & { postMessage: (data: unknown) => void };
  /* anything else on the channel: another build, a page of the same origin, a message with a field missing */
  sender.postMessage('hello');
  sender.postMessage({ type: 'state', projectId });
  sender.postMessage({ type: 'state', projectId, windowId: 'other' });
  sender.postMessage({ type: 'state', projectId, windowId: 'other', revision: 'one', patch: {} });
  sender.postMessage({ type: 'unknown', projectId, windowId: 'other', revision: 9 });
  assert.deepEqual(events, []);
  sender.postMessage({ type: 'state', projectId, windowId: 'other', revision: 4, patch: { zoom: 1.6 } });
  assert.equal(events.length, 1, 'a real one gets through');
  /* an older one after it: a slow window cannot put the state back */
  sender.postMessage({ type: 'state', projectId, windowId: 'other', revision: 4, patch: { zoom: 1 } });
  sender.postMessage({ type: 'state', projectId, windowId: 'another', revision: 2, patch: { zoom: 0.5 } });
  assert.deepEqual(events.map((event) => event.revision), [4]);
  assert.equal(me.revision(), 4, 'and the window counts on from what it has seen');
  me.dispose();
});

test('a bus with no channel says it cannot publish, and stops hearing once it has gone', () => {
  const silent = createProjectStateBus({ projectId: 'films/four', windowId: 'quiet', channel: null });
  assert.equal(silent.publish({ playheadMs: 1 }), false);
  assert.equal(silent.revision(), 0, 'nothing was numbered that was not sent');
  silent.close();
  assert.equal(silent.revision(), 0);

  const channels = fakeChannels();
  const one = createProjectStateBus({ projectId: 'films/five', windowId: 'one', channel: channels.factory });
  const two = createProjectStateBus({ projectId: 'films/five', windowId: 'two', channel: channels.factory });
  const events = heard(two);
  one.publish({ playheadMs: 1 });
  assert.equal(events.length, 1);
  two.dispose();
  one.publish({ playheadMs: 2 });
  assert.equal(events.length, 1, 'a window that has gone hears nothing more');
  assert.equal(one.publish({ playheadMs: 3 }), true);
  one.dispose();
  assert.equal(one.publish({ playheadMs: 4 }), false, 'and a window that has gone says nothing more');
});

test('in a build with no BroadcastChannel the default factory has none, and the bus says so', () => {
  const hasBroadcast = typeof (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel === 'function';
  const channel = broadcastChannelFactory('openfilm:ui:films/six');
  assert.equal(channel === null, !hasBroadcast);
  if (channel) channel.close();
  const bus = createProjectStateBus({ projectId: 'films/six', windowId: 'solo', channel: hasBroadcast ? undefined : null });
  assert.equal(bus.publish({ playheadMs: 1 }), hasBroadcast);
  bus.dispose();
});
