/**
 * The SeedAudio generation panel, and the work its 生成 button starts (SPEC §6–§10).
 *
 * The panel draws itself and keeps its own forms; this file is what stands behind it: the models it
 * offers, the request its button sends, and the service's reachability for the dot at its bottom.
 *
 * Every run goes through the one audio queue, so three submissions in a row wait for the same two slots,
 * a waiting or running job can be stopped from the panel's queue list, and nothing blocks the timeline.
 *
 * The service's address and key have no home in the app yet, so the request goes to the transport the
 * audio module keeps — which refuses it in as many words — rather than being pretended to have worked.
 * The sound that comes back is previewed; putting it on the timeline is not wired here.
 */
import React from 'react';
import { SeedAudioGenPanel } from '../audio-gen/SeedAudioGenPanel.tsx';
import { useSeedAudioPanel } from '../../lib/audio-node/seed-audio-panel-store.ts';
import { probeSeedAudio, seedAudioRequest, type SeedAudioConfig } from '../../lib/audio-node/seed-audio-api.ts';
import { audioTaskQueue } from '../../lib/audio-node/audio-task-queue.ts';
import type { BuiltRequest } from '../../lib/audio-node/seed-audio-request.ts';

/** The models the panel offers: the one its store remembers by default (SPEC §6). */
const MODELS: readonly { id: string; name: string; available: boolean }[] = [
  { id: 'seedaudio-1.5', name: 'SeedAudio 1.5', available: true },
];

/** The service the request goes to. Nothing fills it in yet, so a call is refused rather than faked. */
const SERVICE: SeedAudioConfig = { endpoint: '', apiKey: '', model: 'seedaudio-1.5' };

export function SeedAudioPanelHost() {
  const open = useSeedAudioPanel((s) => s.open);
  const tasks = useSeedAudioPanel((s) => s.tasks);
  const [preview, setPreview] = React.useState<{ path: string; duration: number } | null>(null);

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
      } else if (newest?.state === 'done') {
        panel.setApiStatus('ok');
      }
    };
    sync();
    return audioTaskQueue.subscribe(sync);
  }, []);

  /* the service is asked whether it answers, so the dot at the bottom of the panel tells the truth */
  React.useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const model = useSeedAudioPanel.getState().selectedModelId;
    void probeSeedAudio({ ...SERVICE, model }, controller.signal).then(
      (ok) => { useSeedAudioPanel.getState().setApiStatus(ok ? 'ok' : 'down'); },
      () => { useSeedAudioPanel.getState().setApiStatus('down'); },
    );
    return () => controller.abort();
  }, [open]);

  /** The button: the request is queued, and the queue keeps it until it settles. */
  const run = React.useCallback((built: BuiltRequest) => {
    /* SPEC §10: the same request is not submitted twice while it waits or runs */
    if (audioTaskQueue.isQueued('generate', built.request)) return;
    const model = useSeedAudioPanel.getState().selectedModelId;
    audioTaskQueue.submit({
      kind: 'generate',
      label: built.label,
      params: built.request,
      run: async (signal, progress) => {
        /* the service reports no progress of its own: what is shown is that it has started */
        progress(0.05);
        const result = await seedAudioRequest(built.mode, built.request, { ...SERVICE, model }, signal);
        return { localPath: result.localPath, duration: result.duration };
      },
    });
  }, []);

  /* the newest finished job's sound is what the panel previews */
  React.useEffect(() => {
    const done = tasks.find((one) => one.state === 'done' && one.result?.localPath);
    if (done?.result?.localPath) setPreview({ path: done.result.localPath, duration: done.result.duration ?? 0 });
  }, [tasks]);

  const cancel = React.useCallback((id: string) => { audioTaskQueue.cancel(id); }, []);

  return (
    <SeedAudioGenPanel
      models={MODELS}
      onGenerate={run}
      onCancelTask={cancel}
      preview={preview}
      /* a sound that is only previewed is not in the film yet: the panel asks before it is let go */
      unsaved={preview !== null}
    />
  );
}
