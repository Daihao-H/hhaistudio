/**
 * The top bar's screen record button: the app's own recorder (lib/host `screenRecording`, the Tools3000 worker bundled
 * with the desktop app) as three states.
 *
 *   · not recording — the icon and "Record screen": one click records the whole screen
 *   · recording     — a red dot, the time it has run, and Stop: one click ends it and keeps the file
 *   · unavailable   — muted and not clickable, its tooltip saying why (a browser, another system, this build, or the
 *                     system's refusal, with the step that allows it)
 *
 * What it records is not put on the film: the file is brought into the project's media through the media pane's own
 * import (`onSave`), so it appears there like any other file. Placing it is the person's next move.
 */
import React from 'react';
import { Loader2, Square, Video } from 'lucide-react';
import { useT } from '@/i18n';
import type { HostScreenRecordStatus, HostScreenRecording } from '@/lib/host';
import { elapsedLabel, screenRecordProblemOf, screenRecordWhyKey, type ScreenRecordWhy } from '@/lib/screen-record';
import { Tooltip } from './Tooltip';

/** How long Stop waits for the recorder to write its file (500 ms a look). */
const DONE_LOOKS = 120;

type Phase = 'idle' | 'starting' | 'recording' | 'stopping' | 'unavailable';

export interface ScreenRecordButtonProps {
  /** The app's recorder; null in a browser, where there is none. */
  bridge: HostScreenRecording | null;
  /** Bring the file the recorder wrote into the project's media (the media pane's own import): where it landed. */
  onSave: (rawPath: string) => Promise<string>;
  /** One sentence for the person when something refused or failed. */
  onProblem: (text: string) => void;
}

