/**
 * Settings → Model licenses (D-16): every model that runs on this computer, who made it, where it is published and
 * under which license — installed or not, since the question is asked before one is downloaded. Those marked
 * "pending" (the encoder and VAE of MOSS-Image, the voice engines) must be confirmed before commercial use.
 */
import React from 'react';
import { ExternalLink } from 'lucide-react';
import { useT } from '@/i18n';
import { localLicenses, type LocalLicense } from '@/lib/local-models';
import { safeExternalUrl } from '@/lib/upstream-links';
import { SettingsGroup, SettingsItem, SettingsPage, settingsError } from './ui';

/** 协议还没有结论的：中文的「待核对 / 待确认」是服务端许可见解里的标注 */
const pendingLicense = (license: string) => /待核对|待确认/.test(license);

export function LicensesSection() {
  const t = useT();
  const [models, setModels] = React.useState<LocalLicense[] | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  React.useEffect(() => {
    void localLicenses().then(setModels, (e: Error) => setProblem(e.message));
  }, []);
  return (
    <SettingsPage note={t('settings.licenses.intro')}>
      <SettingsGroup title={t('settings.licenses.models')}>
        {models === null
          ? (problem ? <p className={settingsError}>{problem}</p> : null)
          : models.map((model) => {
            const site = safeExternalUrl(`https://${model.site}`);
            return (
              <SettingsItem key={model.id}
                title={model.name}
                badge={pendingLicense(model.license) ? <span className="rounded-full border border-[var(--border-strong)] px-2 py-0.5 text-[11.5px] text-[var(--text-muted)]">{t('settings.licenses.pending')}</span> : null}
                description={(
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>{model.by}</span>
                    <span>·</span>
                    <span>{t(`settings.local.kinds.${model.kind}`)}</span>
                    {site ? (
                      <a href={site} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--text-faint)] transition hover:text-[var(--text)]">
                        {model.site}<ExternalLink size={11} />
                      </a>
                    ) : <span className="text-[var(--text-faint)]">{model.site}</span>}
                  </span>
                )}
                control={<span className="text-right text-[13px] text-[var(--text-muted)]">{model.license}</span>}
              />
            );
          })}
      </SettingsGroup>
      <SettingsGroup title={t('settings.licenses.runtimeTitle')}>
        <SettingsItem title="ComfyUI" description={t('settings.licenses.runtime')} control={<span className="text-right text-[13px] text-[var(--text-muted)]">GPL-3.0</span>} />
        <SettingsItem title="7-Zip" description={t('settings.licenses.sevenZip')} control={<span className="text-right text-[13px] text-[var(--text-muted)]">LGPL-2.1</span>} />
      </SettingsGroup>
      <SettingsGroup title={t('settings.licenses.weightsTitle')}>
        <SettingsItem title="MOSS-Image" description={t('settings.licenses.weights')} control={<span className="text-right text-[13px] text-[var(--text-muted)]">Apache-2.0 (DiT)</span>} />
      </SettingsGroup>
    </SettingsPage>
  );
}
