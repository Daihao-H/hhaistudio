/** 图片生 3D：原图 → 参数 → 提交 → 分阶段进度 → 只读预览与 GLB 下载。 */
import React from 'react';
import { Download, Loader2, Play, Square } from 'lucide-react';
import { ApiError, api } from '@/api';
import { useT } from '@/i18n';
import { MODEL3D_FACES, MODEL3D_TEXTURES, useModel3D } from '@/lib/model3d-store';
import { errorKey } from '@/lib/model3d';
import { MODEL3D_WORKFLOWS } from '@/lib/model3d-workflows';
import { ImageDropZone } from './ImageDropZone';
import { StageProgress } from './StageProgress';
import { ModelViewerCard } from './ModelViewerCard';

const faceKey = (n: number) => (n === 300000 ? 'faces300k' : n === 700000 ? 'faces700k' : 'faces100k');

export function ImageTo3DPanel({ projectId, engineReady }: { projectId: string; engineReady: boolean }) {
  const t = useT();
  const image = useModel3D((state) => state.image);
  const params = useModel3D((state) => state.params);
  const task = useModel3D((state) => state.meshTask);
  const other = useModel3D((state) => state.rigTask);
  const submitting = useModel3D((state) => state.submitting);
  const setImage = useModel3D((state) => state.setImage);
  const patchParams = useModel3D((state) => state.patchParams);
  const setTask = useModel3D((state) => state.setMeshTask);
  const meshProjectId = useModel3D((state) => state.meshProjectId);
  const setSubmitting = useModel3D((state) => state.setSubmitting);
  const [error, setError] = React.useState('');
  const [detail, setDetail] = React.useState('');
  const origin = meshProjectId ?? projectId;

  const running = task?.state === 'running';
  const otherRunning = other?.state === 'running';
  const doneTask = task?.state === 'done' ? task : null;
  const glb = doneTask?.outputs?.find((one) => one.kind === 'glb');
  const preview = doneTask && glb ? api.model3dAssetUrl(origin, { taskId: doneTask.id, file: glb.file }) : null;

  const submit = async () => {
    if (!image || !engineReady || running || submitting || otherRunning) return;
    setSubmitting(true);
    setError('');
    setDetail('');
    try {
      const upload = await api.model3dUploadImage(image.file);
      const next = await api.model3dImage2Mesh({
        projectId,
        taskId: upload.id,
        upload: upload.upload,
        workflow: MODEL3D_WORKFLOWS.image2mesh.text,
        workflowName: MODEL3D_WORKFLOWS.image2mesh.name,
        params,
      });
      setTask(next, projectId);
    } catch (reason) {
      setError(reason instanceof ApiError && typeof reason.body.code === 'string'
        ? t(errorKey(reason.body.code))
        : reason instanceof Error ? reason.message : t('model3d.err.unknown'));
      const said = reason instanceof ApiError && typeof reason.body.detail === 'string' ? reason.body.detail : '';
      setDetail(said);
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async () => {
    if (!task) return;
    try {
      setTask(await api.model3dCancelTask(task.id));
    } catch {
      setError(t('model3d.err.unknown'));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 gap-2 p-2" data-model3d-panel="image2mesh">
      <div className="flex min-h-0 w-[46%] min-w-[300px] flex-col gap-2 overflow-y-auto">
        <ImageDropZone
          image={image}
          disabled={running || submitting}
          onPick={setImage}
          onClear={() => setImage(null)}
          onError={setError}
        />

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px] text-[var(--text-muted)]">
          <span>{t('model3d.param.faces')}</span>
          <div className="flex gap-1">
            {MODEL3D_FACES.map((n) => (
              <button
                key={n}
                type="button"
                disabled={running}
                onClick={() => patchParams({ faces: n })}
                aria-pressed={params.faces === n}
                className={`h-[22px] rounded-md px-1.5 text-[11px] tabular-nums transition ${
                  params.faces === n ? 'bg-[var(--primary)] text-[var(--on-primary)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                } disabled:opacity-50`}
              >
                {t(`model3d.param.${faceKey(n)}`)}
              </button>
            ))}
          </div>
          <span>{t('model3d.param.texture')}</span>
          <div className="flex gap-1">
            {MODEL3D_TEXTURES.map((n) => (
              <button
                key={n}
                type="button"
                disabled={running}
                onClick={() => patchParams({ texture: n })}
                aria-pressed={params.texture === n}
                className={`h-[22px] rounded-md px-1.5 text-[11px] tabular-nums transition ${
                  params.texture === n ? 'bg-[var(--primary)] text-[var(--on-primary)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                } disabled:opacity-50`}
              >
                {n}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={params.removeBg}
              disabled={running}
              onChange={(event) => patchParams({ removeBg: event.target.checked })}
              className="h-3 w-3 accent-[var(--accent)]"
            />
            {t('model3d.param.removeBg')}
          </label>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void submit()}
            data-model3d-submit="image2mesh"
            disabled={!image || !engineReady || running || submitting || otherRunning}
            title={otherRunning ? t('model3d.busy') : !engineReady ? t('model3d.engineOffline') : undefined}
            className="flex h-[26px] items-center gap-1.5 rounded-lg bg-[var(--primary)] px-2.5 text-[12px] font-semibold text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)] disabled:pointer-events-none disabled:opacity-50"
          >
            {submitting ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
            {t('model3d.submit')}
          </button>
          {running ? (
            <button
              type="button"
              onClick={() => void cancel()}
              className="flex h-[26px] items-center gap-1 rounded-lg px-2 text-[11.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
            >
              <Square size={11} />
              {t('model3d.cancel')}
            </button>
          ) : null}
        </div>

        {error ? <p className="text-[11.5px] text-[var(--err)]" data-model3d-error="">{error}</p> : null}
        {detail ? (
          <details className="text-[10.5px] text-[var(--text-faint)]">
            <summary className="cursor-pointer select-none">{t('model3d.details')}</summary>
            <pre className="mt-1 max-h-[120px] overflow-auto whitespace-pre-wrap break-all rounded-md bg-[var(--bg-field)] p-1.5">{detail}</pre>
          </details>
        ) : null}
        {otherRunning ? <p className="text-[11px] text-[var(--text-faint)]">{t('model3d.busy')}</p> : null}
        {task ? <StageProgress task={task} /> : null}
        {task?.state === 'failed' && task.error ? (
          <div className="text-[11.5px] text-[var(--err)]">
            {t(errorKey(task.errorCode))}
            {task.detail ? (
              <details className="mt-0.5 text-[10.5px] text-[var(--text-faint)]">
                <summary className="cursor-pointer select-none">{t('model3d.details')}</summary>
                <pre className="mt-1 max-h-[120px] overflow-auto whitespace-pre-wrap break-all rounded-md bg-[var(--bg-field)] p-1.5">{task.detail}</pre>
              </details>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <ModelViewerCard src={preview} poster={image?.url ?? undefined} autoRotate={Boolean(doneTask)} empty={t('model3d.preview.empty')} />
        {doneTask && glb ? (
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={api.model3dAssetUrl(origin, { taskId: doneTask.id, file: glb.file }, true)}
              className="flex h-[24px] items-center gap-1 rounded-md border border-[var(--border)] px-2 text-[11.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
              data-model3d-download="glb"
            >
              <Download size={11} />
              {t('model3d.export.glb')}
            </a>
          </div>
        ) : null}
      </div>
    </div>
  );
}
