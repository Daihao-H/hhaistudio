/**
 * Settings → Developer's environment check (studio/server/selfcheck.mjs): what this computer has for making films
 * here — the audio engine and the backends it reports, the graphics card, the weights, Breeze, the port, ffmpeg — each
 * with where it stands and what to do, and the whole in one line (ready, ready but degraded, or not yet). A check that
 * could not look says so ("not known") instead of blaming the computer; "Check again" forgets the engine's answer and
 * asks everything once more.
 */
import React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { useT } from '@/i18n';
import type { SettingsSection } from './SettingsModal';
import { SettingsButton, SettingsGroup, SettingsItem } from './ui';

export type SelfCheckStatus = 'pass' | 'warn' | 'fail' | 'unknown';
export type SelfCheckOverall = 'ready' | 'degraded' | 'blocked';

/** One line of the check, as the server answers it: what it is about, where it stands, and the values to say it by. */
export interface SelfCheckItem {
  id: string;
  status: SelfCheckStatus;
  code: string;
  params?: Record<string, string | number>;
  /** the settings page where it is put right, when there is one */
  fix?: 'models' | 'general';
}

export interface SelfCheckAnswer {
  at: string;
  overall: SelfCheckOverall;
  items: SelfCheckItem[];
}

async function readSelfCheck(refresh: boolean): Promise<SelfCheckAnswer> {
  /* the server bounds a pass to about 20 s; the panel stops waiting just past that, so a stuck probe leaves a button
     to press rather than a spinner for ever */
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), 25_000);
  try {
    const res = await fetch(`/api/local-models/selfcheck${refresh ? '?refresh=1' : ''}`, { cache: 'no-store', signal: abort.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json() as SelfCheckAnswer;
  } finally {
    window.clearTimeout(timer);
  }
}

const TONE: Record<SelfCheckStatus, string> = {
  pass: 'bg-[var(--ok)]',
  warn: 'bg-[var(--warn)]',
  fail: 'bg-[var(--err)]',
  unknown: 'bg-[var(--text-faint)]',
};

const MARK: Record<SelfCheckOverall, React.ReactNode> = {
  ready: <CheckCircle2 size={16} className="text-[var(--ok)]" aria-hidden />,
  degraded: <AlertTriangle size={16} className="text-[var(--warn)]" aria-hidden />,
  blocked: <XCircle size={16} className="text-[var(--err)]" aria-hidden />,
};

/** A phrase with `{name}` filled from the item's values; a phrase that names nothing is shown as it is. */
function fill(text: string, params?: Record<string, string | number>): string {
  let out = text;
  for (const [key, value] of Object.entries(params ?? {})) out = out.replaceAll(`{${key}}`, String(value));
  return out;
}

export function EnvironmentCheckPanel({ onGo }: { onGo: (section: SettingsSection) => void }) {
  const t = useT();
  const [answer, setAnswer] = React.useState<SelfCheckAnswer | null>(null);
  const [state, setState] = React.useState<'loading' | 'idle' | 'failed'>('loading');

  const run = React.useCallback((refresh: boolean) => {
    setState('loading');
    void readSelfCheck(refresh).then((next) => { setAnswer(next); setState('idle'); }, () => setState('failed'));
  }, []);
  React.useEffect(() => { run(false); }, [run]);

  const counts = { pass: 0, warn: 0, fail: 0, unknown: 0 };
  for (const item of answer?.items ?? []) counts[item.status]++;
  const summary = t('settings.selfCheck.summary')
    .replaceAll('{pass}', String(counts.pass))
    .replaceAll('{warn}', String(counts.warn))
    .replaceAll('{fail}', String(counts.fail))
    .replaceAll('{unknown}', String(counts.unknown));

  const overall = answer ? t(`settings.selfCheck.overall.${answer.overall}`) : t('settings.selfCheck.group');

  return (
    <SettingsGroup title={t('settings.selfCheck.group')} footnote={t('settings.selfCheck.intro')}>
      <SettingsItem
        mark={answer ? MARK[answer.overall] : null}
        title={overall}
        description={state === 'failed' ? t('settings.selfCheck.failed') : answer ? summary : t('settings.selfCheck.checking')}
        control={(
          <SettingsButton disabled={state === 'loading'} onClick={() => run(true)}>
            {state === 'loading' ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <RefreshCw size={15} aria-hidden />}
            {state === 'loading' ? t('settings.selfCheck.checking') : t('settings.selfCheck.check')}
          </SettingsButton>
        )}
      >
        {answer ? (
          <ul className="flex flex-col gap-1.5">
            {answer.items.map((item) => {
              const why = fill(t(`settings.selfCheck.why.${item.code}`), item.params);
              const advice = item.status === 'pass' ? null : t(`settings.selfCheck.advice.${item.id}`);
              return (
                <li key={item.id} className="flex gap-2.5 rounded-[6px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[13px] leading-snug">
                  <span className={`mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full ${TONE[item.status]}`} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-[var(--text)]">{t(`settings.selfCheck.items.${item.id}`)}</span>
                      <span className="text-[var(--text-faint)]">{t(`settings.selfCheck.status.${item.status}`)}</span>
                    </div>
                    <div className="break-words text-[var(--text-muted)]">{why}</div>
                    {advice ? <div className="break-words text-[var(--text-faint)]">{advice}</div> : null}
                  </div>
                  {item.fix ? (
                    <button type="button" onClick={() => onGo(item.fix === 'general' ? 'general' : 'models')}
                      className="shrink-0 self-center text-[var(--text-muted)] underline underline-offset-2 transition hover:text-[var(--text)]">
                      {t('settings.selfCheck.fix')}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </SettingsItem>
    </SettingsGroup>
  );
}
