/** 自动绑骨：上一步产物或本地上传 → 骨架类型 → 提交 → 分阶段进度 → 预览与 FBX/GLB 下载。 */
import React from 'react';
import { Download, Loader2, Play, Square } from 'lucide-react';
import { ApiError, api } from '@/api';
import { useT } from '@/i18n';
import { useModel3D } from '@/lib/model3d-store';
import { errorKey } from '@/lib/model3d';
import { MODEL3D_WORKFLOWS } from '@/lib/model3d-workflows';
import { SourcePicker } from './SourcePicker';
import { RigModePicker } from './RigModePicker';
import { StageProgress } from './StageProgress';
import { ModelViewerCard } from './ModelViewerCard';
import { ExportRow } from './ExportRow';
import type { Model3DTaskState } from '@/api';

const finishedGlb = (task: Model3DTaskState | null) => (task?.state === 'done' ? task.outputs?.find((one) => one.kind === 'glb') : undefined);
const finishedGlbUrl = (projectId: string, task: Model3DTaskState | null): string | null => {
  const glb = finishedGlb(task);
  return task && glb ? api.model3dAssetUrl(projectId, { taskId: task.id, file: glb.file }) : null;
};

export function AutoRigPanel({ projectId, engineReady }: { projectId: string; engineReady: boolean }) {
  const t = useT();
  const meshTask = useModel3D((state) => state.meshTask);
  const source = useModel3D((state) => state.source);
  const mode = useModel3D((state) => state.rigMode);
  const task = useModel3D((state) => state.rigTask);
  const meshProjectId = useModel3D((state) => state.meshProjectId);
  const rigProjectId = useModel3D((state) => state.rigProjectId);
  const submitting = useModel3D((state) => state.submitting);
  const setSource = useModel3D((state) => state.setSource);
  const setMode = useModel3D((state) => state.setRigMode);
  const setTask = useModel3D((state) => state.setRigTask);
  const setSubmitting = useModel3D((state) => state.setSubmitting);
  const [error, setError] = React.useState('');
  const [detail, setDetail] = React.useState('');
  /* 产物可能落在启动任务时的项目里；切项目后仍要能预览/下载 */
  const origin = rigProjectId ?? projectId;
  const meshOrigin = meshProjectId ?? projectId;

  const running = task?.state === 'running';
  const otherRunning = meshTask?.state === 'running';
  const done = task?.state === 'done';
  const resultPreview = finishedGlbUrl(origin, task);
  const fbx = done ? task.outputs?.find((one) => one.kind === 'fbx') : undefined;

  /* 第一次进来：有跑完的图片生 3D，就默认用它（「上一步产物」） */
  React.useEffect(() => {
    if (source || !meshTask || meshTask.state !== 'done') return;
    const glb = meshTask.outputs?.find((one) => one.kind === 'glb');
    if (!glb) return;
    setSource({ kind: 'fromMesh', taskId: meshTask.id, url: api.model3dAssetUrl(meshOrigin, { taskId: meshTask.id, file: glb.file }) });
  }, [meshOrigin, meshTask, setSource, source]);

  const submit = async () => {
    if (!source || !engineReady || running || submitting || otherRunning) return;
    setSubmitting(true);
    setError('');
    setDetail('');
    try {
      const next = await api.model3dAutoRig({
        projectId,
        source: source.kind === 'fromMesh' ? { kind: 'fromMesh', taskId: source.taskId } : { kind: 'local', path: source.path },
        mode,
        workflow: MODEL3D_WORKFLOWS.autorig.text,
        workflowName: MODEL3D_WORKFLOWS.autorig.name,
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

  const preview = resultPreview ?? source?.url ?? null;

  return (
    <div className="flex min-h-0 flex-1 gap-2 p-2" data-model3d-panel="autorig">
      <div className="flex min-h-0 w-[46%] min-w-[300px] flex-col gap-2 overflow-y-auto">
        <SourcePicker
          projectId={projectId}
          source={source}
          meshTask={meshTask}
          disabled={running || submitting}
          onPick={setSource}
          onError={setError}
        />
        <RigModePicker mode={mode} disabled={running} onChange={setMode} />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void submit()}
            data-model3d-submit="autorig"
            disabled={!source || !engineReady || running || submitting || otherRunning}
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
        <ModelViewerCard src={preview} autoRotate={!running && Boolean(preview)} empty={t('model3d.preview.empty')} />
        <ExportRow projectId={origin} task={task} />
        {done && !resultPreview && fbx ? (
          <p className="shrink-0 text-[11px] text-[var(--text-faint)]">
            <Download size={10} className="mr-1 inline" />
            {t('model3d.preview.fbxOnly')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
