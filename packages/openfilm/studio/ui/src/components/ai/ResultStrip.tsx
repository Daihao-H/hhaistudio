/**
 * The strip of what has been made (C20), and the three places each of them may be put (C21).
 *
 * The three are apart: every button does its own thing, in its own try/catch, and a failure is said on the button
 * that failed alone — the other two keep what they have done, and nothing is taken back (方案二 §2.5).
 *
 * A voice is heard, not seen: it is never put on the canvas, and its button says why it is off.
 *
 * The places themselves: a made thing is put on the canvas as a node with the file it made (the board is written
 * whole, so the nodes that are there are kept); it is put on the timeline as a clip of that file, after what is
 * already there of that kind (the film is written through the server's own edit, so the editor sees it); it is put
 * in the library by keeping the file there, so it may be used in another project later.
 */
import React from 'react';
import { ArrowLeftRight, Check, Film, Image as ImageIcon, Layers, Library, Loader2, Volume2 } from 'lucide-react';
import { useT } from '@/i18n';
import { api, type CanvasMade, type Op } from '@/api';
import {
  aiDeliverCanvasNode,
  aiDeliverClipElement,
  aiDeliverClipKindOfSrc,
  aiDeliverFileName,
  aiDeliverKindOf,
  aiDeliverNeedsBring,
  aiDeliverSameKind,
  aiDeliverTargets,
  aiDeliverTimelineSpot,
  type AiAddToTimeline,
  type AiCanvasNodeLike,
} from '@/lib/ai-deliver';
import { useMediaPresence } from './media-presence';

/** What one button is doing now. */
interface DeliveryState {
  busy: boolean;
  error: string | null;
  done: boolean;
}

const IDLE: DeliveryState = { busy: false, error: null, done: false };

const errorText = (why: unknown) => (why instanceof Error ? why.message : String(why));

export interface ResultStripProps {
  projectId: string;
  /** what has been made, the newest first */
  results: CanvasMade[];
  /** the one shown big in the preview */
  activePath?: string | null;
  /** the one compared with it */
  comparePath?: string | null;
  onPreview?: (made: CanvasMade) => void;
  onCompare?: (made: CanvasMade) => void;
  onCloseCompare?: () => void;
  /** put it on the timeline: the project's own insertion (the media pane's "+"), asked by this click alone */
  onAddToTimeline?: AiAddToTimeline;
}

/**
 * The file of a made thing in this project: one made here is already here, one made elsewhere is brought in first
 * (`api.bringMade`), and it lands on a path of this project.
 */
async function pathHere(projectId: string, made: CanvasMade): Promise<string> {
  if (!aiDeliverNeedsBring(made, projectId)) return made.path;
  return api.bringMade(projectId, made);
}

/** Put it on the canvas: a node with the file it made, under the nodes that are there. */
async function putOnCanvas(projectId: string, made: CanvasMade): Promise<void> {
  const path = await pathHere(projectId, made);
  const board = await api.canvas(projectId);
  const nodes = Array.isArray(board.nodes) ? (board.nodes as AiCanvasNodeLike[]) : [];
  const edges = Array.isArray(board.edges) ? (board.edges as unknown[]) : [];
  const node = aiDeliverCanvasNode(made, path, nodes);
  await api.putCanvas(projectId, { nodes: [...nodes, node], edges });
}

/** Put it on the timeline: a clip of that file, after what is already there of that kind. */
async function putOnTimeline(projectId: string, made: CanvasMade): Promise<void> {
  const path = await pathHere(projectId, made);
  const film = await api.film(projectId);
  const kind = aiDeliverClipKindOfSrc(path);
  const spot = kind === 'other' ? {} : aiDeliverTimelineSpot(film.value, kind);
  const op: Op = {
    op: 'insert',
    clip: aiDeliverClipElement(path),
    ...(spot.atMs !== undefined ? { at: spot.atMs / 1000 } : {}),
    ...(spot.track !== undefined ? { track: spot.track } : {}),
  };
  await api.edit(projectId, film.rev, [op]);
}

