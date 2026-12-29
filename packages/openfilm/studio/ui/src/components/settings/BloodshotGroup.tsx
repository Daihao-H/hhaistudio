/**
 * 设置 → 通用 → 程序化影片（Bloodshot）：渲染运行时放在哪。
 * 运行时 = 影厅目录 `films/`（一片一个 exe）+ 影片要的 DLL 目录（`win/bin`）。
 * 找法按顺序：这里手选的目录 → 扫过的模型库根 `runtime/bloodshot` → 随包 `resources/bloodshot`。
 * 扫过库的机器不用手选；这里给新机器或换了盘符还没扫库的人一个落点。
 */
import React from 'react';
import { useT } from '@/i18n';
import { api, type StudioPrefs } from '@/api';
import { SettingsButton, SettingsGroup, SettingsItem, settingsError } from './ui';

export function BloodshotGroup() {
  const t = useT();
  const [prefs, setPrefs] = React.useState<StudioPrefs | null>(null);
  const [engine, setEngine] = React.useState<{ ready: boolean; root: string; films: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState('');

  const look = React.useCallback(async () => {
    const [p, found] = await Promise.all([
      api.prefs(),
      api.bloodshotFilms().catch(() => ({ ready: false, root: '', films: [] })),
    ]);
    setPrefs(p);
    setEngine({ ready: found.ready, root: found.root, films: found.films.length });
  }, []);
  React.useEffect(() => { void look(); }, [look]);

  const change = async () => {
    const path = await api.pickFolder(t('settings.blood.pick'), prefs?.bloodshotDir || undefined).catch(() => null);
    if (!path) return;
    setBusy(true);
    setProblem('');
    try {
      await api.setPrefs({ bloodshotDir: path });
      await look();
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    setBusy(true);
    setProblem('');
    try {
      await api.setPrefs({ bloodshotDir: null });
      await look();
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsGroup title={t('settings.blood.group')}>
      <SettingsItem
        title={t('settings.blood.dir')}
        description={t('settings.blood.dirHint')}
        control={(
          <div className="flex items-center gap-2">
            {prefs?.bloodshotDir ? (
              <SettingsButton variant="quiet" disabled={busy} onClick={() => { void reset(); }}>{t('settings.blood.reset')}</SettingsButton>
            ) : null}
            <SettingsButton variant="primary" disabled={busy} onClick={() => { void change(); }}>{t('settings.blood.pick')}</SettingsButton>
          </div>
        )}
      />
      <SettingsItem
        title={t('settings.blood.state')}
        description={(
          <span className="mt-1 block break-all font-mono text-[13px]" title={prefs?.bloodshotDir || engine?.root || ''}>
            {prefs?.bloodshotDir || engine?.root || t('settings.blood.none')}
          </span>
        )}
        control={(
          <span className={engine?.ready ? undefined : settingsError} role="status">
            {engine?.ready ? t('settings.blood.ready').replace('{count}', String(engine.films)) : t('settings.blood.missing')}
          </span>
        )}
      />
      {problem ? <p className={settingsError} role="alert">{problem}</p> : null}
    </SettingsGroup>
  );
}
