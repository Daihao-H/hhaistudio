/**
 * The catalog of cards (C07): the categories of the tab above, and a card for every workflow that may run. The
 * card says what it makes and which platforms it may run on; the platform of the chosen card is switched from the
 * card itself (C09).
 */
import { useT } from '@/i18n';
import type { AIPlatformStatus } from '@/api';
import type { AIWorkflow, MediaKind, Platform } from '@/lib/ai-page';
import { PlatformBadge } from './PlatformBadge';

/**
 * The word key of a category. A category's own name is not a word path — a dot in it would be read as another
 * level — so each has a key of its own, and one that is not known keeps its name as it is.
 */
const CATEGORY_KEYS: Record<string, string> = {
  krea2: 'krea2',
  moss: 'moss',
  'qwen2.1': 'qwen21',
  'image-upscale': 'imageUpscale',
  'video-upscale': 'videoUpscale',
  apps: 'apps',
  'api-key': 'apiKey',
};
const categoryKey = (category: string) => CATEGORY_KEYS[category] ?? category.replace(/[^a-z0-9]+/gi, '');

export function WorkflowCatalog({
  media,
  categories,
  category,
  onCategory,
  workflows,
  selectedId,
  onSelect,
  platform,
  onPlatform,
  statuses = [],
}: {
  /** the tab that is open now */
  media: MediaKind;
  /** the categories this tab has cards in */
  categories: readonly string[];
  /** the category that is shown now; 'all' shows every card */
  category: string;
  onCategory: (next: string) => void;
  /** the cards of the tab */
  workflows: readonly AIWorkflow[];
  /** the card that is chosen */
  selectedId: string | null;
  onSelect: (next: AIWorkflow) => void;
  /** the platform the chosen card runs on */
  platform: Platform;
  onPlatform: (next: Platform) => void;
  /** what each platform can do here; a platform that cannot run says why (the server's own words) */
  statuses?: readonly AIPlatformStatus[];
}) {
  const t = useT();
  const shown = category === 'all' ? workflows : workflows.filter((one) => one.category === category);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-ai-catalog="" data-ai-media={media}>
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto pb-0.5" role="tablist" aria-label={t('ai.catalog.title')}>
        <button
          type="button"
          role="tab"
          aria-selected={category === 'all'}
          data-ai-category="all"
          onClick={() => onCategory('all')}
          className={`shrink-0 rounded-md px-2 py-1 text-[11.5px] font-semibold transition ${
            category === 'all' ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
          }`}
        >
          {t('ai.categories.all')}
        </button>
        {categories.map((one) => (
          <button
            key={one}
            type="button"
            role="tab"
            aria-selected={category === one}
            data-ai-category={one}
            onClick={() => onCategory(one)}
            className={`shrink-0 rounded-md px-2 py-1 text-[11.5px] font-semibold transition ${
              category === one ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
            }`}
          >
            {t(`ai.categories.${categoryKey(one)}`)}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
        {shown.length ? shown.map((one) => {
          const active = one.id === selectedId;
          return (
            <button
              key={one.id}
              type="button"
              data-ai-card={one.id}
              aria-pressed={active}
              onClick={() => onSelect(one)}
              className={`flex shrink-0 flex-col gap-1 rounded-xl border p-2.5 text-left transition ${
                active
                  ? 'border-[var(--accent)] bg-[var(--bg-hover)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[12.5px] font-semibold text-[var(--text)]">{one.name}</span>
                {one.featureApp ? (
                  <span className="shrink-0 rounded bg-[var(--bg-field)] px-1 py-px text-[10px] font-medium text-[var(--text-faint)]">
                    {t('ai.catalog.featureApp')}
                  </span>
                ) : null}
              </span>
              {one.summary ? (
                <span className="line-clamp-2 text-[11.5px] leading-snug text-[var(--text-muted)]">{one.summary}</span>
              ) : null}
              <span className="flex items-center gap-2 pt-0.5">
                {one.requires?.comfyui ? (
                  <span className="truncate text-[10.5px] text-[var(--text-faint)]">
                    {t('ai.catalog.needs')} ComfyUI {one.requires.comfyui}
                  </span>
                ) : null}
                {active ? (
                  <span className="ml-auto shrink-0">
                    <PlatformBadge platform={platform} platforms={one.platforms} onChange={onPlatform} statuses={statuses} />
                  </span>
                ) : null}
              </span>
            </button>
          );
        }) : (
          <p className="px-1 py-3 text-[12px] text-[var(--text-muted)]">{t('ai.catalog.empty')}</p>
        )}
      </div>
    </div>
  );
}
