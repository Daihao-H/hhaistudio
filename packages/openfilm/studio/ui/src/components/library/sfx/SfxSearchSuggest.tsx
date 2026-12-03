/**
 * 搜索框：最近搜索 + 标签前缀补全 + 布尔语法报错。
 *
 * 三件事在一处，但各自独立：
 *  1. **最近 10 条搜索词**：存在这台电脑上（`openfilm.sfx.searchHistory`），
 *     敲回车就记一条；下拉里点一条即回填。历史读写在 `lib/searchHistory.ts`
 *     （纯函数 + 可注入存储），这里只负责画。
 *  2. **标签前缀补全**：词表来自服务端（`tags.json` + `ai-tags.json`），
 *     按当前打的半截词给前缀候选；系统分类标签（`ucs:`）不进候选。
 *  3. **布尔语法报错**：表达式写错时**说清错在哪**（哪一类错、第几个字符），
 *     而不是静默当成普通文本搜。
 *
 * 错误文案是**结构化**的：模型层（`lib/query.ts`）只给出「错在哪一类、错在哪」，
 *     这句话由本组件按 i18n 拼 —— 所以界面有多语言，模型层没有硬编码中文。
 *
 * 本组件**不读 store**：历史要么由面板传进来（`history`），要么组件自己从
 *     localStorage 读；词表与错误都由 props 进。
 */
import React from 'react';
import { AlertCircle, History, Search, X } from 'lucide-react';
import { useT } from '@/i18n';
import type { QueryError } from './lib/query';
import { describeQueryError, hasBooleanSyntax } from './lib/query';
import {
  applyCompletion,
  partialTermOf,
  pushSearchHistory,
  readSearchHistory,
  suggestFromTags,
  writeSearchHistory,
  type TagLike,
} from './lib/searchHistory';

export interface SfxSearchSuggestProps {
  /** 输入框里的字（受控） */
  value: string;
  /** 改字 */
  onChange: (next: string) => void;
  /** 回车提交 */
  onSubmit?: (value: string) => void;
  /** 词表（标签名，或服务端 `{ tag, count }` 的形状） */
  tags?: readonly TagLike[];
  /** 最近搜索（不给就用本机存的） */
  history?: readonly string[];
  /** 布尔语法错误（`describeQueryError` 的结果）；不传就由本组件按输入自己算，传 `null` 表示先不报 */
  error?: QueryError | null;
  placeholder?: string;
  ariaLabel?: string;
  /** 提交后记进历史（默认记） */
  remember?: boolean;
  /** 补全时是否自动补一个空格（默认不补，方便继续改） */
  className?: string;
}

/** 错误 → i18n 词条（模型层给的 kind 直接就是词条的后半截） */
const ERROR_KEYS: Record<QueryError['kind'], string> = {
  unclosedQuote: 'unclosedQuote',
  unclosedParen: 'unclosedParen',
  unexpectedClose: 'unexpectedClose',
  emptyGroup: 'emptyGroup',
  danglingOperator: 'danglingOperator',
};

/** 下拉里的一项 */
type Option =
  | { kind: 'history'; value: string }
  | { kind: 'tag'; value: string };

