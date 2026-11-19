/**
 * The runtime channel's face (D-09): a small status pill for the backend in use, the CUDA download's progress, and the
 * update offer; its dialogs are the ones the requirements list — the manual architecture choice, the release note, a
 * forced update that covers the app, and the words for a full disk or a failed checksum.
 *
 * It reads `window.openfilmNative.runtime` (src/preload.cjs → src/runtime/ipc.mjs) and nothing else.
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { RuntimeBridge, RuntimeGpu, RuntimeSnapshot } from './runtime-state.ts';

const bridge = (): RuntimeBridge | null => {
  const native = (window as unknown as { openfilmNative?: { runtime?: RuntimeBridge } }).openfilmNative;
  return native?.runtime ?? null;
};

const ARCHES = [
  { arch: '7.5', label: '20 系 / 16 系（Turing）' },
  { arch: '8.6', label: '30 系（Ampere）' },
  { arch: '8.9', label: '40 系（Ada）' },
  { arch: '12.0', label: '50 系（Blackwell）' },
  { arch: '6.1', label: '10 系（Pascal）' },
];

const REASONS: Record<string, string> = {
  'not-nvidia': '未检测到 NVIDIA 显卡，使用中间档（DML / Vulkan）',
  'arch-unknown': '无法读取显卡架构，可手动选择',
  'arch-too-old': '显卡架构低于本次 CUDA 运行时的支持下限',
  'arch-unsupported': '该显卡架构暂无对应的 CUDA 包',
  'no-space': '磁盘空间不足，下载未开始',
  checksum: '安装包连续三次校验失败，已停止下载',
  'init-failed': 'CUDA 运行时已下载，但初始化失败，已降级',
  'manifest-failed': 'CUDA 清单读取失败，已降级',
  'manifest-invalid': 'CUDA 清单格式不正确，已降级',
  timeout: '清单请求超时，已降级',
  network: '清单请求失败，已降级',
};

const UPDATE_ERRORS: Record<string, string> = {
  checksum: '安装包校验失败，文件已删除',
  'no-space': '磁盘空间不足，无法下载更新',
  timeout: '更新清单请求超时',
  network: '更新清单请求失败',
  'manifest-invalid': '更新清单格式不正确',
  'download-failed': '安装包下载失败',
};

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const gpuWords = (gpu: RuntimeGpu | null) => {
  if (!gpu) return '正在读取显卡…';
  const arch = gpu.gpuArch ? ` · 算力 ${gpu.gpuArch}` : '';
  const memory = gpu.memoryGb ? ` · ${gpu.memoryGb} GB` : '';
  return `${gpu.name}${arch}${memory}`;
};

export function RuntimeStatus() {
  const api = useMemo(bridge, []);
  const [state, setState] = useState<RuntimeSnapshot | null>(null);
  const [panel, setPanel] = useState(false);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (!api) return;
    let live = true;
    void api.state().then((next) => { if (live) setState(next); }).catch(() => {});
    const stop = api.onChange((next) => { if (live) setState(next); });
    return () => { live = false; stop(); };
  }, [api]);

  if (!api || !state) return null;

  const { cuda, update, manual, gpu } = state;
  const busy = cuda.status === 'checking' || cuda.status === 'downloading';
  const offer = update.status === 'available' && !gone;
  const showUpdate = Boolean(update.manifest) && (offer || update.status === 'downloading' || update.status === 'ready' || update.status === 'failed');
  const forced = update.gate === 'forced' && update.status !== 'none';

  const run = (action: () => Promise<unknown>) => { void action().catch(() => {}); };

  return (
    <>
      {/* the status pill: the backend in use, the download's progress, and a new version waiting */}
      <div style={pillRow} data-testid="runtime-status">
        <button type="button" style={{ ...pill, ...(state.backend === 'cuda' ? cudaTone : state.backend === 'dml' ? middleTone : cpuTone) }} onClick={() => setPanel((open) => !open)} title={gpuWords(gpu)}>
          {state.backend === 'cuda' ? 'CUDA' : state.backend === 'dml' ? 'DML (Vulkan)' : 'CPU'}
          {busy ? ` · CUDA ${cuda.progress}%` : ''}
        </button>
        {busy ? (
          <div style={miniTrack} title={`${mb(cuda.received)} / ${mb(cuda.total)}`}>
            <div style={{ ...miniFill, width: `${cuda.progress}%` }} />
          </div>
        ) : null}
        {update.status === 'checking' ? <span style={quiet}>检查更新…</span> : null}
        {offer ? (
          <button type="button" style={{ ...pill, ...updateTone }} onClick={() => setGone(false)}>
            有新版本 {update.manifest?.latestVersion}
          </button>
        ) : null}
      </div>

      {panel ? (
        <div style={panelBox} data-testid="runtime-panel">
          <div style={panelHead}>
            <strong>运行环境</strong>
            <button type="button" style={link} onClick={() => setPanel(false)}>收起</button>
          </div>
          <div style={line}><span style={key}>显卡</span><span>{gpuWords(gpu)}</span></div>
          <div style={line}><span style={key}>驱动</span><span>{gpu?.driverVersion || '—'}</span></div>
          <div style={line}><span style={key}>后端</span><span>{state.backendLabel}</span></div>
          <div style={line}><span style={key}>CUDA</span><span>{cuda.status === 'ready' ? `已加载${cuda.cached ? '（缓存）' : ''}：${cuda.package ?? ''}` : REASONS[cuda.reason ?? ''] ?? cuda.detail ?? '未启用'}</span></div>
          {cuda.runtimeDir ? <div style={line}><span style={key}>目录</span><span style={pathWords}>{cuda.runtimeDir}</span></div> : null}
          <div style={line}><span style={key}>版本</span><span>{state.version.version}（{state.version.versionCode}）· {state.base.lanDebug ? '内网' : '线上'}</span></div>
          <div style={actions}>
            <button type="button" style={action} onClick={() => run(api.probe)}>重新探测</button>
            <button type="button" style={action} onClick={() => run(api.checkUpdate)}>检查更新</button>
            <button type="button" style={action} onClick={() => run(() => api.openFolder('cache'))}>打开缓存</button>
            <button type="button" style={action} onClick={() => run(api.exportDiagnostics)}>导出诊断</button>
          </div>
        </div>
      ) : null}

      {manual.required ? (
        <div style={veil} data-testid="runtime-manual">
          <div style={card}>
            <h3 style={title}>选择显卡架构</h3>
            <p style={body}>未能从驱动读取 NVIDIA 显卡的算力，请选择这张显卡所属的系列。选错会导致 CUDA 无法启动，程序会自动降级。</p>
            <div style={choiceList}>
              {ARCHES.map((choice) => (
                <button key={choice.arch} type="button" style={choiceRow} onClick={() => { void api.chooseArch(choice.arch); }}>
                  <span>{choice.label}</span><span style={quiet}>算力 {choice.arch}</span>
                </button>
              ))}
            </div>
            <div style={actions}>
              <span style={quiet}>选择后会自动下载并启用 CUDA</span>
            </div>
          </div>
        </div>
      ) : null}

      {showUpdate ? (
        <div style={forced ? veil : veilSoft} data-testid="runtime-update">
          <div style={card}>
            <h3 style={title}>{forced ? '必须更新后才能继续' : '发现新版本'}</h3>
            <p style={body}>
              {update.manifest ? `${update.manifest.latestVersion}（${mb(update.manifest.size)}）` : ''}
              {update.manifest?.forceUpdate ? ' · 本次为强制更新' : ''}
            </p>
            {update.manifest?.releaseNote ? <pre style={note}>{update.manifest.releaseNote}</pre> : null}
            {update.status === 'downloading' ? (
              <div style={track}><div style={{ ...fill, width: `${update.progress}%` }} /><span style={trackWords}>{update.progress}%</span></div>
            ) : null}
            {update.status === 'failed' ? <p style={{ ...body, color: '#ff9b9b' }}>{UPDATE_ERRORS[update.error ?? ''] ?? update.error ?? '更新失败'}</p> : null}
            <div style={actions}>
              {update.status === 'available' || update.status === 'failed' ? (
                <button type="button" style={primary} onClick={() => run(api.downloadUpdate)}>下载更新</button>
              ) : null}
              {update.status === 'ready' ? (
                <button type="button" style={primary} onClick={() => run(api.installUpdate)}>退出并安装</button>
              ) : null}
              {!forced ? <button type="button" style={action} onClick={() => { setGone(true); void api.skipUpdate(); }}>稍后</button> : null}
              {!forced ? <button type="button" style={action} onClick={() => setGone(true)}>关闭</button> : null}
            </div>
            {forced ? <p style={quiet}>强制更新：安装完成前，主功能不可用。</p> : null}
          </div>
        </div>
      ) : null}

      {state.notice && !showUpdate ? <div style={toast}>{state.notice}</div> : null}
    </>
  );
}

