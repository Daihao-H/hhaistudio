/**
 * What is selected in a list drawn a window at a time (the sound library, the audio results): one anchor and a set of
 * ids, with the list's own order held here so a Shift-click or a drag can name an index range — rows never rendered
 * are selected just as well as the rows in sight.
 *
 * A plain click picks one; Ctrl/⌘ toggles one; Shift takes the range from the anchor; a drag (the panel's marquee)
 * takes an index range; Ctrl/⌘+A takes the whole list. The list handed in is the filter's current order: a new
 * search or folder drops what it no longer holds, so nothing off-screen stays selected by accident.
 */

export interface ClickMods {
  /** Ctrl (or ⌘ on a Mac): add or take away this one */
  ctrl?: boolean;
  /** Shift: everything from the anchor to this one */
  shift?: boolean;
}

/** An index range, either end first; out-of-range ends are clamped to the list. */
export interface IndexRange {
  from: number;
  to: number;
}

export class SelectionModel {
  private order: string[] = [];
  private at = new Map<string, number>();
  private chosen = new Set<string>();
  private from: string | null = null;

  constructor(order: readonly string[] = []) {
    this.setOrder(order);
  }

  /** The list this model selects in (the current filter's order); ids it no longer holds are dropped. */
  setOrder(order: readonly string[]): void {
    this.order = [...order];
    this.at = new Map(this.order.map((id, index) => [id, index]));
    for (const id of [...this.chosen]) if (!this.at.has(id)) this.chosen.delete(id);
    if (this.from !== null && !this.at.has(this.from)) this.from = null;
  }

  /** The ids selected, in no particular order. */
  get ids(): ReadonlySet<string> {
    return this.chosen;
  }

  /** The id a Shift-click measures from. */
  get anchor(): string | null {
    return this.from;
  }

  get size(): number {
    return this.chosen.size;
  }

  has(id: string): boolean {
    return this.chosen.has(id);
  }

  /** Whether every id of the list is selected (an empty list is not "all"). */
  get all(): boolean {
    return this.order.length > 0 && this.chosen.size === this.order.length;
  }

  /** A click on one row: plain picks it alone, Ctrl/⌘ toggles it, Shift takes the range from the anchor. */
  click(id: string, mods: ClickMods = {}): this {
    const index = this.at.get(id);
    if (index === undefined) return this;
    if (mods.shift && this.from !== null) {
      const anchor = this.at.get(this.from);
      if (anchor !== undefined) {
        const range = between(anchor, index).map((i) => this.order[i]);
        if (!mods.ctrl) this.chosen.clear();
        for (const key of range) this.chosen.add(key);
        return this;
      }
    }
    if (mods.ctrl) this.toggle(id);
    else {
      this.chosen.clear();
      this.chosen.add(id);
    }
    this.from = id;
    return this;
  }

  /** One id in or out, without touching the rest. */
  toggle(id: string): this {
    if (!this.at.has(id)) return this;
    if (this.chosen.has(id)) this.chosen.delete(id);
    else this.chosen.add(id);
    this.from = id;
    return this;
  }

  /** One id out, without touching the rest (a row put away). */
  remove(id: string): this {
    this.chosen.delete(id);
    if (this.from === id) this.from = null;
    return this;
  }

  /** A drag's index range: whole rows of the list, `add` keeping what was already chosen (Shift+drag). */
  marquee(range: IndexRange, add = false): this {
    if (!this.order.length) return this;
    const first = clamp(Math.min(range.from, range.to), 0, this.order.length - 1);
    const last = clamp(Math.max(range.from, range.to), 0, this.order.length - 1);
    if (!add) this.chosen.clear();
    for (let i = first; i <= last; i += 1) this.chosen.add(this.order[i]);
    this.from = this.order[first];
    return this;
  }

  /** Every id of the list (Ctrl/⌘+A). */
  selectAll(): this {
    this.chosen = new Set(this.order);
    if (this.order.length && (this.from === null || !this.at.has(this.from))) this.from = this.order[0];
    return this;
  }

  /** No ids at all, and no anchor. */
  clear(): this {
    this.chosen.clear();
    this.from = null;
    return this;
  }

  /** Exactly these ids (those in the list): what a restored selection or a context action needs. */
  replace(ids: readonly string[]): this {
    this.chosen.clear();
    for (const id of ids) if (this.at.has(id)) this.chosen.add(id);
    return this;
  }
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Every index from one to the other, either way round. */
function between(a: number, b: number): number[] {
  const first = Math.min(a, b);
  const last = Math.max(a, b);
  const out: number[] = [];
  for (let i = first; i <= last; i += 1) out.push(i);
  return out;
}
