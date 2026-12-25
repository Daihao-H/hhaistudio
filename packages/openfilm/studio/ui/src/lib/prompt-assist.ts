/**
 * 提示词优化与图片反推共享的纯运行时逻辑（无 React / 无 DOM 依赖，可用 node --test 直接做行为测试）。
 * 抽出来的目的：让「错误按 code 映射 i18n」「多参考图选择」「请求竞态与取消」「覆盖撤销」都由真实函数测试钉住，
 * 而不是只靠源码字符串正则假装全绿。
 */

export const PROMPT_TEXT_LIMIT = 2000;

export type PromptErrorKind =
  | 'not-connected'
  | 'no-model'
  | 'no-key'
  | 'no-assets'
  | 'no-vision'
  | 'no-balance'
  | 'local-vision-down'
  | 'text-too-long'
  | 'unsupported-media'
  | 'provider-failed'
  | 'empty-answer'
  | 'cancelled'
  | 'failed';

export interface PromptErrorInfo {
  kind: PromptErrorKind;
  code: string;
  /** 完整 i18n key（例如 `ai.sparkle.noVision`） */
  i18nKey: string;
  /** 服务端原始说明，只作为 detail 附注（如放在 title 提示里），不直接替代本地化主文案 */
  detail: string;
}

export function promptErrorInfo(err: unknown): PromptErrorInfo {
  const rec = (err && typeof err === 'object' ? err : {}) as { status?: unknown; code?: unknown; name?: unknown; body?: { code?: unknown }; extra?: { code?: unknown } };
  const rawCode = rec.body?.code ?? rec.extra?.code ?? rec.code;
  const code = typeof rawCode === 'string' ? rawCode : '';
  const status = typeof rec.status === 'number' ? rec.status : 0;
  const detail = err instanceof Error && err.message ? err.message : '';
  const make = (kind: PromptErrorKind, i18nKey: string): PromptErrorInfo => ({ kind, code, i18nKey, detail });

  if (code === 'cancelled' || rec.name === 'AbortError') return make('cancelled', 'ai.sparkle.cancelled');
  if (code === 'no-vision-model') return make('no-vision', 'ai.sparkle.noVision');
  if (code === 'no-key') return make('no-key', 'ai.sparkle.noKey');
  if (code === 'model-not-installed') return make('no-assets', 'ai.sparkle.noAssets');
  if (code === 'no-prompt-model') return make('no-model', 'ai.sparkle.noModel');
  if (code === 'balance') return make('no-balance', 'ai.sparkle.noBalance');
  if (code === 'local-vision-unavailable') return make('local-vision-down', 'ai.sparkle.localVisionUnavailable');
  if (code === 'text-too-long') return make('text-too-long', 'ai.sparkle.textTooLong');
  if (code === 'unsupported-media') return make('unsupported-media', 'ai.sparkle.unsupportedMedia');
  if (code === 'empty-answer') return make('empty-answer', 'ai.sparkle.emptyAnswer');
  if (code === 'provider-failed' || code === 'provider-unavailable') return make('provider-failed', 'ai.sparkle.providerFailed');
  if (status === 404 || status === 501 || code === 'no-such-api') return make('not-connected', 'ai.sparkle.notConnected');
  return make('failed', 'ai.sparkle.failed');
}

/** 从画布输入视图里挑出全部图片参考路径（去重、保序），不静默只看第一个输入。 */
export function imageInputPaths(inputs: readonly { path?: string | null; media?: string | null }[]): string[] {
  const out: string[] = [];
  for (const item of inputs) {
    const p = typeof item?.path === 'string' ? item.path.trim() : '';
    if (p && item.media === 'image' && !out.includes(p)) out.push(p);
  }
  return out;
}

/** 选中参考图：指定的 selected 还在候选里就用它，否则回第一张（空列表回 null）。 */
export function pickImageRef(paths: readonly string[], selected?: string | null): string | null {
  if (selected && paths.includes(selected)) return selected;
  return paths.length ? paths[0] : null;
}

/** 单调递增的「只认最新一次」守卫：旧请求晚返回时 isCurrent 为 false，绝不污染新会话。 */
export class LatestOnly {
  private seq = 0;
  next(): number {
    this.seq += 1;
    return this.seq;
  }
  invalidate(): void {
    this.seq += 1;
  }
  isCurrent(token: number): boolean {
    return token === this.seq;
  }
}