/* ── the card's own look: a dark pill over Studio's light page, readable in both themes ── */
const pillRow: CSSProperties = { position: 'fixed', left: 12, bottom: 12, display: 'flex', alignItems: 'center', gap: 8, zIndex: 60 };
const pill: CSSProperties = { border: '1px solid rgba(255,255,255,.16)', borderRadius: 999, padding: '5px 11px', fontSize: 12, lineHeight: 1.2, color: '#f4f4f6', background: '#26262b', cursor: 'pointer', boxShadow: '0 2px 10px rgba(0,0,0,.18)' };
const cudaTone: CSSProperties = { background: '#14532d' };
const middleTone: CSSProperties = { background: '#3f3f16' };
const cpuTone: CSSProperties = { background: '#4a2020' };
const updateTone: CSSProperties = { background: '#1d4ed8' };
const quiet: CSSProperties = { fontSize: 12, color: 'rgba(255,255,255,.7)' };
const miniTrack: CSSProperties = { width: 120, height: 6, borderRadius: 999, background: 'rgba(255,255,255,.18)', overflow: 'hidden' };
const miniFill: CSSProperties = { height: '100%', background: '#4ade80' };
const panelBox: CSSProperties = { position: 'fixed', left: 12, bottom: 52, width: 480, zIndex: 61, background: '#1c1c21', color: '#f4f4f6', border: '1px solid rgba(255,255,255,.14)', borderRadius: 12, padding: 14, fontSize: 12, boxShadow: '0 12px 40px rgba(0,0,0,.35)' };
const panelHead: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 };
const line: CSSProperties = { display: 'flex', gap: 10, padding: '3px 0' };
const key: CSSProperties = { width: 48, flex: 'none', color: 'rgba(255,255,255,.6)' };
const pathWords: CSSProperties = { wordBreak: 'break-all' };
const actions: CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end', marginTop: 12, flexWrap: 'wrap' };
const action: CSSProperties = { border: '1px solid rgba(255,255,255,.22)', background: 'transparent', color: '#f4f4f6', borderRadius: 8, padding: '5px 10px', fontSize: 12, cursor: 'pointer' };
const primary: CSSProperties = { border: 'none', background: '#2563eb', color: '#fff', borderRadius: 8, padding: '6px 14px', fontSize: 12, cursor: 'pointer' };
const link: CSSProperties = { border: 'none', background: 'none', color: 'rgba(255,255,255,.7)', cursor: 'pointer', fontSize: 12 };
const veil: CSSProperties = { position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(8,8,10,.62)', display: 'flex', alignItems: 'center', justifyContent: 'center' };
const veilSoft: CSSProperties = { ...veil, background: 'rgba(8,8,10,.38)' };
const card: CSSProperties = { width: 520, maxWidth: 'calc(100vw - 48px)', background: '#1c1c21', color: '#f4f4f6', borderRadius: 14, padding: 20, border: '1px solid rgba(255,255,255,.14)', boxShadow: '0 20px 60px rgba(0,0,0,.5)' };
const title: CSSProperties = { margin: '0 0 8px', fontSize: 16 };
const body: CSSProperties = { margin: '0 0 10px', fontSize: 13, lineHeight: 1.6, color: 'rgba(255,255,255,.82)' };
const note: CSSProperties = { margin: '0 0 10px', padding: 10, maxHeight: 160, overflow: 'auto', background: '#111114', borderRadius: 8, fontSize: 12, whiteSpace: 'pre-wrap', color: 'rgba(255,255,255,.78)' };
const choiceList: CSSProperties = { display: 'grid', gap: 8, margin: '6px 0 4px' };
const choiceRow: CSSProperties = { display: 'flex', justifyContent: 'space-between', border: '1px solid rgba(255,255,255,.18)', background: '#26262b', color: '#f4f4f6', borderRadius: 9, padding: '9px 12px', fontSize: 13, cursor: 'pointer' };
const track: CSSProperties = { position: 'relative', height: 10, borderRadius: 999, background: 'rgba(255,255,255,.16)', overflow: 'hidden', margin: '10px 0' };
const fill: CSSProperties = { height: '100%', background: '#2563eb', transition: 'width .2s linear' };
const trackWords: CSSProperties = { position: 'absolute', inset: 0, textAlign: 'center', fontSize: 9, lineHeight: '10px', color: '#fff' };
const toast: CSSProperties = { position: 'fixed', left: '50%', bottom: 20, transform: 'translateX(-50%)', zIndex: 62, background: '#1c1c21', color: '#f4f4f6', border: '1px solid rgba(255,255,255,.14)', borderRadius: 10, padding: '8px 14px', fontSize: 12 };
