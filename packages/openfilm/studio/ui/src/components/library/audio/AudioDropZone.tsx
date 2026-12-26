/**
 * The one place a file of audio comes in: dragged from the computer, chosen from it, or dragged out of the library
 * (a file of the project, which is already there). Every kind of audio work uses it, so the rules are the same
 * everywhere: what is taken (wav, mp3, m4a, flac, ogg), how big and how long — and those follow what the file is for,
 * because a voice to copy is held to other numbers than a piece of music to follow (lib/audio-files AUDIO_LIMITS).
 *
 * The files are read by the browser (lib/audio-files), so what is shown — length, sample rate, channels, the wave — is
 * the file's own. A file the browser cannot decode is still taken, and says so.
 */
import React from 'react';
import { FileAudio, Music2, Upload, X } from 'lucide-react';
import { useT } from '@/i18n';
import {
  checkAudio, limitsOf, readAudioFile, secondsText, type AudioCheck, type AudioFileFacts, type AudioProblem, type AudioPurpose,
} from '@/lib/audio-files';
import { sizeText } from '@/lib/local-models';
import { isComputerFileDrag, readResourceDragData } from '@/lib/resource-drag';

/** What the person does with the files: a reference to follow, a voice to copy, or audio to work on. */
export const PURPOSES: readonly AudioPurpose[] = ['reference', 'clone', 'source'];

/** The icon of a purpose, so it reads the same wherever it is said. */
const PURPOSE_ICON: Record<AudioPurpose, React.ReactNode> = {
  reference: <Music2 size={12} strokeWidth={1.75} />,
  clone: <FileAudio size={12} strokeWidth={1.75} />,
  source: <Upload size={12} strokeWidth={1.75} />,
};

/** A file that was refused: its name, and why (with the numbers it was held to). */
interface Refused { name: string; check: AudioCheck }

/** The wave of a file, drawn small: one bar per stretch of it. */
function Wave({ peaks }: { peaks: number[] }) {
  if (!peaks.length) return <span className="text-[11px] text-[var(--text-faint)]">—</span>;
  return (
    <span className="flex h-6 w-24 shrink-0 items-center gap-px" aria-hidden>
      {peaks.map((peak, i) => (
        <span key={i} className="w-px flex-1 rounded-full bg-[var(--accent)]" style={{ height: `${Math.max(8, Math.round(peak * 100))}%`, opacity: peak > 0.02 ? 0.9 : 0.25 }} />
      ))}
    </span>
  );
}

/**
 * Why a file was refused, in the person's language and with its own numbers: 1.2 s of a voice sample is too short for
 * 5 s, and saying only "the file is not right" would leave them guessing which end of it to fix.
 */
function reasonText(t: (path: string) => string, refused: Refused, purpose: AudioPurpose): string {
  const { problem, limit, actual } = refused.check;
  const kind: AudioProblem = problem ?? 'format';
  const limits = limitsOf(purpose);
  const said = t(`audioWork.problem.${kind}`);
  if (kind === 'size' || kind === 'cloneSize') {
    return said.replace('{size}', sizeText(actual ?? 0)).replace('{limit}', sizeText(limit ?? 0));
  }
  if (kind === 'duration' || kind === 'cloneShort' || kind === 'cloneLong') {
    return said
      .replace('{actual}', (actual ?? 0).toFixed(1))
      .replace('{min}', String(limits.minSeconds))
      .replace('{max}', String(limits.maxSeconds));
  }
  return said;
}

