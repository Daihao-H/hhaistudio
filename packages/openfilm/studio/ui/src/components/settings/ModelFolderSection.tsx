/**
 * The model-folder block in Settings → Services → Local services, one per kind: that kind's root (shown, changed with
 * the system's folder dialog), the folders added beside it, and the picker between that kind's downloaded models
 * (group A) and the ones the scan found in its roots (group B, each tagged with its folder). Its states follow the
 * design's table: scanning, an unreachable root, an empty one, a folder without models, a duplicate, a bad path, and
 * the model chosen last time gone (the server fell back to the default).
 */
import { FolderOpen } from 'lucide-react';
import { useT } from '@/i18n';
import { basenameOf } from '@/lib/export-jobs';
import type { LocalKind, LocalModel, ScanModel } from '@/lib/local-models';
import { SettingsButton, settingsError } from './ui';

export function ModelFolderSection({ kind, rootPath, extraFolders, onPickRoot, onAddFolder, onRemoveFolder, models, selectedId, onSelect, scanning, rootExists, selectedLost, notice }: {
  /** the kind this block configures: its own folders and its own models only */
  kind: LocalKind;
  rootPath: string | null;
  extraFolders: string[];
  onPickRoot: () => void;
  onAddFolder: () => void;
  onRemoveFolder: (path: string) => void;
  /** group A (downloaded) and group B (scanned); each is narrowed to this kind below */
  models: { downloaded: LocalModel[]; scanned: ScanModel[] };
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** the scan has not answered yet: the picker shows its placeholder and the buttons cannot be tapped twice */
  scanning: boolean;
  rootExists: boolean;
  /** the model chosen last time is gone: the server said it fell back to the default */
  selectedLost: boolean;
  /** what the last action was refused with (no model in the folder, already listed, a bad path) */
  notice: string | null;
}) {
  const t = useT();
  const name = t(`settings.local.kinds.${kind}`);
  /* this block only ever offers its own kind, even if a caller passes the whole list */
  const downloaded = models.downloaded.filter((m) => m.kind === kind);
  const scanned = models.scanned.filter((m) => m.kind === kind);
  const none = scanned.length === 0;
  const selectId = `model-folder-select-${kind}`;
  return (
    <section className="mt-7">
      <h3 className="mb-1 flex items-center gap-2 text-[13px] font-medium text-[var(--text-faint)]">
        <FolderOpen size={14} strokeWidth={1.75} />
        {t('settings.local.rootDir.forKind').replace('{kind}', name)}
      </h3>
      <p className="mb-1 text-[12px] text-[var(--text-faint)]">{t('settings.local.rootDir.ggufOnly')}</p>
      <div className="flex flex-col divide-y divide-[var(--border)] border-y border-[var(--border)]">
        <div className="flex items-center gap-3 py-3">
          <div className="min-w-0 flex-1 truncate text-[14.5px] font-medium text-[var(--text)]">{rootPath}</div>
          <SettingsButton onClick={onPickRoot}>{t('settings.local.rootDir.change')}</SettingsButton>
        </div>
        {extraFolders.map((folder) => (
          <div key={folder} className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1 truncate text-[14px] text-[var(--text-muted)]">{folder}</div>
            <SettingsButton variant="quiet" onClick={() => onRemoveFolder(folder)}>{t('settings.local.rootDir.remove')}</SettingsButton>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <SettingsButton onClick={onAddFolder} disabled={scanning}>{t('settings.local.rootDir.addFolder')}</SettingsButton>
      </div>

      <label className="mt-4 block text-[13px] text-[var(--text-faint)]" htmlFor={selectId}>
        {t('settings.local.rootDir.selectForKind').replace('{kind}', name)}
      </label>
      <select id={selectId} value={selectedId ?? ''} disabled={scanning || none} onChange={(e) => onSelect(e.target.value === '' ? null : e.target.value)}
        className="mt-1 h-10 w-full min-w-0 rounded-[8px] border border-[var(--border)] bg-transparent px-3 text-[14px] text-[var(--text)] outline-none transition hover:border-[var(--border-strong)] focus:border-[var(--text-muted)] disabled:opacity-50">
        {scanning || none ? <option value="">{scanning ? t('settings.local.rootDir.scanning') : t('settings.local.rootDir.title')}</option> : (
          <>
            <optgroup label={t('settings.local.rootDir.groupDownloaded')}>
              {downloaded.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </optgroup>
            <optgroup label={t('settings.local.rootDir.groupFolder')}>
              {scanned.map((m) => (
                <option key={m.id} value={m.id}>{m.name} · {t('settings.local.rootDir.folderTag').replace('{folder}', basenameOf(m.folder))}</option>
              ))}
            </optgroup>
          </>
        )}
      </select>

      {selectedLost ? <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--text-muted)]">{t('settings.local.rootDir.missingAfterRestart')}</p> : null}
      {none && !scanning ? (
        <p className={`mt-2 text-[13.5px] leading-relaxed ${rootExists ? 'text-[var(--text-faint)]' : 'text-[var(--text-muted)]'}`}>
          {rootExists ? t('settings.local.rootDir.empty') : t('settings.local.rootDir.unreachable')}
        </p>
      ) : null}
      {notice ? <p className={`mt-2 ${settingsError}`}>{notice}</p> : null}
    </section>
  );
}
