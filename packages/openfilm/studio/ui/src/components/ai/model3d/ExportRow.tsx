/** 产物下载：GLB 给预览/引擎，FBX 给 DCC；只列出真的存在的那几个。 */
import { Download } from 'lucide-react';
import { api } from '@/api';
import type { Model3DTaskState } from '@/api';
import { useT } from '@/i18n';

export function ExportRow({ projectId, task }: { projectId: string; task: Model3DTaskState | null }) {
  const t = useT();
  const done = task?.state === 'done' ? task : null;
  const files = done?.outputs ?? [];
  if (!done || !files.length) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2" data-model3d-exports="">
      {files.map((one) => (
        <a
          key={one.file}
          href={api.model3dAssetUrl(projectId, { taskId: done.id, file: one.file }, true)}
          download
          data-model3d-download={one.kind}
          className="flex h-[24px] items-center gap-1 rounded-md border border-[var(--border)] px-2 text-[11.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
        >
          <Download size={11} />
          {one.kind === 'fbx' ? t('model3d.export.fbx') : t('model3d.export.glb')}
        </a>
      ))}
    </div>
  );
}
