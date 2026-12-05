/**
 * Satellite windows (P3): the mixer, the scopes, the library and the timeline's keyframe editor can each live in a
 * window of its own. The window opens the same project page with `?scope=satellite&panel=…`; this reads that parameter
 * and asks the app (when it has windows of its own) to open or close one. In a browser there is no second window, and
 * nothing happens.
 *
 * The second half of this file is how those windows keep in step: one channel per project, on which a window says what
 * changed (a state message, numbered so an older one never wins) or that it is going. A window of another project talks
 * on another channel; its messages are dropped even if one arrives, because one project's playhead is not another's.
 */
export type SatellitePanel = 'mixer' | 'scopes' | 'library' | 'timeline';

/*
 * `timeline` is a panel a window can be asked for (the keyframe editor's own window), so a window addressed with it is
 * a satellite and not an ordinary one. Nothing opens it from the UI yet: pulling a panel out of the timeline is the
 * interaction that comes with the keyframe editor (WP-08), and until it exists only the shell can ask for this window.
 */
export const SATELLITE_PANELS: readonly SatellitePanel[] = ['mixer', 'scopes', 'library', 'timeline'];

/** The panel a window is dedicated to, or null when it is an ordinary window. */
export function satellitePanelOf(search: string): SatellitePanel | null {
  const query = new URLSearchParams(search);
  if (query.get('scope') !== 'satellite') return null;
  const panel = query.get('panel') ?? '';
  return (SATELLITE_PANELS as readonly string[]).includes(panel) ? panel as SatellitePanel : null;
}

type SatelliteHost = {
  open?: (projectId: string, panel: SatellitePanel) => Promise<{ ok: boolean }>;
  close?: (projectId: string, panel: SatellitePanel) => Promise<{ ok: boolean }>;
};

const hostOf = (): SatelliteHost | undefined => (window as unknown as { openfilmHost?: { satelliteWindow?: SatelliteHost } }).openfilmHost?.satelliteWindow;

/** Whether this build has windows of its own to open a panel in. */
export function canPopOut(): boolean { return Boolean(hostOf()?.open); }

/** Opens the panel in its own window (or brings the open one in front). */
export function openSatellite(projectId: string, panel: SatellitePanel): void {
  void hostOf()?.open?.(projectId, panel)?.catch(() => {});
}

/** Closes the panel's window, when it is open. */
export function closeSatellite(projectId: string, panel: SatellitePanel): void {
  void hostOf()?.close?.(projectId, panel)?.catch(() => {});
}

/* ── the project's UI state, across its windows ────────────────────────────────────────────────────────────────────
 *
 * Every window of one project shows the same film, so a playhead moved in the timeline's own window, a selection made
 * in the mixer's or a zoom changed in the scopes' is the others' business too. They talk over one `BroadcastChannel`
 * per project — the browser's own bus, which reaches every window on this origin and nothing else.
 *
 * Three rules, so a message can never be mistaken for one it is not:
 *   1. it names its `projectId`, and a window drops every message that is not its project's (a channel name is no
 *      guarantee: two projects whose folders share a name would share a channel);
 *   2. it names its `windowId`, so a window can tell its own echo (and another window) from itself;
 *   3. it carries a `revision`, which only ever grows: a message older than what a window has already shown is dropped,
 *      so a slow window cannot put an old state back.
 *
 * The bus is the only place that knows how windows talk: a browser passes no factory and gets `BroadcastChannel`; the
 * desktop shell can pass one that goes over its own IPC instead, and a test passes one it can drive by hand. With no
 * channel at all (a browser that has none) publishing says so and nothing is lost silently.
 */

/** The part of a `BroadcastChannel` the bus uses — what an IPC adapter has to look like. */
export interface StateChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

/** How a bus gets its channel: `null` when this build has no way to reach another window. */
export type StateChannelFactory = (name: string) => StateChannelLike | null;

/** The channel a project's windows talk on. */
export const stateChannelName = (projectId: string): string => `openfilm:ui:${projectId}`;

/** A window's word to the others: what state changed, or that the window is going. */
export type SatelliteStateEvent =
  | { type: 'state'; projectId: string; windowId: string; revision: number; patch: unknown }
  | { type: 'close'; projectId: string; windowId: string; revision: number };

