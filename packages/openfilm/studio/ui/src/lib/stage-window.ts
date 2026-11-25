/**
 * The picture on a second screen (W2): the stage window's page reads `?scope=stage`, and what it draws follows the
 * main window's player. The main window sends where its player is about ten times a second; the stage window plays on
 * that line itself and seeks only when it drifts more than STAGE_DRIFT_MS. Everything but the hook is pure, so it is
 * tested without a browser (stage-window.test.ts).
 */
import * as React from 'react';
import { studioHost, type HostPlayhead, type HostStageState, type StudioHost } from './host.ts';

/** The query the stage window's page is opened with (`?scope=stage`): the picture alone, no editor mounted. */
export const STAGE_SCOPE = 'stage';

/** Whether this page is the stage window's (a search string, as location.search gives it). */
export function isStageScope(search: string): boolean {
  return new URLSearchParams(search).get('scope') === STAGE_SCOPE;
}

/** How far the stage window may be from the main window's player before it is put back on its line (ms). */
export const STAGE_DRIFT_MS = 80;

/** Where the film is `elapsedMs` after a playhead was sent: still at `t` when paused, on its line when playing. */
export function playheadAt(playhead: Pick<HostPlayhead, 't' | 'playing' | 'rate'>, elapsedMs: number): number {
  return playhead.playing ? playhead.t + (Math.max(0, elapsedMs) / 1000) * playhead.rate : playhead.t;
}

/** How far the stage window's line is from the main window's now (ms). */
export function driftMs(watchedMs: number, masterMs: number): number {
  return Math.abs(watchedMs - masterMs);
}

/** Whether the stage window is far enough off to seek instead of playing on (W2: 80 ms). */
export function needsCorrection(watchedMs: number, masterMs: number, thresholdMs = STAGE_DRIFT_MS): boolean {
  return driftMs(watchedMs, masterMs) > thresholdMs;
}

/** A timer source, for a publisher tested with its own (none of a browser's). */
type Timers = {
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

/**
 * Sends the main window's playhead now, and every `intervalMs` while started: the player's own state is read each time,
 * so a play, a pause, a seek or another speed is told at once and the line goes on while it plays.
 */
export function createPlayheadPublisher(
  read: () => HostPlayhead,
  send: (playhead: HostPlayhead) => void,
  { intervalMs = 100, timers = globalThis as unknown as Timers }: { intervalMs?: number; timers?: Timers } = {},
) {
  let timer: unknown = null;
  const now = () => {
    const playhead = read();
    if (Number.isFinite(playhead.t) && Number.isFinite(playhead.rate)) send(playhead);
  };
  return {
    now,
    start() {
      if (timer != null) return;
      timer = timers.setInterval(now, intervalMs);
    },
    stop() {
      if (timer == null) return;
      timers.clearInterval(timer);
      timer = null;
    },
  };
}

type StageStatusSource = Pick<NonNullable<StudioHost['stageWindow']>, 'onChange' | 'status'>;

export function listenStageWindowState(stage: StageStatusSource, setState: (state: HostStageState) => void): () => void {
  let listening = true;
  let changed = false;
  const stop = stage.onChange((next) => {
    if (!listening) return;
    changed = true;
    setState(next);
  });
  void stage.status().then((next) => {
    if (listening && !changed) setState(next);
  }, () => { /* no stage window to ask */ });
  return () => { listening = false; stop(); };
}

/** Whether the stage window is open, and the project it shows: the main window draws its recall strip by this. */
export function useStageWindowState(): HostStageState {
  const stage = studioHost?.stageWindow ?? null;
  const [state, setState] = React.useState<HostStageState>({ open: false, projectId: null });
  React.useEffect(() => {
    if (!stage) return undefined;
    return listenStageWindowState(stage, setState);
  }, [stage]);
  return state;
}
