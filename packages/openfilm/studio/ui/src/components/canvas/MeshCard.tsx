/**
 * A 3D modelling node's result card: an interactive GLB preview (`<model-viewer>`, loaded lazily — @google/model-viewer
 * is already a dependency of Studio), a download of the GLB itself, showing the file in its folder, on-demand humanoid
 * auto-rig, and bringing a local GLB in from this computer.
 */
import React from 'react';
import { Box, Download, FolderOpen, Loader2, PersonStanding, Upload } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { meshAssetPath, meshAssetTarget, type MeshAsset } from '@/lib/canvas';
import { useBoard } from './board';

let modelViewerOnce: Promise<unknown> | null = null;
function loadModelViewer(): Promise<unknown> {
  modelViewerOnce ??= import('@google/model-viewer').catch((why) => { modelViewerOnce = null; throw why; });
  return modelViewerOnce;
}

function pickGlbFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.glb,model/gltf-binary';
    let done = false;
    const finish = (file: File | null) => { if (!done) { done = true; resolve(file); } };
    input.onchange = () => finish(input.files?.[0] ?? null);
    input.addEventListener('cancel', () => finish(null), { once: true });
    input.click();
  });
}

/** Pick a local .glb, put it in the project's assets/3d/uploads via model3dUploadMesh, then run it on `id`. */
export function useGlbUpload(id: string): { upload: () => void; uploading: boolean } {
  const board = useBoard();
  const [uploading, setUploading] = React.useState(false);
  const upload = () => {
    if (uploading || !board.projectId || !board.meshAction || board.run(id)) return;
    const projectId = board.projectId;
    void (async () => {
      const file = await pickGlbFile();
      if (!file) return;
      setUploading(true);
      try {
        const made = await api.model3dUploadMesh(projectId, file);
        board.meshAction?.(id, { type: 'upload', path: made.path });
      } catch (why) {
        board.reportError?.(why instanceof Error ? why.message : String(why));
      } finally {
        setUploading(false);
      }
    })();
  };
  return { upload, uploading };
}

export async function revealMeshInFolder(projectId: string, path: string): Promise<void> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/reveal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

const ACTION = 'nodrag flex h-7 items-center gap-1 rounded-full bg-black/55 px-2.5 text-[11.5px] text-white/90 backdrop-blur-md transition hover:bg-black/75 disabled:opacity-50';

export function MeshCard({ id, asset }: { id: string; asset: MeshAsset }) {
  const t = useT();
  const board = useBoard();
  const run = board.run(id);
  const glb = useGlbUpload(id);
  const projectId = board.projectId;
  const rel = meshAssetPath(asset);
  const name = asset.file || rel.split('/').pop() || 'model.glb';
  const downloadName = /\.(glb|fbx)$/i.test(name) ? name : `${name}.glb`;
  const url = projectId ? api.model3dAssetUrl(projectId, meshAssetTarget(asset)) : '';
  const downloadUrl = projectId ? api.model3dAssetUrl(projectId, meshAssetTarget(asset), true) : '';

  const [libReady, setLibReady] = React.useState(false);
  const [libFailed, setLibFailed] = React.useState(false);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const viewerRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    let live = true;
    void loadModelViewer().then(() => { if (live) setLibReady(true); }, () => { if (live) setLibFailed(true); });
    return () => { live = false; };
  }, []);
  React.useEffect(() => {
    setLoadFailed(false);
    const el = viewerRef.current;
    if (!el) return undefined;
    const onError = () => setLoadFailed(true);
    el.addEventListener('error', onError);
    return () => el.removeEventListener('error', onError);
  }, [url, libReady]);

  const showViewer = Boolean(url && libReady && !libFailed && !loadFailed);
  const busy = Boolean(run) || glb.uploading;

  const rigThis = () => {
    if (!board.meshAction || busy) return;
    board.meshAction(id, {
      type: 'rig',
      source: asset.taskId ? { kind: 'fromMesh', taskId: asset.taskId } : { kind: 'local', path: rel },
    });
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[var(--cv-card)]">
      {showViewer ? (
        <model-viewer
          ref={viewerRef}
          src={url}
          alt={name}
          camera-controls
          auto-rotate
          shadow-intensity="1"
          interaction-prompt="none"
          loading="eager"
          className="nodrag nowheel block h-full w-full"
          style={{ width: '100%', height: '100%' }}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 px-6 pb-10 text-center">
          {url && !libFailed && !loadFailed ? <Loader2 size={28} className="animate-spin text-[var(--cv-label)]" /> : <Box size={40} strokeWidth={1.3} className="text-[var(--cv-label)]" />}
          <span className="max-w-full truncate text-[12.5px] text-[var(--cv-label)]" title={rel || name}>{name}</span>
        </div>
      )}
      <div className="nodrag absolute inset-x-2 bottom-2 flex flex-wrap items-center justify-center gap-1.5">
        {downloadUrl ? (
          <a href={downloadUrl} download={downloadName} onClick={(e) => e.stopPropagation()} title={t('canvas.tool.downloadGlb')} className={ACTION}>
            <Download size={11} />{t('canvas.tool.downloadGlb')}
          </a>
        ) : null}
        {projectId && !board.readOnly ? (
          <button type="button" title={rel} onClick={() => {
            void revealMeshInFolder(projectId, rel).catch((why: unknown) => board.reportError?.(why instanceof Error ? why.message : String(why)));
          }} className={ACTION}>
            <FolderOpen size={11} />{t('canvas.tool.showInFolder')}
          </button>
        ) : null}
        {!board.readOnly && board.meshAction && asset.file !== 'rigged.glb' ? (
          <button type="button" disabled={busy} onClick={rigThis} className={ACTION}>
            <PersonStanding size={12} />{t('canvas.tool.autoRig')}
          </button>
        ) : null}
        {!board.readOnly && board.meshAction ? (
          <button type="button" disabled={busy} onClick={glb.upload} className={ACTION}>
            {glb.uploading ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />}{t('canvas.tool.uploadGlb')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