/** `BroadcastChannel`, when this build has one (a test and the desktop shell pass their own factory instead). */
export const broadcastChannelFactory: StateChannelFactory = (name) => {
  const Ctor = (globalThis as { BroadcastChannel?: new (name: string) => StateChannelLike }).BroadcastChannel;
  return Ctor ? new Ctor(name) : null;
};

/** A project's bus in this window: publish what changed, hear what the other windows change. */
export interface ProjectStateBus {
  readonly projectId: string;
  readonly windowId: string;
  /** The newest revision this window has published or heard. */
  revision(): number;
  /** Says a state changed; false when this build cannot reach another window (nothing was sent). */
  publish(patch: unknown): boolean;
  /** Hears the other windows (never its own echo). Returns the way to stop hearing them. */
  subscribe(listener: (event: SatelliteStateEvent) => void): () => void;
  /** Tells the other windows this one is going (a panel of it is the others' to close). */
  close(): void;
  /** Stops hearing, and lets the channel go. */
  dispose(): void;
}

/** Whether a value off the bus is one of ours: another build, or anything else on the channel, is not. */
function stateEventOf(value: unknown): SatelliteStateEvent | null {
  if (!value || typeof value !== 'object') return null;
  const message = value as { type?: unknown; projectId?: unknown; windowId?: unknown; revision?: unknown };
  if (typeof message.projectId !== 'string' || !message.projectId) return null;
  if (typeof message.windowId !== 'string' || !message.windowId) return null;
  if (typeof message.revision !== 'number' || !Number.isFinite(message.revision)) return null;
  if (message.type === 'close') return { type: 'close', projectId: message.projectId, windowId: message.windowId, revision: message.revision };
  if (message.type !== 'state') return null;
  return { type: 'state', projectId: message.projectId, windowId: message.windowId, revision: message.revision, patch: (value as { patch?: unknown }).patch };
}

/** A window's name, when none was given: one per page, so two windows never answer to the same name. */
function freshWindowId(): string {
  const uuid = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID?.();
  return uuid ? `win-${uuid}` : `win-${Date.now().toString(36)}-${Math.round(Math.random() * 1e9).toString(36)}`;
}

/**
 * The bus of one window of a project. It publishes nothing until `publish` is called: a bus is cheap to make (a window
 * makes one when it shows a panel) and hears nothing after `dispose`.
 */
export function createProjectStateBus(options: {
  projectId: string;
  /** This window's name; a random one when absent (a test passes one, so two buses are two windows). */
  windowId?: string;
  /** How to reach the other windows; `BroadcastChannel` by default, `null` for none. */
  channel?: StateChannelFactory | null;
}): ProjectStateBus {
  const { projectId } = options;
  const windowId = options.windowId ?? freshWindowId();
  const factory = options.channel === undefined ? broadcastChannelFactory : options.channel;
  const channel = factory ? factory(stateChannelName(projectId)) : null;
  const listeners = new Set<(event: SatelliteStateEvent) => void>();
  let revision = 0;
  let closed = false;

  if (channel) {
    channel.onmessage = (event: { data: unknown }) => {
      const message = stateEventOf(event.data);
      /* another project's, our own echo, or something the other windows have already moved past: not ours to show */
      if (!message || message.projectId !== projectId || message.windowId === windowId) return;
      if (message.revision <= revision) return;
      revision = message.revision;
      for (const listener of [...listeners]) listener(message);
    };
  }

  /** This window's next revision: one past anything it has heard, so it is the newest the others know of. */
  const nextRevision = (): number => {
    revision += 1;
    return revision;
  };

  /** Sends one message, numbered; false when there is no channel to send it on (or this window has gone). */
  const send = (build: (revision: number) => SatelliteStateEvent): boolean => {
    if (!channel || closed) return false;
    channel.postMessage(build(nextRevision()));
    return true;
  };

  return {
    projectId,
    windowId,
    revision: () => revision,
    publish(patch: unknown): boolean {
      return send((revision) => ({ type: 'state', projectId, windowId, revision, patch }));
    },
    subscribe(listener: (event: SatelliteStateEvent) => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    close(): void {
      send((revision) => ({ type: 'close', projectId, windowId, revision }));
    },
    dispose(): void {
      closed = true;
      listeners.clear();
      if (channel) {
        channel.onmessage = null;
        channel.close();
      }
    },
  };
}
