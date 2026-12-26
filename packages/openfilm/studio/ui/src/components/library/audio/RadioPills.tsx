/** A set of mutually exclusive pills, the same shape as the audio workbench's mode bar. */
export function RadioPills({ options, value, onChange, ariaLabel }: {
  options: { id: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  ariaLabel: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel}
      className="inline-flex items-center gap-0.5 rounded-[8px] bg-[var(--bg-field)] p-0.5">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={`h-6 rounded-[6px] px-2.5 text-[12px] font-medium transition ${value === o.id ? 'bg-[var(--bg-panel)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
