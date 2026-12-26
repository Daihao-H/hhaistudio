/**
 * 素材库里的提示词一类（方案一 C26）：这个人自己留着的提示词，全局一份，跨项目共享。
 *
 * 数据在服务端（studio/server/prompts.mjs），前端这一层只管读写与摆出来：
 * 搜索 / 新建 / 编辑 / 复制 / 删除 / 收藏。三个入口共用这同一份——输入区星星工具条的
 * 「存为提示词」（components/ai/AIPage.tsx）、Agent 回复区、还有这里（见 lib/prompts.ts 的说明）。
 */
import React from 'react';
import { Copy, Pencil, Plus, Search, Star, Trash2, X } from 'lucide-react';
import { useT } from '@/i18n';
import { api } from '@/api';
import { promptExcerpt, promptName, promptProblem, searchPrompts, toDraft, type PromptAsset } from '@/lib/prompts';

/** 编辑中的那一条（新建时是空的）。 */
interface Editing {
  id: string | null;
  title: string;
  content: string;
  tags: string;
}

export function PromptPane() {
  const t = useT();
  const [list, setList] = React.useState<PromptAsset[]>([]);
  const [query, setQuery] = React.useState('');
  const [editing, setEditing] = React.useState<Editing | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);

  const read = React.useCallback(() => {
    void api.prompts().then((prompts) => { setList(prompts); setLoaded(true); }, () => setLoaded(true));
  }, []);
  React.useEffect(() => { read(); }, [read]);

  const found = searchPrompts(list, query);

  const startNew = () => { setEditing({ id: null, title: '', content: '', tags: '' }); setProblem(null); };
  const startEdit = (prompt: PromptAsset) => {
    setEditing({ id: prompt.id, title: prompt.title ?? '', content: prompt.content, tags: prompt.tags.join(', ') });
    setProblem(null);
  };

  const save = async () => {
    if (!editing) return;
    const draft = toDraft({ title: editing.title, content: editing.content, tags: editing.tags.split(',') });
    const why = promptProblem(draft);
    if (why) { setProblem(why === 'empty' ? t('ai.prompts.emptyContent') : t('ai.prompts.tooLong')); return; }
    setBusy(true);
    try {
      if (editing.id) await api.promptUpdate(editing.id, draft);
      else await api.promptCreate(draft);
      setEditing(null);
      setProblem(null);
      read();
    } catch (e: unknown) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (prompt: PromptAsset) => {
    setBusy(true);
    try {
      const title = promptName(prompt);
      await api.promptCreate({ ...(title ? { title: `${title}${t('ai.prompts.copySuffix')}` } : {}), content: prompt.content, tags: [...prompt.tags] });
      read();
    } catch (e: unknown) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (prompt: PromptAsset) => {
    setBusy(true);
    try {
      await api.promptDelete(prompt.id);
      if (editing?.id === prompt.id) setEditing(null);
      read();
    } catch (e: unknown) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const favorite = async (prompt: PromptAsset) => {
    setBusy(true);
    try {
      await api.promptUpdate(prompt.id, { favorite: !prompt.favorite });
      read();
    } catch (e: unknown) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex gap-2 px-3 pb-2 pt-2.5">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[6px] bg-[var(--bg-field)] px-2.5 text-[var(--text-faint)] focus-within:ring-1 focus-within:ring-[var(--accent)]">
          <Search size={14} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('ai.prompts.search')}
            aria-label={t('ai.prompts.search')}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
        </label>
        <button type="button" onClick={startNew} disabled={busy}
          className="flex h-8 shrink-0 items-center gap-1 rounded-[6px] bg-[var(--bg-field)] px-2.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
          <Plus size={14} />{t('ai.prompts.new')}
        </button>
      </div>

      {problem ? <p role="alert" className="px-3 pb-2 text-[12px] leading-[18px] text-[var(--danger)]">{problem}</p> : null}

      {editing ? (
        <div className="mx-3 mb-2 flex flex-col gap-2 rounded-[8px] border border-[var(--border)] p-2.5">
          <input
            value={editing.title}
            onChange={(e) => setEditing({ ...editing, title: e.target.value })}
            placeholder={t('ai.prompts.titlePlaceholder')}
            aria-label={t('ai.prompts.titlePlaceholder')}
            className="h-8 rounded-[6px] bg-[var(--bg-field)] px-2.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          <textarea
            value={editing.content}
            onChange={(e) => setEditing({ ...editing, content: e.target.value })}
            placeholder={t('ai.prompts.contentPlaceholder')}
            aria-label={t('ai.prompts.contentPlaceholder')}
            rows={5}
            className="resize-y rounded-[6px] bg-[var(--bg-field)] px-2.5 py-2 text-[13px] leading-[18px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          <input
            value={editing.tags}
            onChange={(e) => setEditing({ ...editing, tags: e.target.value })}
            placeholder={t('ai.prompts.tagsPlaceholder')}
            aria-label={t('ai.prompts.tagsPlaceholder')}
            className="h-8 rounded-[6px] bg-[var(--bg-field)] px-2.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          <div className="flex gap-2">
            <button type="button" onClick={() => void save()} disabled={busy}
              className="h-7 rounded-[6px] bg-[var(--bg-field)] px-2.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
              {t('ai.prompts.save')}
            </button>
            <button type="button" onClick={() => { setEditing(null); setProblem(null); }}
              className="flex h-7 items-center gap-1 rounded-[6px] px-2.5 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
              <X size={13} />{t('ai.prompts.cancel')}
            </button>
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-[calc(var(--drawer-under,0px)+12px)]">
        {!found.length ? (
          <p className="px-1 pt-10 text-center text-[13px] leading-relaxed text-[var(--text-faint)]">
            {loaded ? (query ? t('ai.prompts.noneFound') : t('ai.prompts.empty')) : t('ai.prompts.loading')}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {found.map((prompt) => (
              <li key={prompt.id} className="group flex items-start gap-2 rounded-[8px] px-1 py-1.5 hover:bg-[var(--bg-hover)]">
                <button type="button" onClick={() => startEdit(prompt)}
                  className="min-w-0 flex-1 text-left">
                  <div className="truncate text-[13px] font-medium leading-[17px] text-[var(--text)]">{promptName(prompt)}</div>
                  <div className="truncate text-[11px] leading-[15px] text-[var(--text-faint)]">{promptExcerpt(prompt, 90)}</div>
                </button>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button type="button" aria-label={t(prompt.favorite ? 'ai.prompts.unfavorite' : 'ai.prompts.favorite')} aria-pressed={prompt.favorite}
                    onClick={() => void favorite(prompt)}
                    className={`rounded-[6px] p-1 hover:bg-[var(--bg-hover)] ${prompt.favorite ? 'text-[#ffd35a]' : 'text-[var(--text-faint)]'}`}>
                    <Star size={13} fill={prompt.favorite ? 'currentColor' : 'none'} strokeWidth={2} />
                  </button>
                  <button type="button" aria-label={t('ai.prompts.edit')} onClick={() => startEdit(prompt)}
                    className="rounded-[6px] p-1 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                    <Pencil size={13} />
                  </button>
                  <button type="button" aria-label={t('ai.prompts.copy')} onClick={() => void copy(prompt)}
                    className="rounded-[6px] p-1 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                    <Copy size={13} />
                  </button>
                  <button type="button" aria-label={t('ai.prompts.remove')} onClick={() => void remove(prompt)}
                    className="rounded-[6px] p-1 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                    <Trash2 size={13} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
