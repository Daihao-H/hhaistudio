export interface TimeRemapSelectionModifiers {
  toggle?: boolean;
  additive?: boolean;
  range?: boolean;
}

export function selectTimeRemapPoints(
  current: readonly string[],
  orderedIds: readonly string[],
  id: string,
  modifiers: TimeRemapSelectionModifiers,
  anchor: string | null,
): { ids: string[]; anchor: string | null } {
  if (!orderedIds.includes(id)) return { ids: [], anchor };
  if (modifiers.range) {
    const from = anchor != null ? orderedIds.indexOf(anchor) : -1;
    const to = orderedIds.indexOf(id);
    return {
      ids: from >= 0 ? orderedIds.slice(Math.min(from, to), Math.max(from, to) + 1) : [id],
      anchor,
    };
  }
  const ids = modifiers.toggle
    ? current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
    : modifiers.additive ? [...new Set([...current, id])] : [id];
  return { ids: ids.filter((value) => orderedIds.includes(value)), anchor: modifiers.additive ? anchor : id };
}
