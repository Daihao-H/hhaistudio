import React from 'react';
import { api } from '@/api';
import { useLanguage } from '@/i18n';
import { SettingsButton } from './ui';

const messages = {
  'zh-CN': ['扫描模型总目录', '按用途添加权重目录，保留现有默认模型。独立服务需确认后启用。','扫描中…','未完整扫描，未添加目录。请选择更小的子目录。','没有发现支持的模型','使用此目录','已配置','取消','识别的权重文件','未识别','音乐','音效','配音','克隆'],
  en: ['Scan model library','Add folders by category and keep current defaults. Confirm service paths separately.','Scanning…','Incomplete scan. Nothing added. Choose a smaller folder.','No supported models found','Use folder','Configured','Cancel','Weight files','Unknown','Music','SFX','Speech','Clone'],
  ja: ['モデルを一括検索','種類別に追加し、既定のモデルを維持します。サービスは個別に確認します。','検索中…','検索未完了。追加せず終了。小さいフォルダーを選択してください。','対応モデルなし','使用','設定済み','キャンセル','重みファイル','不明','音楽','効果音','音声','複製'],
  ko: ['모델 폴더 검색','기본 모델을 유지하고 종류별로 추가합니다. 서비스 경로는 별도로 확인하세요.','검색 중…','검색 미완료. 추가하지 않았습니다. 하위 폴더를 선택하세요.','지원 모델 없음','폴더 사용','설정됨','취소','가중치 파일','미확인','음악','효과음','음성','복제'],
  es: ['Explorar biblioteca','Añade carpetas por tipo sin cambiar los modelos predeterminados. Confirma los servicios por separado.','Buscando…','Búsqueda incompleta. No se añadió nada. Elige una subcarpeta.','Sin modelos compatibles','Usar carpeta','Configurado','Cancelar','Archivos de pesos','Sin identificar','Música','Efectos','Voz','Clonación'],
};
const services = { ace: 'ACE Music', indextts2: 'IndexTTS 2', breeze: 'Breeze', comfy: 'ComfyUI' };
type Service = keyof typeof services;
const inventory = {
  'zh-CN':['配置声明的架构（仅供参考）','疑似重复（文件大小和抽样一致，未删除）','复用抽样','无法抽样'],
  en:['Declared architecture (information only)','Possible copies (size and samples match, no deletion)','Reused samples','Unreadable'],
  ja:['設定上の構造（参考）','重複候補（サイズとサンプルが一致、削除なし）','再利用','読取不可'],
  ko:['구성의 아키텍처 (참고용)','중복 후보 (크기와 샘플 일치, 삭제 안 함)','재사용','읽기 실패'],
  es:['Arquitectura declarada (informativa)','Posibles copias (tamaño y muestras iguales, sin borrar)','Reutilizadas','No legibles'],
};
type Report = { architectures:{name:string;dir:string}[]; duplicates:string[][]; reused:number; unreadable:number; partial: boolean; counts: Record<string,number>; services: {kind: Service; path: string}[] };

export function LibraryImport({ onRefresh }: {onRefresh: () => Promise<void>}) {
  const lang = useLanguage();
  const w = messages[lang] ?? messages.en;
  const labelsExtra = inventory[lang] ?? inventory.en;
  const [report, setReport] = React.useState<Report>();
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
  const discover = () => run(async () => {
    const path = await api.pickFolder(w[0]);
    if (!path) return;
    const controller = new AbortController();
    setScan(controller);
    setReport(undefined);
    const res = await fetch('/api/local-models/folders/discover', {method:'POST', signal:controller.signal,
      headers:{'content-type':'application/json'}, body:JSON.stringify({path})});
    const result = await res.json();
    if (!res.ok) throw Error(result.error ?? String(res.status));
    setReport(result);
    if (!result.partial) await onRefresh();
  });
  const choose = (kind: Service, path: string) => run(async () => {
    if (kind === 'ace') await api.aceMusicSetFolder(path);
    else if (kind === 'indextts2') await api.indexttsSetFolder(path);
    else if (kind === 'comfy') await api.mossFolder(path);
    else if (kind === 'breeze') {
      const res = await fetch('/api/breeze/folder', {method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({path})});
      if (!res.ok) throw Error((await res.json()).error ?? String(res.status));
    }
    setUsed(prev => ({...prev,[kind]:path}));
    await onRefresh();
  });
  const labels: Record<string,string> = {unknown:w[9],music:w[10],sfx:w[11],tts:w[12],clon:w[13]};
  return <section className="mt-4 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg-field)] p-3 text-[13px] text-[var(--text-muted)]">
    <div className="flex items-center gap-3"><SettingsButton disabled={busy} onClick={discover}>{scan ? w[2] : w[0]}</SettingsButton>
      {scan ? <SettingsButton onClick={() => scan.abort()}>{w[7]}</SettingsButton> : <span>{w[1]}</span>}</div>
    <div aria-live="polite">
      {error || (report?.partial ? w[3] : report && (Object.keys(report.counts).length
        ? w[8] + ' · ' + Object.entries(report.counts).map(([k,n]) => (labels[k] ?? k)+' '+n).join(' · ')
        : report.services.length ? '' : w[4]))}
    </div>
    {report && !report.partial && <>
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
    {!report?.partial && report?.services.map(({kind,path}) => <div key={path} className="flex items-center gap-2">
      <strong>{services[kind]}</strong><span className="min-w-0 flex-1 truncate" title={path}>{path}</span>
      <SettingsButton disabled={busy || used[kind] === path} onClick={() => choose(kind,path)}>{used[kind] === path ? w[6] : w[5]}</SettingsButton>
    </div>)}
  </section>;
}
