import React from 'react';
import { api } from '@/api';
import { useLanguage } from '@/i18n';
import { SettingsButton } from './ui';

const messages = {
  'zh-CN': ['扫描模型总目录', '自动在各磁盘找 HMXK / MX，也可点右侧「手动添加 HMXK 文件夹」选一次；扫到的服务和权重会自动接上，平时只读已建好的索引，不反复重扫。','扫描中…','部分深层子目录未展开（只列了前一部分），已识别出的服务和模型已经自动接上；后续放入新文件后可点「重新扫描」。','没有发现支持的模型','使用此目录','已配置','取消','识别的权重文件','未识别','音乐','音效','配音','克隆','图片','视频','3D','抠图','按用途分开的清单（点开看文件名）','已自动接上（不用再点）'],
  en: ['Scan model library','Finds HMXK / MX on disks automatically, or pick it once with "Add HMXK folder manually". Services and weights are wired automatically; indexed results are cached instead of re-scanned.','Scanning…','Some deep subfolders were not fully expanded, but recognized services and models have been wired. Use Rescan after adding new files.','No supported models found','Use folder','Configured','Cancel','Weight files','Unknown','Music','SFX','Speech','Clone','Pictures','Video','3D','Cutout','What was found, by use (open for file names)','Wired automatically'],
  ja: ['モデルを一括検索','パス不要：各ドライブで MX を探し、種類別に追加してサービスまで一度に接続します。','検索中…','検索未完了。追加せず終了。小さいフォルダーを選択してください。','対応モデルなし','使用','設定済み','キャンセル','重みファイル','不明','音楽','効果音','音声','複製','画像','動画','3D','切り抜き','用途別の一覧（開くとファイル名）','自動で接続済み'],
  ko: ['모델 폴더 검색','경로 입력 없이 모든 드라이브에서 MX를 찾아 종류별로 추가하고 서비스까지 한 번에 연결합니다.','검색 중…','검색 미완료. 추가하지 않았습니다. 하위 폴더를 선택하세요.','지원 모델 없음','폴더 사용','설정됨','취소','가중치 파일','미확인','음악','효과음','음성','복제','이미지','영상','3D','오려내기','용도별 목록 (열면 파일 이름)','자동 연결됨'],
  es: ['Explorar biblioteca','Sin ruta: busca MX en cada disco, añade carpetas por tipo y conecta los servicios de una vez.','Buscando…','Búsqueda incompleta. No se añadió nada. Elige una subcarpeta.','Sin modelos compatibles','Usar carpeta','Configurado','Cancelar','Archivos de pesos','Sin identificar','Música','Efectos','Voz','Clonación','Imágenes','Vídeo','3D','Recorte','Lo encontrado, por uso (abre para ver los nombres)','Conectado automáticamente'],
};
const services = { ace: 'ACE Music', indextts2: 'IndexTTS 2', breeze: 'Breeze', comfy: 'ComfyUI', tela: 'Tela' };
type Service = keyof typeof services;
const refreshLabels = {
  'zh-CN':['重新扫描','读取目录','复用目录'],
  en:['Rescan','Folders read','Folders reused'],
  ja:['再スキャン','読み込んだフォルダー','再利用したフォルダー'],
  ko:['다시 스캔','읽은 폴더','재사용한 폴더'],
  es:['Volver a explorar','Carpetas leídas','Carpetas reutilizadas'],
};
const inventory = {
  'zh-CN':['配置声明的架构（仅供参考）','疑似重复（文件大小和抽样一致，未删除）','复用抽样','无法抽样'],
  en:['Declared architecture (information only)','Possible copies (size and samples match, no deletion)','Reused samples','Unreadable'],
  ja:['設定上の構造（参考）','重複候補（サイズとサンプルが一致、削除なし）','再利用','読取不可'],
  ko:['구성의 아키텍처 (참고용)','중복 후보 (크기와 샘플 일치, 삭제 안 함)','재사용','읽기 실패'],
  es:['Arquitectura declarada (informativa)','Posibles copias (tamaño y muestras iguales, sin borrar)','Reutilizadas','No legibles'],
};
type Found = { name: string; rel: string; family: string };
type Report = { architectures:{name:string;dir:string}[]; duplicates:string[][]; reused:number; unreadable:number; partial: boolean; counts: Record<string,number>; found?: Record<string, Found[]>; services: {kind: Service; path: string}[]; wired?: { key: string; label: string; path: string }[]; libraryFile?: string | null };

