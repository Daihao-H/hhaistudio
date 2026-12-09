/** 原图入口：拖入、粘贴、点击选择三种都要（PNG/JPG/WebP，10MB，长边 ≥512）。 */
import React from 'react';
import { ImagePlus, X } from 'lucide-react';
import { useT } from '@/i18n';
import { checkImageFile } from '@/lib/model3d';

export function ImageDropZone({ image, disabled = false, onPick, onClear, onError }: {
  image: { url: string; name: string } | null;
  disabled?: boolean;
  onPick: (image: { file: File; url: string; name: string }) => void;
  onClear: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);

  const take = React.useCallback(async (file: File | null | undefined) => {
    if (!file || disabled) return;
    const verdict = await checkImageFile(file);
    if (verdict !== 'ok') { onError(t(`model3d.drop.${verdict}`)); return; }
    onError('');
    onPick({ file, url: URL.createObjectURL(file), name: file.name });
  }, [disabled, onError, onPick, t]);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={t('model3d.drop.choose')}
      data-model3d-drop=""
      onClick={() => { if (!disabled) input.current?.click(); }}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); input.current?.click(); } }}
      onPaste={(event) => {
        const item = [...event.clipboardData.items].find((one) => one.type.startsWith('image/'));
        if (item) { event.preventDefault(); void take(item.getAsFile()); }
      }}
      onDragOver={(event) => { event.preventDefault(); if (!disabled) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void take(event.dataTransfer.files[0]);
      }}
      className={`relative flex min-h-[168px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-3 text-center outline-none transition ${
        over ? 'border-[var(--accent)] bg-[var(--accent)]/10' : 'border-[var(--border)] bg-[var(--bg-field)] hover:border-[var(--accent)]/60'
      } ${disabled ? 'pointer-events-none opacity-50' : ''}`}
    >
      {image ? (
        <>
          <img src={image.url} alt={image.name} className="max-h-[150px] max-w-full rounded-lg object-contain" />
          <span className="max-w-full truncate text-[10.5px] text-[var(--text-faint)]">{image.name}</span>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); onClear(); }}
            className="absolute right-1.5 top-1.5 flex h-[20px] items-center gap-1 rounded-md bg-black/50 px-1.5 text-[10.5px] text-white transition hover:bg-black/70"
          >
            <X size={11} />
            {t('model3d.drop.clear')}
          </button>
        </>
      ) : (
        <>
          <ImagePlus size={20} className="text-[var(--text-muted)]" />
          <span className="text-[11.5px] text-[var(--text)]">{t('model3d.drop.hint')}</span>
          <span className="text-[10.5px] text-[var(--text-faint)]">{t('model3d.drop.png')}</span>
        </>
      )}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        data-model3d-image-input=""
        onChange={(event) => { void take(event.target.files?.[0]); event.target.value = ''; }}
      />
    </div>
  );
}
