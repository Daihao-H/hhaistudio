/**
 * The SeedAudio generation panel, and the work its 生成 button starts (SPEC §6–§10).
 *
 * The panel draws itself and keeps its own forms; this file is what stands behind it: the models the person's
 * connected services offer for the mode showing, the run its button starts, and what the dot at its bottom says.
 *
 * Every run goes through the one audio queue, so three submissions in a row wait for the same two slots,
 * a waiting or running job can be stopped from the panel's queue list, and nothing blocks the timeline.
 *
 * The run itself goes to the app's own channel (`openfilm get <verb>` through `POST /api/get`,
 * lib/audio-node/audio-gen-provider.ts) with whichever provider the person connected — so a sound is really
 * made, and it lands in the project under `assets/`. The spec's own `/v1/audio/*` contract
 * (lib/audio-node/seed-audio-api.ts) is the other channel, chosen with the panel's 通道 switch; nothing here
 * pretends a run happened when the service refused it.
 */
import React from 'react';
import { api, receiptOf } from '../../api.ts';
import { SeedAudioGenPanel } from '../audio-gen/SeedAudioGenPanel.tsx';
import { useSeedAudioPanel } from '../../lib/audio-node/seed-audio-panel-store.ts';
import { seedAudioRequest, type SeedAudioConfig } from '../../lib/audio-node/seed-audio-api.ts';
import { audioTaskQueue } from '../../lib/audio-node/audio-task-queue.ts';
import { audioGenCall, audioGenMade, AUDIO_GEN_VERB } from '../../lib/audio-node/audio-gen-provider.ts';
import { originOf, type BuiltRequest, type CaptionCue } from '../../lib/audio-node/seed-audio-request.ts';
import { dubSegmentsFor } from '../../lib/audio-node/audio-gen-place.ts';
import type { AudioGenMode, AudioOrigin } from '../../lib/audio-node/audio-node-meta.ts';
import type { InsertMode } from '../../lib/audio-node/seed-audio-panel-store.ts';
import { useProviders } from '../../lib/providers';
import { useT } from '@/i18n';

/** The spec's own interface, when the panel's 通道 switch asks for it. Nothing fills it in, so it refuses. */
const SPEC_SERVICE: SeedAudioConfig = { endpoint: '', apiKey: '', model: 'seedaudio-1.5' };

/** A sound the panel made, told to the page that puts it on the film. */
export interface AudioGenDone {
  taskId: string;
  mode: AudioGenMode;
  /** `via/model`, the way the panel's model list names it. */
  model: string;
  /** The sound's path in the project (`assets/audio/…`). */
  path: string;
  durationMs?: number;
  origin: AudioOrigin;
  insertMode: InsertMode;
  sourceClipId: string | null;
}

export interface SeedAudioPanelHostProps {
  /** The project's folder on disk: `openfilm get` runs in it and lands the sound there. */
  folder?: string | null;
  /** How long a project sound is, in seconds, when the project knows: the reference sound's length. */
  secondsOf?(path: string): number | undefined;
  /** A finished sound, to be put on the film the way the panel's 插入方式 says. */
  onMade?(done: AudioGenDone): void | Promise<boolean>;
  /** Every cue of the project's caption tracks, in film seconds: what dubbing reads its pieces from (SPEC §7.3). */
  captionCues?: readonly CaptionCue[];
  /** The picked clip's place on the film, when the panel was opened from one: `仅选中片段` reads inside it. */
  selectionRange?: { startMs: number; endMs: number } | null;
}

