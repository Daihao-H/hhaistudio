/** 绑骨的来源选择：上一步产物 / 本地上传 .glb。 */
import React from 'react';
import { Box, Loader2, Upload } from 'lucide-react';
import { ApiError, api } from '@/api';
import type { Model3DTaskState } from '@/api';
import { useT } from '@/i18n';
import type { Model3DSource } from '@/lib/model3d-store';
import { errorKey } from '@/lib/model3d';

export function SourcePicker({ projectId, source, meshTask, disabled = false, onPick, onError }: {
  projectId: string;
  source: Model3DSource | null;
  meshTask: Model3DTaskState | null;
  disabled?: boolean;
  onPick: (source: Model3DSource) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const input = React.useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = React.useState(false);
  const fromMesh = meshTask?.state === 'done' && meshTask.outputs?.some((one) => one.kind === 'glb') ? meshTask : null;

  const take = async (file: File | undefined) => {
    if (!file || disabled) return;
    if (!file.name.toLowerCase().endsWith('.glb')) { onError(t('model3d.source.localHint')); return; }
    setUploading(true);
    onError('');
    try {
      const upload = await api.model3dUploadMesh(projectId, file);
      onPick({ kind: 'local', path: upload.path, url: api.model3dAssetUrl(projectId, { path: upload.path }), name: upload.name });
    } catch (reason) {
      onError(reason instanceof ApiError && typeof reason.body.code === 'string'
        ? t(errorKey(reason.body.code))
        : reason instanceof Error ? reason.message : t('model3d.err.unknown'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-col gap-1.5" data-model3d-source="">
      <span className="text-[11.5px] text-[var(--text-muted)]">{t('model3d.source.title')}</span>
      <div className="flex gap-1.5">
        <button
          type="button"
          disabled={!fromMesh || disabled}
          onClick={() => fromMesh && onPick({
            kind: 'fromMesh',
            taskId: fromMesh.id,
            url: api.model3dAssetUrl(projectId, { taskId: fromMesh.id, file: 'model.glb' }),
          })}
          aria-pressed={source?.kind === 'fromMesh'}
          className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-[11.5px] transition ${
            source?.kind === 'fromMesh' ? 'border-[var(--accent)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
          } disabled:pointer-events-none disabled:opacity-40`}
        >
          <Box size={13} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">{fromMesh ? t('model3d.source.fromMesh') : t('model3d.source.fromMeshEmpty')}</span>
        </button>
        <button
          type="button"
          disabled={disabled || uploading}
          onClick={() => input.current?.click()}
          aria-pressed={source?.kind === 'local'}
          className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-[11.5px] transition ${
            source?.kind === 'local' ? 'border-[var(--accent)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
          } disabled:pointer-events-none disabled:opacity-40`}
        >
          {uploading ? <Loader2 size={13} className="shrink-0 animate-spin" /> : <Upload size={13} className="shrink-0" />}
          <span className="min-w-0 flex-1 truncate">{source?.kind === 'local' ? source.name : t('model3d.source.local')}</span>
        </button>
      </div>
      <span className="text-[10.5px] text-[var(--text-faint)]">{t('model3d.source.localHint')}</span>
      <input
        ref={input}
        type="file"
        accept=".glb,model/gltf-binary"
        className="hidden"
        data-model3d-mesh-input=""
        onChange={(event) => { void take(event.target.files?.[0]); event.target.value = ''; }}
      />
    </div>
  );
}
