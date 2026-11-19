/** The runtime channel's state, as the page receives it (src/runtime/manager.mjs snapshot). */

export interface RuntimeGpu {
  vendor: 'nvidia' | 'amd' | 'intel' | 'unknown';
  name: string;
  driverVersion: string;
  gpuArch: string | null;
  memoryGb: number | null;
}

export interface RuntimeUpdateManifest {
  latestVersion: string;
  versionCode: number;
  releaseNote: string;
  forceUpdate: boolean;
  size: number;
  sha256: string;
  downloadUrl: string;
  publishedAt: string;
}

export interface RuntimeSnapshot {
  phase: 'starting' | 'ready';
  version: { version: string; versionCode: number };
  base: { lanDebug: boolean; url: string };
  gpu: RuntimeGpu | null;
  devices: RuntimeGpu[];
  manual: { required: boolean; chosen: string | null; devices: RuntimeGpu[] };
  cuda: {
    status: 'idle' | 'checking' | 'downloading' | 'ready' | 'unavailable';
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
  update: {
    status: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'failed';
    manifest: RuntimeUpdateManifest | null;
    progress: number;
    error: string | null;
    gate: 'none' | 'optional' | 'forced';
    installer: string | null;
    skipped: number | null;
    checkedAt: number | null;
  };
  notice: string | null;
}

export interface RuntimeBridge {
  state(): Promise<RuntimeSnapshot>;
  probe(): Promise<RuntimeSnapshot>;
  chooseArch(arch: string): Promise<{ ok: boolean; state?: RuntimeSnapshot; error?: string }>;
  checkUpdate(): Promise<RuntimeSnapshot>;
  downloadUpdate(): Promise<{ ok: boolean; installer?: string; error?: string }>;
  installUpdate(): Promise<{ ok: boolean; error: string | null }>;
  skipUpdate(): Promise<{ ok: boolean; error?: string }>;
  exportDiagnostics(): Promise<{ ok: boolean; path: string }>;
  openFolder(which: 'cache' | 'updates'): Promise<{ ok: boolean; path: string; error: string | null }>;
  onChange(listener: (state: RuntimeSnapshot) => void): () => void;
}
