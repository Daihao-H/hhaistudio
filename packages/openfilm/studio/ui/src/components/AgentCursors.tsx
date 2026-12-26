/**
 * Personified cursors drawn over the timeline while an agent writes film.html.
 *
 * This is a view, not an editor: it listens to the same `onAgentShadow` events the shadow preview uses, feeds them to
 * `AgentCursorQueue`, and paints each step as a colored arrow that flies to a spot and lands. Nothing here writes a
 * file or changes the film. The count and the on/off come from TimelinePrefs, so the person in charge decides how much
 * of this they want to see. A cursor's landing spot is a stable place derived from the step id, not a claim about the
 * exact clip changed: film.html edits are text, and this layer is deliberately about presence, not precision.
 */
import React from 'react';
import { studioHost } from '@/lib/host';
import { useTimelinePrefs } from '@/lib/timeline-prefs';
import { AgentCursorQueue, type CursorFrame, type CursorSettings } from '@/lib/agent-cursors';
import type { AgentShadowEvent } from '@/lib/agent-shadow';
import { useAgentCollabText } from '@/lib/agent-collab-text';

const COLORS = ['#38bdf8', '#f472b6', '#4ade80', '#fbbf24', '#a78bfa', '#fb7185'];
const STEP_MS = 1100;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

interface Painted extends CursorFrame {
  key: string;
  x: number;
  y: number;
}

/** The stable landing spot for one step, as percentages inside the timeline area. */
function landing(seed: string): { x: number; y: number } {
  const h = hash(seed);
  return { x: 12 + (h % 72), y: 18 + ((h >>> 8) % 78) };
}

export function AgentCursors() {
  const prefs = useTimelinePrefs();
  const agentText = useAgentCollabText();
  const [painted, setPainted] = React.useState<Painted[]>([]);
  const queue = React.useRef<AgentCursorQueue | null>(null);
  if (!queue.current) queue.current = new AgentCursorQueue();
  const paintedRef = React.useRef<Painted[]>([]);
  const settingsRef = React.useRef<CursorSettings>({ enabled: prefs.agentCursors, count: prefs.agentCursorCount });
  settingsRef.current = { enabled: prefs.agentCursors, count: prefs.agentCursorCount };

  const draw = React.useCallback((frames: CursorFrame[]) => {
    const next = frames.map((f) => ({ ...f, key: f.id, ...landing(f.id) }));
    paintedRef.current = next;
    setPainted(next);
  }, []);

  React.useEffect(() => {
    const listen = studioHost?.onAgentShadow;
    if (!listen) return undefined;
    let timer: ReturnType<typeof setInterval> | null = null;

    const tick = () => {
      const frames = queue.current?.frames(Date.now(), STEP_MS, settingsRef.current) ?? [];
      if (!frames.length && !paintedRef.current.length) {
        if (timer) { clearInterval(timer); timer = null; }
        return;
      }
      draw(frames);
    };
    const stop = listen((event: AgentShadowEvent) => {
      const out = queue.current?.push(event, settingsRef.current) ?? [];
      if (out.length && !timer) timer = setInterval(tick, 60);
      tick();
    });
    return () => {
      stop();
      if (timer) clearInterval(timer);
      queue.current?.clear();
      paintedRef.current = [];
      setPainted([]);
    };
  }, [draw]);

  React.useEffect(() => {
    if (!prefs.agentCursors) setPainted([]);
  }, [prefs.agentCursors]);

  if (!prefs.agentCursors || !painted.length) return null;

  return (
    <div data-agent-cursors="" aria-hidden className="pointer-events-none absolute inset-0 z-[45] overflow-hidden">
      {painted.map((c) => {
        const color = COLORS[c.worker % COLORS.length];
        const going = c.phase === 'begin';
        const eased = going ? c.progress * c.progress * (3 - 2 * c.progress) : 1;
        const startX = c.x - 18;
        const x = startX + (c.x - startX) * eased;
        const y = c.y + (going ? (1 - eased) * 6 : 0);
        return (
          <div
            key={c.key}
            className="absolute transition-none"
            style={{ left: `${x}%`, top: `${y}%`, opacity: going ? 0.35 + 0.65 * eased : 1 }}
          >
            <div className="relative">
              <span
                className="block size-0 border-x-[5px] border-t-[8px] border-x-transparent"
                style={{ borderTopColor: color }}
              />
              <span
                className="absolute left-[3px] top-[-2px] whitespace-nowrap rounded-[6px] px-1 py-[1px] text-[10px] font-medium leading-none text-white shadow-sm"
                style={{ background: color }}
              >
                {c.label}
              </span>
            </div>
          </div>
        );
      })}
      <span className="sr-only">{agentText('cursorsTitle')}</span>
    </div>
  );
}