export function SeedAudioPanelHost({ folder, secondsOf, onMade, captionCues, selectionRange }: SeedAudioPanelHostProps = {}) {
  const t = useT();
  const open = useSeedAudioPanel((s) => s.open);
  const tasks = useSeedAudioPanel((s) => s.tasks);
  const mode = useSeedAudioPanel((s) => s.activeMode);
  const channel = useSeedAudioPanel((s) => s.channel);
  const providers = useProviders();
  const [preview, setPreview] = React.useState<{ path: string; duration: number } | null>(null);
  /** The sound already put on the film: a preview that is dealt with, so closing the panel has nothing to ask about. */
  const [placed, setPlaced] = React.useState<string | null>(null);

  const verb = AUDIO_GEN_VERB[mode];
  const root = (folder ?? '').trim();

  /**
   * The models the person's services offer for the mode showing: every provider that can make this kind of
   * sound, each of its models, and whether that provider is connected. An unconnected one is listed and
   * refused — a list that only showed what works would hide why nothing does.
   */
  const models = React.useMemo(() => {
    const out: { id: string; name: string; available: boolean; reason?: string }[] = [];
    for (const provider of providers.state?.providers ?? []) {
      if (!provider.verbs.includes(verb)) continue;
      const connected = Boolean(provider.source);
      const offered = provider.models[verb]?.length ? provider.models[verb]! : [{ id: '', name: provider.name }];
      for (const one of offered) {
        out.push({
          id: one.id ? `${provider.id}/${one.id}` : provider.id,
          name: one.id ? `${provider.name} · ${one.name}` : provider.name,
          available: connected,
          ...(connected ? {} : { reason: t('audioGen.modelNotConnected') }),
        });
      }
    }
    return out;
  }, [providers.state, verb, t]);

  /* the remembered model may be one no service offers any more: the first that works is taken instead */
  React.useEffect(() => {
    if (!models.length) return;
    const remembered = useSeedAudioPanel.getState().selectedModelId;
    if (models.some((one) => one.id === remembered && one.available)) return;
    const first = models.find((one) => one.available) ?? models[0]!;
    useSeedAudioPanel.getState().setModel(first.id);
  }, [models]);

  /* the queue is the panel's task list: whatever it says is what the status bar and the queue list draw */
  React.useEffect(() => {
    const sync = () => {
      const list = audioTaskQueue.list();
      const panel = useSeedAudioPanel.getState();
      panel.setTasks(list);
      /* how the newest job went is what the dot at the bottom should show */
      const newest = list[0];
      if (newest?.state === 'error' && newest.error) {
        panel.setApiStatus(newest.error.kind === 'quota' ? 'degraded' : 'down');
      }
    };
    sync();
    return audioTaskQueue.subscribe(sync);
  }, []);

  /*
   * What the dot says before any job has run: whether a connected service can make this kind of sound at all.
   * It stays `unknown` until the services have been read — a dot that has not been told anything shows no colour.
   */
  React.useEffect(() => {
    if (!open) return;
    const panel = useSeedAudioPanel.getState();
    if (!providers.state) { panel.setApiStatus('unknown'); return; }
    if (channel === 'spec') { panel.setApiStatus('down'); return; }
    panel.setApiStatus(models.some((one) => one.available) ? 'ok' : 'down');
  }, [open, providers.state, models, channel]);

  /** The button: the request is queued, and the queue keeps it until it settles. */
  const run = React.useCallback((built: BuiltRequest) => {
    /* SPEC §10: the same request is not submitted twice while it waits or runs */
    if (audioTaskQueue.isQueued('generate', built.request)) return;
    const panel = useSeedAudioPanel.getState();
    const model = panel.selectedModelId;
    /* the name the sound lands under: one job, one file, traceable back to the queue */
    const taskId = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const origin = originOf(built.mode, panel.forms, model);
    const insertMode = panel.insertMode;
    const sourceClipId = panel.sourceClipId;
    const submitted = audioTaskQueue.submit({
      kind: 'generate',
      label: built.label,
      params: built.request,
      run: async (signal, progress) => {
        /* the service reports no progress of its own: what is shown is that it has started */
        progress(0.05);
        if (useSeedAudioPanel.getState().channel === 'spec') {
          const result = await seedAudioRequest(built.mode, built.request, { ...SPEC_SERVICE, model }, signal);
          return { localPath: result.localPath, duration: result.duration };
        }
        if (!root) throw new Error(t('audioGen.needProject'));
        const slash = model.indexOf('/');
        const via = slash > 0 ? model.slice(0, slash) : undefined;
        const modelId = slash > 0 ? model.slice(slash + 1) : undefined;
        const call = audioGenCall(built.mode, built.request, taskId);
        const text = await api.make(root, call.verb, call.args, { ...(via ? { via } : {}), ...(modelId ? { model: modelId } : {}) }, signal);
        const made = audioGenMade(receiptOf(text));
        if (!made) throw new Error(t('audioGen.noSound'));
        progress(1);
        return { localPath: made.path, duration: made.dur ?? 0 };
      },
    });
    /* the finished job is what the page is told: it puts the sound on the film the way the panel asked */
    const off = audioTaskQueue.subscribe(() => {
      const done = audioTaskQueue.get(submitted.id);
      if (done?.state !== 'done' || !done.result?.localPath) return;
      off();
      const dur = done.result.duration;
      const made = done.result.localPath;
      const put = onMade?.({
        taskId, mode: built.mode, model, path: made,
        ...(dur ? { durationMs: Math.round(dur * 1000) } : {}),
        origin, insertMode, sourceClipId,
      });
      /* nobody was there to put it on the film (or the page answered nothing): it is still only previewed */
      if (put === undefined) return;
      void Promise.resolve(put).then((ok) => { if (ok !== false) setPlaced(made); });
    });
  }, [root, t, onMade]);

  /* the newest finished job's sound is what the panel previews */
  React.useEffect(() => {
    const done = tasks.find((one) => one.state === 'done' && one.result?.localPath);
    if (done?.result?.localPath) setPreview({ path: done.result.localPath, duration: done.result.duration ?? 0 });
  }, [tasks]);

  const cancel = React.useCallback((id: string) => { audioTaskQueue.cancel(id); }, []);

  /* the reference sound's own length, so a too-long one is refused before anything is sent (SPEC §15.15) */
  const referenceAudio = useSeedAudioPanel((s) => s.smart.referenceAudio);
  const referenceSeconds = referenceAudio && secondsOf ? secondsOf(referenceAudio) : undefined;

  /*
   * Dubbing reads its pieces from the project's captions (SPEC §7.3, §15.11). An untouched form is filled from
   * them; one the person has already typed into or edited is left alone, so a re-read never throws work away.
   * `仅选中片段` keeps the cues that fall inside the clip the panel was opened from.
   */
  const dubSource = useSeedAudioPanel((s) => s.forms.dub.source);
  const dubFilled = useSeedAudioPanel((s) => s.forms.dub.segments.length);
  React.useEffect(() => {
    if (!open || mode !== 'dub' || !captionCues?.length || dubFilled) return;
    const wanted = dubSegmentsFor(captionCues, dubSource, selectionRange ?? null);
    if (wanted.length) useSeedAudioPanel.getState().setForm('dub', { segments: wanted });
  }, [open, mode, captionCues, selectionRange, dubSource, dubFilled]);

  return (
    <SeedAudioGenPanel
      models={models}
      onGenerate={run}
      onCancelTask={cancel}
      preview={preview}
      referenceSeconds={referenceSeconds}
      /* a sound that is only previewed is not in the film yet: the panel asks before it is let go. One the page has
         already put on the film is dealt with, so closing asks nothing about it. */
      unsaved={preview !== null && preview.path !== placed}
    />
  );
}
