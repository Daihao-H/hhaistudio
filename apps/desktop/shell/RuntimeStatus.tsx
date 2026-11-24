/**
 * 运行环境的状态牌：现在用的后端、GPU，以及 CUDA 运行时是否找到。
 *
 * CUDA 运行时由独立安装包装到 `%LOCALAPPDATA%\HHAIStudio\cuda\<arch>`，主程序只找它、问它，不再下载；
 * 本版也没有自动更新，所以这里没有更新提示与强更遮罩。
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
  'cuda-missing': '未安装 CUDA 运行时，使用中间档（DML / Vulkan）；装上 HHAIStudio CUDA Runtime 后重启即可',
  'init-failed': 'CUDA 运行时已安装，但初始化失败，已降级',
};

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

  useEffect(() => {
    if (!api) return;
    let live = true;
    void api.state().then((next) => { if (live) setState(next); }).catch(() => {});
    const stop = api.onChange((next) => { if (live) setState(next); });
    return () => { live = false; stop(); };
  }, [api]);

  if (!api || !state) return null;

  const { cuda, manual, gpu } = state;
  const busy = cuda.status === 'checking';

  const run = (action: () => Promise<unknown>) => { void action().catch(() => {}); };

  return (
    <>
      {/* the status pill: the backend in use */}
      <div style={pillRow} data-testid="runtime-status">
        <button type="button" style={{ ...pill, ...(state.backend === 'cuda' ? cudaTone : state.backend === 'dml' ? middleTone : cpuTone) }} onClick={() => setPanel((open) => !open)} title={gpuWords(gpu)}>
          {state.backend === 'cuda' ? 'CUDA' : state.backend === 'dml' ? 'DML (Vulkan)' : 'CPU'}
          {busy ? ' · 查找中' : ''}
        </button>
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
          <div style={line}><span style={key}>CUDA</span><span>{cuda.status === 'ready' ? `已加载：${cuda.package ?? ''}` : REASONS[cuda.reason ?? ''] ?? cuda.detail ?? '未启用'}</span></div>
          {cuda.runtimeDir ? <div style={line}><span style={key}>目录</span><span style={pathWords}>{cuda.runtimeDir}</span></div> : null}
          <div style={line}><span style={key}>版本</span><span>{state.version.version}</span></div>
          <div style={actions}>
            <button type="button" style={action} onClick={() => run(api.probe)}>重新探测</button>
            <button type="button" style={action} onClick={() => run(() => api.openFolder('cuda'))}>打开 CUDA 目录</button>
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
              <span style={quiet}>选择后会载入对应架构的 CUDA 运行时（需先装好 CUDA 安装包）</span>
            </div>
          </div>
        </div>
      ) : null}

      {state.notice ? <div style={toast}>{state.notice}</div> : null}
    </>
  );
}

/* ── the card's own look: a dark pill over Studio's light page, readable in both themes ── */
const pillRow: CSSProperties = { position: 'fixed', left: 12, bottom: 12, display: 'flex', alignItems: 'center', gap: 8, zIndex: 60 };
const pill: CSSProperties = { border: '1px solid rgba(255,255,255,.16)', borderRadius: 999, padding: '5px 11px', fontSize: 12, lineHeight: 1.2, color: '#f4f4f6', background: '#26262b', cursor: 'pointer', boxShadow: '0 2px 10px rgba(0,0,0,.18)' };
const cudaTone: CSSProperties = { background: '#14532d' };
const middleTone: CSSProperties = { background: '#3f3f16' };
const cpuTone: CSSProperties = { background: '#4a2020' };
const quiet: CSSProperties = { fontSize: 12, color: 'rgba(255,255,255,.7)' };
const panelBox: CSSProperties = { position: 'fixed', left: 12, bottom: 52, width: 480, zIndex: 61, background: '#1c1c21', color: '#f4f4f6', border: '1px solid rgba(255,255,255,.14)', borderRadius: 12, padding: 14, fontSize: 12, boxShadow: '0 12px 40px rgba(0,0,0,.35)' };
const panelHead: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 };
const line: CSSProperties = { display: 'flex', gap: 10, padding: '3px 0' };
const key: CSSProperties = { width: 48, flex: 'none', color: 'rgba(255,255,255,.6)' };
const pathWords: CSSProperties = { wordBreak: 'break-all' };
const actions: CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end', marginTop: 12, flexWrap: 'wrap' };
const action: CSSProperties = { border: '1px solid rgba(255,255,255,.22)', background: 'transparent', color: '#f4f4f6', borderRadius: 8, padding: '5px 10px', fontSize: 12, cursor: 'pointer' };
const link: CSSProperties = { border: 'none', background: 'none', color: 'rgba(255,255,255,.7)', cursor: 'pointer', fontSize: 12 };
const veil: CSSProperties = { position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(8,8,10,.62)', display: 'flex', alignItems: 'center', justifyContent: 'center' };
const card: CSSProperties = { width: 520, maxWidth: 'calc(100vw - 48px)', background: '#1c1c21', color: '#f4f4f6', borderRadius: 14, padding: 20, border: '1px solid rgba(255,255,255,.14)', boxShadow: '0 20px 60px rgba(0,0,0,.5)' };
const title: CSSProperties = { margin: '0 0 8px', fontSize: 16 };
const body: CSSProperties = { margin: '0 0 10px', fontSize: 13, lineHeight: 1.6, color: 'rgba(255,255,255,.82)' };
const choiceList: CSSProperties = { display: 'grid', gap: 8, margin: '6px 0 4px' };
const choiceRow: CSSProperties = { display: 'flex', justifyContent: 'space-between', border: '1px solid rgba(255,255,255,.18)', background: '#26262b', color: '#f4f4f6', borderRadius: 9, padding: '9px 12px', fontSize: 13, cursor: 'pointer' };
const toast: CSSProperties = { position: 'fixed', left: '50%', bottom: 20, transform: 'translateX(-50%)', zIndex: 62, background: '#1c1c21', color: '#f4f4f6', border: '1px solid rgba(255,255,255,.14)', borderRadius: 10, padding: '8px 14px', fontSize: 12 };
