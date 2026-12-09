/**
 * 只读 3D 预览：`<model-viewer>` 读 GLB（同源地址，cookie 自动带上）。
 * 加载失败给海报与「重新加载」，不白屏；GLB 里有时列出动作片段，没有时显示静置姿势。
 */
import '@google/model-viewer';
import React from 'react';
import { Box, Loader2, RotateCw } from 'lucide-react';
import { useT } from '@/i18n';

export function ModelViewerCard({ src, poster, autoRotate = false, empty }: {
  src: string | null;
  poster?: string;
  autoRotate?: boolean;
  empty?: string;
}) {
  const t = useT();
  const host = React.useRef<HTMLDivElement>(null);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const [animations, setAnimations] = React.useState<string[]>([]);
  const [animation, setAnimation] = React.useState('');

  React.useEffect(() => {
    setLoading(Boolean(src));
    setFailed(false);
    setAnimations([]);
    setAnimation('');
  }, [src, attempt]);

  React.useEffect(() => {
    const viewer = host.current?.querySelector('model-viewer');
    if (!viewer) return undefined;
    const loaded = () => {
      setLoading(false);
      const names = /** @type {any} */ (viewer).availableAnimations;
      setAnimations(Array.isArray(names) ? names.map(String) : []);
    };
    const broke = () => { setLoading(false); setFailed(true); };
    viewer.addEventListener('load', loaded);
    viewer.addEventListener('error', broke);
    return () => { viewer.removeEventListener('load', loaded); viewer.removeEventListener('error', broke); };
  }, [src, attempt]);

  /* 选了动作就播放；没有动作时停在静置姿势 */
  React.useEffect(() => {
    const viewer = /** @type {any} */ (host.current?.querySelector('model-viewer'));
    if (!viewer) return;
    if (animations.length && animation) { viewer.animationName = animation; viewer.play?.({ repetitions: Number.POSITIVE_INFINITY, pingpong: false }); }
    else viewer.pause?.();
  }, [animation, animations]);

  if (!src) {
    return (
      <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-field)] p-6 text-center" data-model3d-preview-empty="">
        <Box size={22} className="text-[var(--text-faint)]" />
        <p className="max-w-[260px] text-[11.5px] text-[var(--text-faint)]">{empty ?? t('model3d.preview.empty')}</p>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-[220px] flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-field)]" data-model3d-preview="">
      <div ref={host} className="relative min-h-[220px] flex-1">
        <model-viewer
          src={`${src}${attempt ? `${src.includes('?') ? '&' : '?'}retry=${attempt}` : ''}`}
          poster={poster}
          camera-controls
          auto-rotate={autoRotate || undefined}
          auto-rotate-delay={1200}
          rotation-per-second="18deg"
          environment-image="neutral"
          shadow-intensity="0.6"
          shadow-softness="0.7"
          exposure="1"
          interaction-prompt="none"
          style={{ width: '100%', height: '100%', minHeight: 220, backgroundColor: 'transparent' }}
        />
        {loading ? (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11.5px] text-[var(--text-faint)]">
            <Loader2 size={15} className="mr-1.5 animate-spin" />
            {t('model3d.preview.loading')}
          </span>
        ) : null}
        {failed ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--bg-field)] p-4 text-center">
            <p className="text-[11.5px] text-[var(--err)]">{t('model3d.preview.failed')}</p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="flex h-[24px] items-center gap-1 rounded-md border border-[var(--border)] px-2 text-[11.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
            >
              <RotateCw size={11} />
              {t('model3d.preview.reload')}
            </button>
          </div>
        ) : null}
      </div>
      {animations.length ? (
        <label className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] px-2 py-1.5 text-[11px] text-[var(--text-muted)]">
          {t('model3d.preview.animations')}
          <select
            value={animation}
            onChange={(event) => setAnimation(event.target.value)}
            className="h-[22px] min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-1 text-[11px] text-[var(--text)] outline-none"
          >
            <option value="">{t('model3d.preview.rest')}</option>
            {animations.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      ) : null}
    </div>
  );
}
