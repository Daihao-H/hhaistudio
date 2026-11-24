/** The runtime channel's state, as the page receives it (src/runtime/manager.mjs snapshot). */

export interface RuntimeGpu {
  vendor: 'nvidia' | 'amd' | 'intel' | 'unknown';
  name: string;
  driverVersion: string;
  gpuArch: string | null;
  memoryGb: number | null;
}

export interface RuntimeSnapshot {
  phase: 'starting' | 'ready';
  version: { version: string };
  gpu: RuntimeGpu | null;
  devices: RuntimeGpu[];
  manual: { required: boolean; chosen: string | null; devices: RuntimeGpu[] };
  cuda: {
    status: 'idle' | 'checking' | 'ready' | 'unavailable';
    progress: number;
    received: number;
    total: number;
    package: string | null;
    reason: string | null;
    detail: string;
    runtimeDir: string | null;
    cached: boolean;
  };
  backend: 'cuda' | 'dml' | 'cpu';
  backendLabel: string;
  notice: string | null;
}

export interface RuntimeBridge {
  state(): Promise<RuntimeSnapshot>;
  probe(): Promise<RuntimeSnapshot>;
  chooseArch(arch: string): Promise<{ ok: boolean; state?: RuntimeSnapshot; error?: string }>;
  setCudaDir(dir: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  exportDiagnostics(): Promise<{ ok: boolean; path: string }>;
  openFolder(which: 'cache' | 'cuda'): Promise<{ ok: boolean; path: string; error: string | null }>;
  onChange(listener: (state: RuntimeSnapshot) => void): () => void;
}
