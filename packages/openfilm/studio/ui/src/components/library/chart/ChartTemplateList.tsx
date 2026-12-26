/**
 * The drawer's chart tab: the first version's templates, each a card with a live picture of it (drawn here, not a
 * poster file), its name and its kind. A card drags to the timeline like any library page, and the + adds it at the
 * playhead; the drawer's own pick/add/drag wiring comes in as props, so the card behaves like the rest.
 */
import { useT } from '@/i18n';
import { CHART_TEMPLATES } from '@/lib/chart/defaults';
import { ChartStill } from './ChartRenderer';

/** The kind's name in words, as the type label on the card says it. */
export const chartKindLabel = (t: (path: string) => string, kind: string): string => t(`chart.kind.${kind}`);

export function ChartTemplateCard({ templateId, name, kind, onPick, onAdd, onDragStart, onDragEnd, onDoubleClick }: {
  templateId: string;
  name: string;
  kind: string;
  onPick: () => void;
  onAdd: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onDoubleClick?: () => void;
}) {
  const t = useT();
  const template = CHART_TEMPLATES.find((one) => one.id === templateId);
  return (
    <div
      draggable
      data-drag-item
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={(e) => { if (e.detail < 2) onPick(); }}
      {...(onDoubleClick ? { onDoubleClick } : {})}
      title={name}
      className="group flex min-w-0 cursor-grab flex-col items-stretch gap-1 rounded-[8px] p-1.5 transition hover:bg-[var(--bg-hover)]"
    >
      <div className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]">
        {template ? <ChartStill spec={template.spec} w={200} h={200} /> : null}
        <span className="absolute bottom-1 left-1 rounded-[6px] bg-black/45 px-1 py-px text-[10px] font-medium text-white/90">{chartKindLabel(t, kind)}</span>
      </div>
      <div className="flex items-center justify-between gap-1">
        <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text)]">{name}</span>
        <button
          type="button"
          aria-label={t('chart.drawer.add')}
          title={t('chart.drawer.add')}
          onClick={(e) => { e.stopPropagation(); onAdd(); }}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-[13px] leading-none text-[var(--text-muted)] opacity-0 transition hover:bg-[var(--bg-picked)] hover:text-[var(--accent)] group-hover:opacity-100"
        >
          +
        </button>
      </div>
    </div>
  );
}

/** The chart tab's whole body: the templates in their groups. */
export function ChartTemplateList({ namesOf, onPick, onAdd, onDragStart, onDragEnd, onDoubleClick }: {
  /** A template id's display name (the drawer says it in the person's language). */
  namesOf: (templateId: string) => string;
  onPick: (templateId: string) => void;
  onAdd: (templateId: string) => void;
  onDragStart: (templateId: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onDoubleClick?: (templateId: string) => void;
}) {
  const t = useT();
  const groups: { id: string; key: string; kinds: string[] }[] = [
    { id: 'bars', key: 'chart.group.bars', kinds: ['bar', 'bar-horizontal', 'line'] },
    { id: 'round', key: 'chart.group.round', kinds: ['pie', 'donut'] },
    { id: 'numbers', key: 'chart.group.numbers', kinds: ['counter', 'progress'] },
  ];
  return (
    <div data-drag-home className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2">
      {groups.map((group) => (
        <div key={group.id}>
          <div className="px-1 pb-1 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">{t(group.key)}</div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1.5">
            {CHART_TEMPLATES.filter((one) => group.kinds.includes(one.kind)).map((one) => (
              <ChartTemplateCard
                key={one.id}
                templateId={one.id}
                name={namesOf(one.id)}
                kind={one.kind}
                onPick={() => onPick(one.id)}
                onAdd={() => onAdd(one.id)}
                onDragStart={(e) => onDragStart(one.id, e)}
                onDragEnd={onDragEnd}
                {...(onDoubleClick ? { onDoubleClick: () => onDoubleClick(one.id) } : {})}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