export function SfxSearchSuggest(props: SfxSearchSuggestProps) {
  const t = useT();
  const { value, onChange } = props;
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);

  /* 历史：props 优先，否则读本机存的 */
  const [stored, setStored] = React.useState<string[]>([]);
  React.useEffect(() => {
    if (props.history) return;
    setStored(readSearchHistory());
  }, [props.history]);

  const history = props.history ?? stored;

  /* 补全：按当前这半截词 */
  const partial = partialTermOf(value);
  const completions = React.useMemo(
    () => (props.tags ? suggestFromTags(partial, props.tags) : []),
    [props.tags, partial],
  );

  const historyOptions = React.useMemo(() => {
    const out: Option[] = [];
    for (const one of history) {
      if (one && one !== value.trim()) out.push({ kind: 'history', value: one });
      if (out.length >= 10) break;
    }
    return out;
  }, [history, value]);

  const tagOptions = React.useMemo(() => {
    const out: Option[] = [];
    for (const one of completions) {
      if (!historyOptions.some((item) => item.value.toLowerCase() === one.toLowerCase())) {
        out.push({ kind: 'tag', value: one });
      }
      if (out.length >= 8) break;
    }
    return out;
  }, [completions, historyOptions]);

  /* 键盘上下走的是「摊平后」的顺序 */
  const options: Option[] = React.useMemo(
    () => [...historyOptions, ...tagOptions],
    [historyOptions, tagOptions],
  );

  /* 字变了就把高亮收回第一项 */
  React.useEffect(() => {
    setActive(0);
  }, [value]);

  const close = () => {
    setOpen(false);
    setActive(0);
  };

  const pick = (option: Option) => {
    if (option.kind === 'tag') {
      onChange(applyCompletion(value, option.value));
    } else {
      onChange(option.value);
    }
    close();
  };

  const submit = () => {
    const text = value.trim();
    if (!text) return;
    if (props.remember !== false) {
      const next = pushSearchHistory(text, history);
      setStored(next);
      writeSearchHistory(next);
    }
    props.onSubmit?.(text);
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      close();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!open || !options.length) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const next = (active + step + options.length) % options.length;
      setActive(next);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (open && options.length && active >= 0 && active < options.length) {
        pick(options[active]);
        return;
      }
      submit();
    }
  };

  /**
   * 错误：面板传了就用面板的；没传就**自己按当前这串字算**。
   *
   * 传 `error={null}` = 明说「这串字没问题」（例如用户还在打字，面板想先按住不报）。
   */
  const queryError = props.error !== undefined ? props.error : describeQueryError(value);

  const errorText = queryError
    ? t(`audioWork.sfxLib.search.error.${ERROR_KEYS[queryError.kind]}`)
        .replace('{at}', String(queryError.at + 1))
        .replace('{word}', queryError.word)
    : '';

  return (
    <div
      className={`relative ${props.className ?? ''}`}
      /* 焦点离开这块就收起下拉（focusout 会冒泡，relatedTarget 在里面就不收） */
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (!next || !e.currentTarget.contains(next)) close();
      }}
    >
      <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-[var(--bg-field)] px-2.5 text-[var(--text-faint)] focus-within:ring-1 focus-within:ring-[var(--accent)]">
        <Search size={14} />
        <input
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={props.placeholder ?? t('audioWork.sfxLib.searchPlaceholder')}
          aria-label={props.ariaLabel ?? props.placeholder ?? t('audioWork.sfxLib.searchPlaceholder')}
          aria-expanded={open}
          role="combobox"
          aria-autocomplete="list"
          className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
        />
        {value ? (
          <button
            type="button"
            aria-label={t('audioWork.sfxLib.clearSearch')}
            onClick={() => {
              onChange('');
              close();
            }}
            className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[var(--text-faint)] hover:text-[var(--text)]"
          >
            <X size={11} strokeWidth={2.6} />
          </button>
        ) : null}
      </label>

      {open && options.length ? (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-9 z-30 max-h-64 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-1 shadow-lg"
        >
          {historyOptions.length ? (
            <>
              <div className="px-2.5 pb-0.5 pt-1 text-[10.5px] text-[var(--text-faint)]">
                {t('audioWork.sfxLib.search.history')}
              </div>
              {historyOptions.map((option, index) => (
                <button
                  key={`history:${option.value}`}
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  /* 用 mousedown 而不是 click：否则 blur 先发生，下拉已经关了 */
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(option);
                  }}
                  onMouseEnter={() => setActive(index)}
                  className={`flex w-full items-center gap-2 px-2.5 py-1 text-left text-[12px] ${
                    index === active ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  <History size={12} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{option.value}</span>
                </button>
              ))}
            </>
          ) : null}
          {tagOptions.length ? (
            <>
              <div className="px-2.5 pb-0.5 pt-1 text-[10.5px] text-[var(--text-faint)]">
                {t('audioWork.sfxLib.search.suggest')}
              </div>
              {tagOptions.map((option, index) => {
                const flat = historyOptions.length + index;
                return (
                  <button
                    key={`tag:${option.value}`}
                    type="button"
                    role="option"
                    aria-selected={flat === active}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(option);
                    }}
                    onMouseEnter={() => setActive(flat)}
                    className={`flex w-full items-center gap-2 px-2.5 py-1 text-left text-[12px] ${
                      flat === active ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <span className="w-3 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{option.value}</span>
                  </button>
                );
              })}
            </>
          ) : null}
        </div>
      ) : null}

      {errorText ? (
        <p role="alert" className="mt-1 flex items-start gap-1 text-[11.5px] text-[var(--danger,#e5484d)]">
          <AlertCircle size={12} className="mt-0.5 shrink-0" />
          <span>{errorText}</span>
        </p>
      ) : hasBooleanSyntax(value) ? (
        <p className="mt-1 text-[11px] text-[var(--text-faint)]">{t('audioWork.sfxLib.search.booleanHint')}</p>
      ) : null}
    </div>
  );
}

export default SfxSearchSuggest;