export function AudioDropZone({ purpose, purposes = PURPOSES, onPurpose, value, onChange, disabled = false }: {
  /** what the files are for: the mode sets it, the person may change it */
  purpose: AudioPurpose;
  /** the purposes to offer (the ones this mode takes) */
  purposes?: readonly AudioPurpose[];
  onPurpose?: (purpose: AudioPurpose) => void;
  /** the files taken */
  value: AudioFileFacts[];
  onChange: (files: AudioFileFacts[]) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  const [refused, setRefused] = React.useState<Refused[]>([]);
  const picker = React.useRef<HTMLInputElement>(null);
  const limits = limitsOf(purpose);
  const accept = limits.formats.map((format) => `.${format}`).join(',');

  const take = (files: AudioFileFacts[]) => {
    if (!files.length) return;
    const good: AudioFileFacts[] = [];
    const bad: Refused[] = [];
    for (const file of files) {
      const check = checkAudio(file, purpose);
      if (check.ok) good.push(file);
      else bad.push({ name: file.name, check });
    }
    setRefused(bad);
    if (good.length) onChange([...value, ...good]);
  };

  /* what is already in may not fit the purpose it was just given (a 2-minute track is fine as a reference, too long as
     a voice to copy): it is said, and not sent */
  React.useEffect(() => {
    const bad = value.map((file) => ({ name: file.name, check: checkAudio(file, purpose) })).filter((one) => !one.check.ok);
    if (!bad.length) return;
    setRefused(bad);
    onChange(value.filter((file) => checkAudio(file, purpose).ok));
  }, [purpose]); // eslint-disable-line react-hooks/exhaustive-deps

  const fromComputer = async (list: FileList | null) => {
    if (!list?.length) return;
    const read = await Promise.all([...list].map((file) => readAudioFile(file)));
    take(read);
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (disabled) return;
    const data = e.dataTransfer;
    /* a file of the computer: read here */
    if (isComputerFileDrag(data)) {
      await fromComputer(data.files);
      return;
    }
    /* a file of the project, dragged out of the library: it is already there */
    const item = readResourceDragData(data);
    if (!item || item.kind !== 'audio') return;
    take([{
      name: item.name,
      size: item.size ?? 0,
      format: 'wav',
      duration: item.durationMs ? item.durationMs / 1000 : null,
      sampleRate: null,
      channels: null,
      peaks: [],
      readable: false,
      path: item.path,
    }]);
  };

  const remove = (name: string) => onChange(value.filter((file) => file.name !== name));

  return (
    <div className="min-w-0">
      {/* what the files are for: the mode says it, the person may say it otherwise */}
      {onPurpose && purposes.length > 1 ? (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] font-medium text-[var(--text-faint)]">{t('audioWork.purpose.label')}</span>
          {purposes.map((one) => (
            <button key={one} type="button" aria-pressed={purpose === one} onClick={() => onPurpose(one)}
              className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-[12px] transition ${purpose === one ? 'bg-[var(--bg-pressed)] font-medium text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
              {PURPOSE_ICON[one]}{t(`audioWork.purpose.${one}`)}
            </button>
          ))}
        </div>
      ) : null}

      <div
        onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => void onDrop(e)}
        className={`rounded-[16px] border border-dashed px-3 py-3 transition ${over ? 'border-[var(--accent)] bg-[var(--bg-field)]' : 'border-[var(--border)] bg-[var(--bg-field)]'} ${disabled ? 'opacity-50' : ''}`}
      >
        <div className="flex items-center gap-2">
          <FileAudio size={15} className="shrink-0 text-[var(--text-muted)]" />
          <span className="min-w-0 flex-1 text-[12px] leading-snug text-[var(--text-muted)]">{t('audioWork.drop.hint')}</span>
          <button type="button" disabled={disabled} onClick={() => picker.current?.click()}
            className="h-7 shrink-0 rounded-[6px] bg-[var(--bg-pressed)] px-2.5 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50">
            {t('audioWork.drop.choose')}
          </button>
          <input ref={picker} type="file" accept={accept} multiple hidden
            onChange={(e) => { void fromComputer(e.target.files); e.target.value = ''; }} />
        </div>
        {/* what this purpose holds a file to, before one is picked */}
        <div className="mt-1 tabular-nums text-[11px] text-[var(--text-faint)]">
          {limits.minSeconds}–{limits.maxSeconds} s · {sizeText(limits.maxBytes)}
        </div>

        {/* the files taken: their own wave, their own length */}
        {value.length ? (
          <div className="mt-2.5 flex flex-col gap-1">
            {value.map((file) => (
              <div key={`${file.name}-${file.path ?? ''}`} className="flex items-center gap-2 rounded-[8px] bg-[var(--bg-panel)] px-2 py-1.5">
                <Wave peaks={file.peaks} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] text-[var(--text)]">{file.name}</span>
                  <span className="block truncate text-[11px] text-[var(--text-faint)]">
                    {secondsText(file.duration)}
                    {file.sampleRate ? ` · ${Math.round(file.sampleRate / 1000)} kHz` : ''}
                    {file.channels ? ` · ${file.channels === 1 ? t('audioWork.drop.mono') : t('audioWork.drop.stereo')}` : ''}
                    {file.readable ? '' : ` · ${t('audioWork.drop.unreadable')}`}
                  </span>
                </span>
                <button type="button" onClick={() => remove(file.name)} aria-label={t('audioWork.drop.remove')}
                  className="shrink-0 rounded-[6px] p-1 text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {/* what was refused, and why: the file's own kind of problem, said in the person's language */}
        {refused.length ? (
          <div className="mt-2 flex flex-col gap-1">
            {refused.map((one) => (
              <div key={one.name} className="text-[12px] leading-relaxed text-[var(--err)]">
                {one.name}: {reasonText(t, one, purpose)}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
