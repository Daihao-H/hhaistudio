export type SwapGestureIntent = 'none' | 'single' | 'blocked-multi';

export function swapCompanions(
  selected: readonly string[],
  draggedId: string,
  linkedIds: readonly string[],
): string[] {
  const linked = new Set(linkedIds);
  return selected.filter((id) => id !== draggedId && !linked.has(id));
}

export function swapGestureIntent(ctrl: boolean, alt: boolean, selectedCount: number, overClip: boolean): SwapGestureIntent {
  if (!ctrl || !alt || !overClip) return 'none';
  return selectedCount > 1 ? 'blocked-multi' : 'single';
}

export function swapPreviewKey(
  preview: { swapTargetId: string | null; swapBlocked: 'multi' | 'unavailable' | null } | null | undefined,
  blockId: string,
): string {
  return `${preview?.swapTargetId === blockId ? 'target' : 'none'}:${preview?.swapBlocked ?? 'none'}`;
}
