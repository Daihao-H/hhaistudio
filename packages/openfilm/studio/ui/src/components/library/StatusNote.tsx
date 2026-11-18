/**
 * 统一状态条：扫描中 / 完成 / 降级 / 错误共用一副样式，避免面板与浮层各写各的提示。
 * 中文不在这里查表——调用方把 key 解析后的字符串传进来（scanning / scanDone /
 * folderUnreachable / semanticFallback / semanticLoading / genericError）。
 */
export function StatusNote({ tone, text }: { tone: 'info' | 'warn' | 'error'; text: string }) {
  const color = tone === 'error' ? 'text-[var(--err)]' : tone === 'warn' ? 'text-[var(--warn)]' : 'text-[var(--text-muted)]';
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} className={`shrink-0 px-3 pb-1.5 text-[11.5px] leading-relaxed ${color}`}>
      {text}
    </p>
  );
}