export interface ReverseState {
  busy: boolean;
  result: string;
  via: string;
  problem: string | null;
  /** 服务端原始错误说明（仅作 title/detail 附注） */
  problemDetail: string;
  /** 最近一次错误的 code（如 model-not-installed / local-vision-unavailable），供测试与 UI 区分 */
  problemCode: string;
}

export interface ReverseRequestDeps {
  request: (body: { refs: string[]; media: 'image'; projectId?: string }, opts: { signal: AbortSignal }) => Promise<{ text?: unknown; via?: unknown }>;
  localize: (i18nKey: string) => string;
  /** 服务端原始 detail 是否作为附注一并显示 */
  withDetail?: boolean;
}

/** 反推状态机（与 React 解耦）：支持取消、卸载清理、序号守卫、按 code 本地化错误。 */
export class ReversePromptRunner {
  private seq = 0;
  private controller: AbortController | null = null;
  private listeners = new Set<() => void>();
  private state: ReverseState = { busy: false, result: '', via: '', problem: null, problemDetail: '', problemCode: '' };

  private readonly deps: ReverseRequestDeps;
  constructor(deps: ReverseRequestDeps) {
    this.deps = deps;
  }

  getState = (): ReverseState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private emit(next: ReverseState) {
    this.state = next;
    for (const fn of this.listeners) fn();
  }

  cancel(): void {
    this.seq += 1;
    const ctrl = this.controller;
    this.controller = null;
    if (ctrl) ctrl.abort();
    this.emit({ ...this.state, busy: false, problem: null, problemDetail: '', problemCode: '' });
  }

  reset(): void {
    this.seq += 1;
    this.controller?.abort();
    this.controller = null;
    this.emit({ busy: false, result: '', via: '', problem: null, problemDetail: '', problemCode: '' });
  }

  async run(imageRef: string | string[] | null | undefined, projectId?: string): Promise<string | null> {
    const refs = (Array.isArray(imageRef) ? imageRef : [imageRef]).filter((r): r is string => typeof r === 'string' && Boolean(r.trim())).map((r) => r.trim());
    if (!refs.length || this.state.busy) return null;
    const token = ++this.seq;
    const ctrl = new AbortController();
    this.controller = ctrl;
    this.emit({ ...this.state, busy: true, problem: null, problemDetail: '', problemCode: '' });
    try {
      const answer = await this.deps.request({ refs: refs.slice(0, 4), media: 'image', ...(projectId ? { projectId } : {}) }, { signal: ctrl.signal });
      if (token !== this.seq || ctrl.signal.aborted) return null;
      const text = typeof answer?.text === 'string' ? answer.text.trim() : '';
      if (!text) {
        const info = promptErrorInfo(Object.assign(new Error(this.deps.localize('ai.sparkle.emptyAnswer')), { body: { code: 'empty-answer' } }));
        this.emit({ ...this.state, busy: false, problem: this.deps.localize(info.i18nKey), problemDetail: '', problemCode: info.code });
        return null;
      }
      this.emit({ busy: false, result: text, via: typeof answer.via === 'string' ? answer.via : '', problem: null, problemDetail: '', problemCode: '' });
      return text;
    } catch (e) {
      if (token !== this.seq) return null;
      const info = promptErrorInfo(e);
      if (info.kind === 'cancelled') {
        this.emit({ ...this.state, busy: false, problem: null, problemDetail: '', problemCode: '' });
        return null;
      }
      const localized = this.deps.localize(info.i18nKey);
      this.emit({ ...this.state, busy: false, problem: localized, problemDetail: info.detail, problemCode: info.code });
      return null;
    } finally {
      if (token === this.seq) this.controller = null;
    }
  }
}

export type UndoAction = { type: 'applied'; previous: string } | { type: 'undo' } | { type: 'clear' };
export interface UndoState { undoText: string | null }

export const initialUndoState: UndoState = { undoText: null };

/** 覆盖撤销状态机：applied 记下覆盖前的原文，undo 取出原文并清空撤销入口，避免「撤销后再撤销」回不去。 */
export function undoReducer(state: UndoState, action: UndoAction): UndoState {
  switch (action.type) {
    case 'applied': return { undoText: action.previous };
    case 'undo': return { undoText: null };
    case 'clear': return { undoText: null };
    default: return state;
  }
}