/** Put it in the library: the file is kept there, to be used in another project later. */
async function putInLibrary(projectId: string, made: CanvasMade): Promise<void> {
  const path = await pathHere(projectId, made);
  await api.save(projectId, { files: [{ path, name: aiDeliverFileName(path) }] });
}

export function ResultStrip({ projectId, results, activePath, comparePath, onPreview, onCompare, onCloseCompare, onAddToTimeline }: ResultStripProps) {
  const t = useT();
  const [states, setStates] = React.useState<Record<string, DeliveryState>>({});
  /* whether each result's file is still there: a deleted one is not offered */
  const present = useMediaPresence(projectId, results.map((one) => one.path));

  const setOne = (key: string, patch: Partial<DeliveryState>) => {
    setStates((was) => ({ ...was, [key]: { ...IDLE, ...was[key], ...patch } }));
  };

  /* the three deliveries, each in its own catch: a failure is said on that button alone */
  const toCanvas = async (made: CanvasMade) => {
    const key = `${made.path}|canvas`;
    setOne(key, { busy: true, error: null, done: false });
    try {
      await putOnCanvas(projectId, made);
      setOne(key, { busy: false, error: null, done: true });
    } catch (why) {
      setOne(key, { busy: false, error: errorText(why), done: false });
    }
  };
  const toTimeline = async (made: CanvasMade) => {
    const key = `${made.path}|timeline`;
    setOne(key, { busy: true, error: null, done: false });
    try {
      /* the page hands it to the project's own insertion (the media pane's "+"); a page without one keeps the strip's
         own way of writing the clip */
      if (onAddToTimeline) {
        const landed = await onAddToTimeline({ path: made.path, make: made.make, ...(made.project ? { project: made.project } : {}) });
        if (landed === false) throw new Error(t('ai.addTimeline.unavailable'));
      } else {
        await putOnTimeline(projectId, made);
      }
      setOne(key, { busy: false, error: null, done: true });
    } catch (why) {
      setOne(key, { busy: false, error: errorText(why), done: false });
    }
  };
  const toLibrary = async (made: CanvasMade) => {
    const key = `${made.path}|library`;
    setOne(key, { busy: true, error: null, done: false });
    try {
      await putInLibrary(projectId, made);
      setOne(key, { busy: false, error: null, done: true });
    } catch (why) {
      setOne(key, { busy: false, error: errorText(why), done: false });
    }
  };

  const active = results.find((one) => one.path === activePath) ?? null;

  /* what one button is doing now: each button has its own, so one of them does not touch the others */
  const stateOf = (made: CanvasMade, target: 'canvas' | 'timeline' | 'library') => states[`${made.path}|${target}`] ?? IDLE;

  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1.5" data-ai-result-strip="">
      <span className="shrink-0 text-[11.5px] font-medium text-[var(--text-muted)]">{t('ai.result.strip')}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
        {results.map((one) => {
          const kind = aiDeliverKindOf(one.path);
          const allowed = aiDeliverTargets(one.make);
          const canvasState = stateOf(one, 'canvas');
          const timelineState = stateOf(one, 'timeline');
          const libraryState = stateOf(one, 'library');
          const comparable = Boolean(active) && active!.path !== one.path && aiDeliverSameKind(active!, one);
          return (
            <div
              key={one.path}
              data-ai-result={one.path}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-2 py-1"
            >
              <button
                type="button"
                onClick={() => onPreview?.(one)}
                title={one.path}
                className="flex min-w-0 items-center gap-1.5 text-left"
                data-ai-result-preview=""
              >
                {kind === 'image' ? <ImageIcon size={12} className="shrink-0 text-[var(--text-faint)]" />
                  : kind === 'video' ? <Film size={12} className="shrink-0 text-[var(--text-faint)]" />
                    : kind === 'audio' ? <Volume2 size={12} className="shrink-0 text-[var(--text-faint)]" />
                      : <Film size={12} className="shrink-0 text-[var(--text-faint)]" />}
                <span className="max-w-[150px] truncate text-[11.5px] text-[var(--text)]">{aiDeliverFileName(one.path)}</span>
              </button>
              {one.path === activePath ? (
                <span className="shrink-0 text-[10.5px] text-[var(--text-faint)]">{t('ai.result.showing')}</span>
              ) : null}
              <button
                type="button"
                onClick={() => onCompare?.(one)}
                disabled={!comparable}
                title={comparable ? t('ai.result.compare') : t('ai.result.compareNeeds')}
                aria-label={t('ai.result.compare')}
                className="flex h-[20px] shrink-0 items-center rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
                data-ai-result-compare=""
              >
                <ArrowLeftRight size={12} />
              </button>
              {comparePath === one.path ? (
                <button
                  type="button"
                  onClick={() => onCloseCompare?.()}
                  className="shrink-0 text-[10.5px] text-[var(--text-faint)] underline"
                >
                  {t('ai.result.compareClose')}
                </button>
              ) : null}
              {/* the three places */}
              <span className="flex shrink-0 items-center gap-1">
                <span className="relative inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => void toCanvas(one)}
                    disabled={!allowed.includes('canvas') || canvasState.busy}
                    title={allowed.includes('canvas') ? t('ai.result.deliverCanvas') : t('ai.result.deliverCanvasOff')}
                    aria-label={t('ai.result.deliverCanvas')}
                    className="flex h-[20px] items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-1 text-[10.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
                    data-ai-deliver-canvas=""
                  >
                    {canvasState.busy ? <Loader2 size={11} className="animate-spin" />
                      : canvasState.done ? <Check size={11} /> : <Layers size={11} />}
                  </button>
                  {canvasState.error ? (
                    <span className="absolute left-0 top-[22px] z-10 max-w-[220px] whitespace-normal rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-1 py-0.5 text-[10.5px] text-[var(--err)]" data-ai-deliver-error="canvas">
                      {t('ai.result.deliverFailed')}: {canvasState.error}
                    </span>
                  ) : null}
                </span>
                <span className="relative inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => void toTimeline(one)}
                    disabled={timelineState.busy || present[one.path] === false}
                    title={present[one.path] === false ? t('ai.addTimeline.gone') : t('ai.result.deliverTimeline')}
                    aria-label={t('ai.result.deliverTimeline')}
                    className="flex h-[20px] items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-1 text-[10.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
                    data-ai-deliver-timeline=""
                    data-ai-add-timeline=""
                  >
                    {timelineState.busy ? <Loader2 size={11} className="animate-spin" />
                      : timelineState.done ? <Check size={11} /> : <Film size={11} />}
                  </button>
                  {timelineState.error ? (
                    <span className="absolute left-0 top-[22px] z-10 max-w-[220px] whitespace-normal rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-1 py-0.5 text-[10.5px] text-[var(--err)]" data-ai-deliver-error="timeline">
                      {t('ai.result.deliverFailed')}: {timelineState.error}
                    </span>
                  ) : null}
                </span>
                <span className="relative inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => void toLibrary(one)}
                    disabled={libraryState.busy}
                    title={t('ai.result.deliverLibrary')}
                    aria-label={t('ai.result.deliverLibrary')}
                    className="flex h-[20px] items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-1 text-[10.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
                    data-ai-deliver-library=""
                  >
                    {libraryState.busy ? <Loader2 size={11} className="animate-spin" />
                      : libraryState.done ? <Check size={11} /> : <Library size={11} />}
                  </button>
                  {libraryState.error ? (
                    <span className="absolute right-0 top-[22px] z-10 max-w-[220px] whitespace-normal rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-1 py-0.5 text-[10.5px] text-[var(--err)]" data-ai-deliver-error="library">
                      {t('ai.result.deliverFailed')}: {libraryState.error}
                    </span>
                  ) : null}
                </span>
              </span>
            </div>
          );
        })}
        {results.length ? null : <span className="text-[11.5px] text-[var(--text-muted)]">{t('ai.result.empty')}</span>}
      </div>
    </div>
  );
}
