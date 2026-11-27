/**
 * The attributes a layer's override may write, checked here before a panel writes them. Mirrors film-doc's
 * `OVERRIDE_ATTR_KEY` / `checkOverrideAttrs`: what this file accepts, the film will keep.
 */

/** Names that describe a layer; `id`, `src`, `style` and event handlers have their own fields or are unsafe. */
export const EDITABLE_ATTR_KEY = /^(?:data-[a-z0-9-]+|aria-[a-z]+|class|alt|title|role)$/;
/** Attributes that address a clip or a layer rather than describe it: the runtime refuses to write these. */
const RESERVED_ATTRS = new Set(['data-source', 'data-origin', 'data-eid']);
/** The stage's own hooks, never a person's metadata. */
const INTERNAL_PREFIX = 'data-openfilm-';
const UNSAFE_VALUE = /^(?:javascript|data):/i;
const CONTROL = /[\u0000-\u001F\u007F]/;
export const ATTR_MAX_COUNT = 32;
export const ATTR_MAX_VALUE = 4096;

/** The key whitelist, minus the internal keys the editor owns. */
export function isEditableAttrKey(key: string): boolean {
  return EDITABLE_ATTR_KEY.test(key) && !key.startsWith(INTERNAL_PREFIX) && !RESERVED_ATTRS.has(key);
}

/** `null` removes an attribute; text has to be what a browser would keep after trimming. */
export function isEditableAttrValue(value: string): boolean {
  return value === value.trim() && !CONTROL.test(value) && value.length <= ATTR_MAX_VALUE && !UNSAFE_VALUE.test(value);
}

/** One row of the panel's merged view: what the page says, and what the override says over it. */
export type AttrRow = { key: string; own?: string; value: string | null; removed: boolean };

/** The page's own attributes with the override laid over them, in key order. */
export function mergedAttrRows(own?: Record<string, string>, override?: Record<string, string | null>): AttrRow[] {
  const keys = new Set([...Object.keys(own ?? {}), ...Object.keys(override ?? {})]);
  return [...keys].sort().map((key) => {
    const written = override != null && Object.prototype.hasOwnProperty.call(override, key);
    const value = written ? override![key]! : own?.[key] ?? null;
    return { key, own: own?.[key], value, removed: written && value === null };
  });
}

/** Only the changed key goes into the patch; unchanged edits send nothing at all. */
export function attrPatch(rows: readonly AttrRow[], key: string, value: string | null): Record<string, string | null> | null {
  const before = rows.find((r) => r.key === key)?.value ?? null;
  return before === value ? null : { [key]: value };
}
