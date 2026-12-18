/**
 * A small command palette: one search field over the editor's commands. It is opened from the title bar or the
 * command-palette key, works offline (no model needed) and runs the same command object as the menus and keys.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { CornerDownLeft, Search } from 'lucide-react';
import { useT } from '@/i18n';

export interface PaletteCommand {
  id: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  /** Extra words the search matches (English name, previous names). */
  keywords?: string;
  disabled?: boolean;
  hint?: string;
  run: () => void;
}

export function filterPaletteCommands(commands: readonly PaletteCommand[], query: string): PaletteCommand[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [...commands];
  return commands.filter((command) => {
    const hay = `${command.id} ${command.title} ${command.subtitle ?? ''} ${command.keywords ?? ''}`.toLowerCase();
    return tokens.every((token) => hay.includes(token));
  });
}

export function CommandPalette({ open, onClose, commands }: {
  open: boolean;
  onClose: () => void;
  commands: readonly PaletteCommand[];
}) {
  const t = useT();
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const input = React.useRef<HTMLInputElement | null>(null);
  const shown = React.useMemo(() => filterPaletteCommands(commands, query), [commands, query]);
  const usable = React.useMemo(() => shown.flatMap((command, index) => (command.disabled ? [] : [index])), [shown]);

  React.useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const beat = window.setTimeout(() => input.current?.focus(), 0);
    return () => window.clearTimeout(beat);
  }, [open]);
  React.useEffect(() => {
    if (!open) return;
    setActive(usable[0] ?? -1);
  }, [open, query]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  const move = (step: number) => {
    if (!usable.length) return;
    const at = usable.indexOf(active);
    const next = at < 0 ? usable[step > 0 ? 0 : usable.length - 1] : usable[(at + step + usable.length) % usable.length]!;
    setActive(next);
    document.getElementById(`command-palette-item-${shown[next]!.id}`)?.scrollIntoView({ block: 'nearest' });
  };
  const run = (command: PaletteCommand | undefined) => {
    if (!command || command.disabled) return;
    onClose();
    command.run();
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (event.key === 'ArrowDown') { event.preventDefault(); move(1); return; }
    if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); return; }
    if (event.key === 'Enter') {
      event.preventDefault();
      run(shown[active] ?? (usable.length === 1 ? shown[usable[0]!] : undefined));
    }
  };

  return createPortal(
    <div data-command-palette-backdrop className="fixed inset-0 z-[320] flex items-start justify-center bg-black/35 pt-[12vh]"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('commandPalette.title')} data-command-palette
        className="w-[min(560px,calc(100vw-32px))] overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl"
        onKeyDown={onKeyDown}>
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2.5">
          <Search size={15} className="shrink-0 text-[var(--text-muted)]" />
          <input ref={input} data-command-palette-input autoFocus value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('commandPalette.placeholder')} aria-label={t('commandPalette.placeholder')}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
          <kbd className="shrink-0 rounded border border-[var(--border)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-faint)]">Esc</kbd>
        </div>
        <div role="listbox" aria-label={t('commandPalette.title')} className="max-h-[320px] overflow-y-auto p-1.5">
          {shown.length ? shown.map((command, index) => (
            <button key={command.id} id={`command-palette-item-${command.id}`} type="button" role="option"
              data-command-id={command.id} aria-selected={index === active} aria-disabled={command.disabled}
              onMouseEnter={() => { if (!command.disabled) setActive(index); }}
              onClick={() => run(command)}
              className={`flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2 text-left outline-none transition ${
                index === active ? 'bg-[var(--bg-hover)]' : ''
              } ${command.disabled ? 'cursor-default opacity-60' : ''}`}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-[var(--text)]">{command.title}</span>
                {(command.subtitle || (command.disabled && command.hint)) ? (
                  <span className="block truncate text-[11.5px] text-[var(--text-muted)]">{command.disabled ? command.hint : command.subtitle}</span>
                ) : null}
              </span>
              {command.shortcut ? (
                <span className="shrink-0 rounded border border-[var(--border)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-faint)]">{command.shortcut}</span>
              ) : null}
              {index === active && !command.disabled ? <CornerDownLeft size={13} className="shrink-0 text-[var(--text-faint)]" /> : null}
            </button>
          )) : (
            <div className="px-2.5 py-6 text-center text-[12.5px] text-[var(--text-muted)]">{t('commandPalette.empty')}</div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