export function LibraryImport({ onRefresh }: {onRefresh: () => Promise<void>}) {
  const lang = useLanguage();
  const w = messages[lang] ?? messages.en;
  const labelsExtra = inventory[lang] ?? inventory.en;
  const [report, setReport] = React.useState<Report & {readFolders?:number; reusedFolders?:number}>();
  const [library, setLibrary] = React.useState('');
  const refresh = refreshLabels[lang] ?? refreshLabels.en;
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [used, setUsed] = React.useState<Partial<Record<Service,string>>>({});
  const [scan, setScan] = React.useState<AbortController>();
  React.useEffect(() => () => scan?.abort(), [scan]);
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await task(); }
    catch (e) { if (!(e instanceof Error && e.name === 'AbortError')) setError(String(e)); }
    finally { setBusy(false); setScan(undefined); }
  };
  const discover = (current?:string) => run(async () => {
    const controller = new AbortController();
    setScan(controller);
    setReport(undefined);
    /* 先不带路径（= 让服务端在所有磁盘里找 MX）；一台机器都没挂上时，退回手动选一次，
       选过之后 prefs 里就有库根了，下次还是点一下就走自动那条 */
    const post = (path: string) => fetch('/api/local-models/folders/discover', {method:'POST', signal:controller.signal,
      headers:{'content-type':'application/json'}, body:JSON.stringify({path})});
    let res = await post(current || 'auto');
    let result = await res.json();
    if (!res.ok && result.code === 'auto-miss' && !current) {
      const picked = await api.pickFolder(w[0]);
      if (!picked) return;
      res = await post(picked);
      result = await res.json();
    }
    if (!res.ok) throw Error(result.error ?? String(res.status));
    setLibrary(String(result.root ?? current ?? ''));
    setReport(result);
    await onRefresh();
  });
  const pickManual = () => run(async () => {
    const picked = await api.pickFolder('选择 HMXK / MX 模型库文件夹');
    if (!picked) return;
    await discover(picked);
  });
  const choose = (kind: Service, path: string) => run(async () => {
    if (kind === 'ace') await api.aceMusicSetFolder(path);
    else if (kind === 'indextts2') await api.indexttsSetFolder(path);
    else if (kind === 'comfy') await api.mossFolder(path);
    else if (kind === 'tela') await api.telaFolder(path);
    else if (kind === 'breeze') {
      const res = await fetch('/api/breeze/folder', {method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({path})});
      if (!res.ok) throw Error((await res.json()).error ?? String(res.status));
    }
    setUsed(prev => ({...prev,[kind]:path}));
    await onRefresh();
  });
  /* 每一类都有自己的名字：配音 / 克隆 / 音乐 / 音效（引擎跑的）+ 图片 / 视频 / 3D / 抠图（ComfyUI 那一套）+ 未识别。
     顺序固定，扫描结果照这个顺序排，不跟着目录的读取顺序跳。 */
  const labels: Record<string,string> = {music:w[10],sfx:w[11],tts:w[12],clon:w[13],image:w[14],video:w[15],'3d':w[16],cutout:w[17],unknown:w[9]};
  const order = ['tts','clon','music','sfx','image','video','3d','cutout','unknown'];
  const counts = report ? Object.entries(report.counts)
    .sort(([a],[b]) => (order.indexOf(a)+1 || 99)-(order.indexOf(b)+1 || 99)) : [];
  const foundKinds = order.filter((kind) => (report?.found?.[kind]?.length ?? 0) > 0);
  const foundTotal = foundKinds.reduce((n,kind) => n + (report?.found?.[kind]?.length ?? 0), 0);
  return <section className="mt-4 space-y-2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] p-3 text-[13px] text-[var(--text-muted)]">
    <div className="flex flex-wrap items-center gap-3"><SettingsButton disabled={busy} onClick={()=>discover()}>{scan ? w[2] : w[0]}</SettingsButton>
      <SettingsButton disabled={busy} onClick={pickManual}>{lang === 'zh-CN' ? '手动添加 HMXK 文件夹' : 'Add HMXK folder manually'}</SettingsButton>
      {scan ? <SettingsButton onClick={() => scan.abort()}>{w[7]}</SettingsButton> : <span>{w[1]}</span>}</div>
    {library && <div className="flex min-w-0 items-center gap-3">
      <span dir="auto" title={library} className="min-w-0 flex-1 truncate">{library}</span>
      {!scan && <SettingsButton disabled={busy} onClick={()=>discover(library)}>{refresh[0]}</SettingsButton>}
    </div>}
    <div aria-live="polite">
      {error || (report?.partial ? w[3] : null)}
      {/* 扫到什么先说清：不完整的扫描也照样列，否则「只看到 Breeze」会让人以为别的都没认出来 */}
      {report && (counts.length
        ? <div>{w[8]} · {counts.map(([k,n]) => (labels[k] ?? k)+' '+n).join(' · ')}</div>
        : report.services.length || report.partial ? null : w[4])}
      {/* 这一次自动接上了什么：服务、权重根、缓存、总库根、提示词助手 —— 不用逐个再点「使用此目录」 */}
      {(report?.wired?.length ?? 0) > 0 && <div data-scan-wired>{w[19]} · {report?.wired?.map((one) => one.label).join(' · ')}</div>}
    </div>
    {report && (report.found || report.readFolders !== undefined) && <>
      {report.readFolders !== undefined && <div>{refresh[1]} {report.readFolders} · {refresh[2]} {report.reusedFolders ?? 0}</div>}
      {foundTotal > 0 && <details>
        <summary className="cursor-pointer">{w[18]} · {foundTotal}</summary>
        <div className="max-h-48 overflow-auto">
          {foundKinds.map((kind) => <div key={kind} className="py-1">
            <div className="text-[var(--text)]">{labels[kind] ?? kind} · {report.found?.[kind]?.length ?? 0}</div>
            {report.found?.[kind]?.map((one) => <div key={kind + one.rel} dir="auto" title={one.rel} className="break-all pl-3">
              {one.name} <span className="text-[var(--text-faint)]">({one.family})</span>
            </div>)}
          </div>)}
        </div>
      </details>}
      {report.architectures?.length > 0 && <details>
        <summary className="cursor-pointer">{labelsExtra[0]} · {report.architectures.length}</summary>
        <div className="max-h-40 overflow-auto break-all">{report.architectures.map(a=><div key={a.dir}>{a.name} · {a.dir}</div>)}</div>
      </details>}
      {report.duplicates?.length > 0 && <details>
        <summary className="cursor-pointer">{labelsExtra[1]} · {report.duplicates.length}</summary>
        <div className="max-h-40 overflow-auto break-all">{report.duplicates.map(paths=><div className="py-1" key={paths[0]}>{paths.join(' · ')}</div>)}</div>
      </details>}
      {(report.reused > 0 || report.unreadable > 0) && <div>{labelsExtra[2]} {report.reused} · {labelsExtra[3]} {report.unreadable}</div>}
    </>}
    {report?.services.map(({kind,path}) => {
      const already = used[kind] === path || (report.wired ?? []).some((w) => w.path === path);
      return <div key={path} className="flex items-center gap-2">
        <strong>{services[kind] ?? kind}</strong><span className="min-w-0 flex-1 truncate" title={path}>{path}</span>
        <SettingsButton disabled={busy || already} onClick={() => choose(kind,path)}>{already ? w[6] : w[5]}</SettingsButton>
      </div>;
    })}
  </section>;
}