export function ScreenRecordButton({ bridge, onSave, onProblem }: ScreenRecordButtonProps) {
  const t = useT();
  const [phase, setPhase] = React.useState<Phase>(bridge ? 'idle' : 'unavailable');
  const [why, setWhy] = React.useState<ScreenRecordWhy>(bridge ? 'missing' : 'no-host');
  const [seconds, setSeconds] = React.useState(0);
  /* when the recording began: the app's own time for one already running, this page's for one begun here */
  const startedAt = React.useRef(0);
  /* the person used the button: the first status (it can arrive a moment later) must not undo what it did */
  const used = React.useRef(false);

  const problemOf = React.useCallback((error: string | null) => {
    if (screenRecordProblemOf(error) === 'denied') {
      setPhase('unavailable');
      setWhy('denied');
      onProblem(t('screenRecord.denied'));
      return;
    }
    setPhase('idle');
    onProblem(t('screenRecord.failed').replace('{error}', (error ?? '').trim() || t('screenRecord.unknown')));
  }, [onProblem, t]);

  /* What the app can do here, and whether it is already recording (a page opened mid-recording shows its timer) */
  React.useEffect(() => {
    if (!bridge) return undefined;
    let live = true;
    void bridge.status().then((status) => {
      if (!live || used.current) return;
      if (!status.available) {
        setPhase('unavailable');
        setWhy(status.reason ?? 'missing');
        return;
      }
      if (status.running) {
        startedAt.current = status.startedAt ?? Date.now();
        setPhase('recording');
      }
    }, () => {
      if (!live || used.current) return;
      setPhase('unavailable');
      setWhy('missing');
    });
    return () => { live = false; };
  }, [bridge]);

  /* the counter, once a second while it records */
  React.useEffect(() => {
    if (phase !== 'recording') return undefined;
    const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - startedAt.current) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [phase]);

  /* a recording that ends without Stop (the recorder failed, or another page stopped it) */
  React.useEffect(() => {
    if (phase !== 'recording' || !bridge) return undefined;
    const timer = setInterval(() => {
      void bridge.status().then((status) => {
        if (status.running) return;
        if (status.error) problemOf(status.error);
        else setPhase('idle');
      }, () => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [phase, bridge, problemOf]);

  const start = async () => {
    if (!bridge || phase !== 'idle') return;
    used.current = true;
    setPhase('starting');
    try {
      const answer = await bridge.start();
      if (!answer.ok) {
        const reason = answer.reason ?? 'missing';
        setPhase('unavailable');
        setWhy(reason);
        onProblem(t(screenRecordWhyKey(reason)));
        return;
      }
      startedAt.current = Date.now();
      setSeconds(0);
      setPhase('recording');
    } catch (e) {
      problemOf(e instanceof Error ? e.message : null);
    }
  };

  /** Stop, then wait until the recorder has written the file, and bring it into the project's media. */
  const stop = async () => {
    if (!bridge || phase !== 'recording') return;
    used.current = true;
    setPhase('stopping');
    try {
      await bridge.stop();
      let done: HostScreenRecordStatus | null = null;
      for (let look = 0; look < DONE_LOOKS; look++) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((wait) => setTimeout(wait, 500));
        // eslint-disable-next-line no-await-in-loop
        done = await bridge.status().catch(() => null);
        if (done && !done.running) break;
        done = null;
      }
      if (!done) {
        setPhase('idle');
        onProblem(t('screenRecord.noFile'));
        return;
      }
      if (done.error) {
        problemOf(done.error);
        return;
      }
      if (!done.last?.rawPath) {
        setPhase('idle');
        onProblem(t('screenRecord.noFile'));
        return;
      }
      await onSave(done.last.rawPath);
      setPhase('idle');
    } catch (e) {
      problemOf(e instanceof Error ? e.message : null);
    }
  };

  if (phase === 'unavailable') {
    return (
      <Tooltip side="bottom" wrap label={t(screenRecordWhyKey(why))}>
        <button type="button" data-screen-record="" data-screen-record-state="unavailable" aria-disabled="true"
          aria-label={t('screenRecord.unavailable')} onClick={() => {}}
          className="flex h-[26px] w-[26px] shrink-0 cursor-not-allowed items-center justify-center rounded-md text-[12px] font-medium text-[var(--text-faint)] outline-none min-[1100px]:w-auto min-[1100px]:justify-start min-[1100px]:gap-1.5 min-[1100px]:px-2"
          style={{ color: 'var(--text-faint)' }}>
          <Video size={13} />
          <span className="hidden min-[1100px]:inline">{t('screenRecord.unavailable')}</span>
        </button>
      </Tooltip>
    );
  }

  if (phase === 'recording') {
    return (
      <div data-screen-record="" data-screen-record-state="recording"
        className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--err)_14%,transparent)] pl-2 pr-1">
        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--err)]" aria-hidden />
        <span className="text-[11px] tabular-nums text-[var(--text)]" aria-label={t('screenRecord.recording')}>{elapsedLabel(seconds)}</span>
        <Tooltip side="bottom" label={t('screenRecord.stop')}>
          <button type="button" data-screen-record-stop="" onClick={() => void stop()} onMouseDown={(e) => e.preventDefault()}
            aria-label={t('screenRecord.stop')}
            className="flex h-[22px] shrink-0 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-semibold text-[var(--err)] outline-none hover:bg-black/5 focus-visible:ring-1 focus-visible:ring-[var(--accent)] dark:hover:bg-white/10">
            <Square size={9} fill="currentColor" />
            <span className="hidden min-[1100px]:inline">{t('screenRecord.stop')}</span>
          </button>
        </Tooltip>
      </div>
    );
  }

  const busy = phase === 'starting' || phase === 'stopping';
  const label = phase === 'stopping' ? t('screenRecord.saving') : t('screenRecord.start');
  return (
    <Tooltip side="bottom" label={label}>
      {/* Narrow title bars keep the icon only (the tooltip and the button's own name carry the words): the words used
          to push the export badge into the centred title. 1100px is where the bar stops having room for both. */}
      <button type="button" data-screen-record="" data-screen-record-state={phase} aria-disabled={busy || undefined}
        aria-label={label} onClick={() => void start()} onMouseDown={(e) => e.preventDefault()}
        className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-[12px] font-medium text-[var(--text-muted)] outline-none transition focus-visible:ring-1 focus-visible:ring-[var(--accent)] min-[1100px]:w-auto min-[1100px]:justify-start min-[1100px]:gap-1.5 min-[1100px]:px-2 ${busy ? 'cursor-default' : 'hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Video size={13} />}
        <span className="hidden min-[1100px]:inline">{label}</span>
      </button>
    </Tooltip>
  );
}
