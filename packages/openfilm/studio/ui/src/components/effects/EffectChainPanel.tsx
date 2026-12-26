/**
 * The effect controls panel. Only parameter drags live in the local draft chain and go through previewFx; every
 * structural change (add/remove/toggle/reset/reorder) is committed at once, so each is exactly one undo step.
 * Fixed cards are derived from clip fields and are never part of, or sortable within, the chain.
 *
 * The effects variant's `+` is the effect catalogue (E-08): this panel owns the popover's open state, and the row at the
 * bottom of the effect stack opens the very same catalogue — one panel, two doors, both inside this section.
 */
import * as React from 'react';
import { Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { Section, openSection } from '../inspector-fields';
import {
  FIXED_IDS, acceptsEffectDrag, canAddEffectTo, clearEffectDrag, filmTimeOf, isKeyframeOff, keyframesOf, localSourceFilmTimeOf, localSourceTimeOf, newInstanceId,
  peekEffectDrag, previewInstanceOf, readEffectDrag, setKeyframeInChain, setLabel, sourceTimeOf, withExpanded, updateParam,
  whiteBalancePatchOf,
} from '@/lib/effects/index.ts';
import { fixedParamsOf } from '@/lib/effects/fixed-mapping.ts';
import { EFFECT_IDS, defaultOf } from '@/lib/effects/defaults.ts';
import { effectAppliesTo, effectDefOf } from '@/lib/effects/registry.ts';
import type { EaseCurve, EffectChain, EffectDef, EffectInstance, EffectParamPatch, EffectParamValue, EffectPresets, Keyframe, MediaKind } from '@/lib/effects/model.ts';
import type { EditPointTransition } from '@/lib/timeline/transition-edit.ts';
import { EffectCatalogPanel } from './EffectCatalogPanel';
import { EffectCard, type LookPresets } from './EffectCard';
import { EffectPresetRow } from './EffectPresetRow';
import { KeyframeDock } from './KeyframeDock';
import { CurveEditor } from './CurveEditor';
import { channelValueAt, speedChannelOf, volumeChannelOf, type ChannelClip, type KeyframeChannel } from '@/lib/keyframe-model';
import { setKeyframeSelection, useKeyframeSelection } from '@/lib/keyframe-selection';

export type FxPanelActions = {
  getChain: (loc: string) => EffectChain;
  commitChain: (loc: string, chain: EffectChain, label: string) => void;
  addEffect: (loc: string, effectId: string) => void;
  /** Add at a position: the catalogue's insertion lines. One call, one edit, one undo. */
  addEffectAt?: (loc: string, effectId: string, index: number, id?: string) => void;
  removeEffect: (loc: string, instId: string) => void;
  toggleEffect: (loc: string, instId: string) => void;
  resetEffect: (loc: string, ids?: string[]) => void;
  reorderEffects: (loc: string, from: number, to: number) => void;
  previewFx: (loc: string, chain: EffectChain | null, at?: number) => void;
  /** E-13: where the playhead is (film seconds) and taking it somewhere; absent on a panel with no timeline. */
  time?: () => number;
  seekTo?: (sec: number) => void;
  /** E-13: keyframe writes are edits (one undo each), `t` a source second on the clip. */
  setKeyframe?: (loc: string, instId: string, key: string, t: number, value: EffectParamValue) => void;
  removeKeyframe?: (loc: string, instId: string, key: string, t: number) => void;
  /** Plan M1-4: a parameter's animation switch, one edit each; the frames stay in the document either way. */
  setParamAnimation?: (loc: string, instId: string, key: string, enabled: boolean) => void;
  /** Clear one parameter's keyframes: one edit, one undo; its static value stays. */
  clearKeyframes?: (loc: string, instId: string, key: string) => void;
  /** E-15: the selected frame's easing, either a named ease or a hand-shaped curve; one edit per write. */
  setKeyframeEasing?: (loc: string, instId: string, key: string, t: number, easing: { ease?: Keyframe['ease']; curve?: EaseCurve }) => void;
  fixedEdit: (loc: string, id: string, patch: Record<string, EffectParamValue>) => void;
  /** Unified keyframe bridge for fixed clip fields (speed, volume and future channels). */
  keyframeClip?: (loc: string) => ChannelClip | null;
  commitKeyframe?: (loc: string, channel: KeyframeChannel) => void;
  /** E-11 project presets: reads go through the film; saves, applies, deletes and renames are edits (one undo each). */
  getPresets: () => EffectPresets;
  savePreset: (loc: string, name: string) => void;
  applyPreset: (loc: string, presetId: string) => void;
  deletePreset: (presetId: string) => void;
  renamePreset: (presetId: string, name: string) => void;
  /*
   * One request, from outside the inspector, that a drop on a timeline clip makes: reveal the card just added. It lives
   * in ProjectView and cannot reach this component's state, so it travels in the actions object it already forwards
   * (FilmInspector passes it through unchanged); the panel that honours it calls `revealLastDone` and the request is
   * forgotten — one request, one effect.
   */
  /** A drop on this clip added an effect: open the last card and put the cursor in its first field. */
  revealLast?: FxPanelRequest | null;
  revealLastDone?: (nonce: number) => void;
};

/** One "reveal the card just added" request; `nonce` tells two apart. */
export type FxPanelRequest = { loc: string; nonce: number };

const FIXED_BY_VARIANT: Record<'motion' | 'sound', readonly string[]> = {
  motion: [FIXED_IDS.motion, FIXED_IDS.opacity, FIXED_IDS.speed],
  /* the three audio items, in the order an editor reaches for them: level, each channel, then placement (E-09) */
  sound: [FIXED_IDS.volume, FIXED_IDS.channelVolume, FIXED_IDS.panner],
};

const sourceLengthOf = (clip: ChannelClip | null): number => {
  const time = clip?.time ?? [];
  return time.length === 2 && Number.isFinite(time[1]!) && Number.isFinite(time[0]!) ? Math.max(0.001, time[1]! - time[0]!) : 1;
};

/** A fixed speed or volume channel, even before it has its first point. */
function fixedChannelOf(clip: ChannelClip | null, id: string): KeyframeChannel | null {
  if (!clip) return null;
  if (id === FIXED_IDS.speed) return speedChannelOf(clip) ?? {
    clipId: clip.id ?? '', kind: 'speed', key: 'speed', label: 'speed', min: 0.01, max: 100, unit: '×', clock: 'source', points: [],
  };
  if (id === FIXED_IDS.volume) return volumeChannelOf(clip) ?? {
    clipId: clip.id ?? '', kind: 'volume', key: 'gainDb', label: 'volume', min: -60, max: 12, unit: 'dB', clock: 'source', points: [],
  };
  return null;
}

const channelFrames = (channel: KeyframeChannel) => channel.points.map((point) => ({
  t: point.at, value: point.value, ...(point.ease && point.ease !== 'linear' ? { ease: point.ease as Keyframe['ease'] } : {}),
}));

/** How long the pointer rests on a catalogue tile before its effect is painted (T04): long enough not to flash while
 *  moving across the grid, short enough to feel like the tile answers. */
const HOVER_DELAY_MS = 200;

const SECTION_OF = {
  effects: { id: 'fx-chain', title: 'effects.section.chain' },
  motion: { id: 'fx-motion', title: 'effects.section.motion' },
  sound: { id: 'fx-sound', title: 'effects.section.sound' },
} as const;

export function EffectChainPanel({
  variant, loc, clip, kind, actions, disabled = false, transitions, extra,
}: {
  variant: 'effects' | 'motion' | 'sound';
  loc: string;
  clip: Readonly<Record<string, unknown>> | null;
  kind: MediaKind;
  actions: FxPanelActions;
  disabled?: boolean;
  /** Content that belongs to the same sound section (the audio clip's audio-FX chain), after the cards. */
  extra?: React.ReactNode;
  /**
   * The film's transitions (M2-3's `transitionsOf`), handed to the catalogue's transitions group so a card can say how
   * many cuts already carry its kind. Read only; this panel writes no transition.
   */
  transitions?: readonly EditPointTransition[];
}) {
  const t = useT();
  const [draft, setDraft] = React.useState<EffectChain | null>(null);
  /* The sound panel opens its volume card so the single volume slider and numeric field are visible at once; channel and panner stay one click away. */
  const [expanded, setExpanded] = React.useState<string[]>(() => (variant === 'sound' ? [FIXED_IDS.volume] : []));
  const [catalogOpen, setCatalogOpen] = React.useState(false);
  /** Who opened the catalogue — the `+` in the aside or the row at the foot of the stack: focus goes back to that one. */
  const catalogOpener = React.useRef<HTMLElement | null>(null);
  /** E-13: the parameter whose frames the dock shows — set by the diamond or by touching a field. `t` is the frame the
      curve editor has open, once one is picked. */
  const [keySel, setKeySel] = React.useState<{ instId: string; key: string; t?: number } | null>(null);
  const sharedSelection = useKeyframeSelection();
  React.useEffect(() => {
    if (!sharedSelection || sharedSelection.loc !== loc || !sharedSelection.key.startsWith('effect.')) return;
    const [, instId, ...rest] = sharedSelection.key.split('.');
    if (instId && rest.length) setKeySel({ instId, key: rest.join('.'), ...(sharedSelection.at != null ? { t: sharedSelection.at } : {}) });
  }, [sharedSelection, loc]);
  const dragFrom = React.useRef<number | null>(null);
  const section = SECTION_OF[variant];
  const chain = draft ?? actions.getChain(loc);

  /*
   * ── keyframes (E-13) ──
   * The playhead's film second is turned into the clip's source second, so a frame lies on a frame of the material and
   * trimming or moving the clip never shifts it. Editing a parameter that already has frames writes the frame at the
   * playhead instead of the static value, which would otherwise never be seen again.
   */
  const atFilm = actions.time?.() ?? 0;
  const atSource = sourceTimeOf(clip ?? {}, atFilm);
  const atLocalSource = localSourceTimeOf(clip ?? {}, atFilm);
  const keyframeAt = (inst: EffectInstance) => (actions.setKeyframe && actions.time
    ? {
      at: atSource,
      onToggle: (key: string, add: boolean, value: number) => {
        setKeySel({ instId: inst.id, key, ...(add ? { t: atSource } : {}) });
        if (add) actions.setKeyframe?.(loc, inst.id, key, atSource, value);
        else actions.removeKeyframe?.(loc, inst.id, key, atSource);
        setDraft(null);
        actions.previewFx(loc, null);
      },
      onSeek: (sourceT: number) => actions.seekTo?.(filmTimeOf(clip ?? {}, sourceT)),
      onSelect: (key: string, at?: number) => {
        setKeySel({ instId: inst.id, key, ...(at != null ? { t: at } : {}) });
        setKeyframeSelection({ loc, clipId: typeof clip?.id === 'string' ? clip.id : '', key: `effect.${inst.id}.${key}`,
          ...(at != null ? { at } : {}),
        });
      },
      onEnabledChange: (key: string) => {
        actions.setParamAnimation?.(loc, inst.id, key, isKeyframeOff(inst, key));
        setDraft(null);
        actions.previewFx(loc, null);
      },
      onClear: (key: string) => {
        actions.clearKeyframes?.(loc, inst.id, key);
        setKeySel((sel) => (sel && sel.instId === inst.id && sel.key === key ? { instId: inst.id, key } : sel));
        setDraft(null);
        actions.previewFx(loc, null);
      },
    }
    : undefined);
  const fixedKeyframeAt = (id: string) => {
    const clip = actions.keyframeClip?.(loc) ?? null;
    const channel = fixedChannelOf(clip, id);
    if (!clip || !channel || !actions.commitKeyframe || !actions.time) return undefined;
    const sourceLength = sourceLengthOf(clip);
    const at = Math.max(0, Math.min(sourceLength - 0.001, atLocalSource));
    return {
      at,
      framesFor: () => channelFrames(channel),
      valueAt: (_key: string, t: number) => channelValueAt(channel, t, clip),
      onSeek: (sourceT: number) => actions.seekTo?.(localSourceFilmTimeOf(clip ?? {}, sourceT)),
      onSelect: (_key: string, at?: number) => setKeyframeSelection({
        loc, clipId: clip?.id ?? '', key: channel.key, ...(at != null ? { at } : {}),
      }),
      onToggle: (_key: string, add: boolean, nextValue: number) => {
        let points = [...channel.points];
        if (add) {
          if (!points.length) points = [{ at: 0, value: nextValue }, { at: Math.max(0.001, sourceLength - 0.001), value: nextValue }];
          points = points.filter((point) => Math.abs(point.at - at) > 0.001);
          points.push({ at, value: nextValue });
          points.sort((a, b) => a.at - b.at);
        } else {
          if (points.length <= 2) return;
          points = points.filter((point) => Math.abs(point.at - at) > 0.001);
        }
        actions.commitKeyframe?.(loc, { ...channel, points });
        setKeyframeSelection({ loc, clipId: clip?.id ?? '', key: channel.key, ...(add ? { at } : {}) });
      },
    };
  };
  const selectedInst = keySel ? chain.effects.find((one) => one.id === keySel.instId) : undefined;
  const selectedPoints = selectedInst && keySel ? keyframesOf(selectedInst, keySel.key) : [];
  /* E-15: the frame the curve editor has open, once the dock's frame is picked */
  const selectedPoint = keySel && keySel.t != null
    ? selectedPoints.find((point) => Math.abs(point.t - keySel.t!) <= 1e-3)
    : undefined;
  const selectedLabel = selectedInst && keySel
    ? (() => {
      const spec = effectDefOf(selectedInst.effectId)?.params.find((one) => one.key === keySel.key);
      return spec ? t(spec.label) : keySel.key;
    })()
    : '';
  /* Deleting a frame from the strip is the same edit the diamond's toggle writes; a curve editor open on it closes. */
  const removeSelectedFrame = React.useCallback((sourceT: number) => {
    if (!keySel || !actions.removeKeyframe) return;
    actions.removeKeyframe(loc, keySel.instId, keySel.key, sourceT);
    setKeySel((sel) => (sel && Math.abs((sel.t ?? Number.NaN) - sourceT) <= 1e-3
      ? { instId: sel.instId, key: sel.key }
      : sel));
    setDraft(null);
    actions.previewFx(loc, null);
  }, [actions, loc, keySel]);

  /*
   * ── hover preview (T04) ──
   * Holding the pointer over a catalogue tile paints that effect on the clip: a temporary instance is appended to the
   * committed chain and handed to `previewFx`, the bypass that composes a style string and never writes the document,
   * never changes the revision and never pushes an undo step. Leaving the tile, closing the catalogue, switching clip
   * or the window losing focus puts the committed look back.
   */
  const hoverTimer = React.useRef<number | null>(null);
  const hoveringId = React.useRef<string | null>(null);

  const stopHover = React.useCallback(() => {
    if (hoverTimer.current != null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    if (hoveringId.current == null) return;
    hoveringId.current = null;
    actions.previewFx(loc, null);
  }, [actions, loc]);

  const hoverEffect = React.useCallback((def: EffectDef | null) => {
    /* moving between tiles cancels the previous wait; only the one settled on is painted */
    if (hoverTimer.current != null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    if (!def) {
      stopHover();
      return;
    }
    /* an effect with no preview adapter paints nothing at all: the panel says so instead of showing a lie */
    if (!def.preview.supported) {
      stopHover();
      return;
    }
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null;
      hoveringId.current = def.id;
      /* `previewInstanceOf` is the effect as adding it would leave it, nudged off a no-op default so the hover shows */
      actions.previewFx(loc, { effects: [...actions.getChain(loc).effects, previewInstanceOf(def)] }, atFilm);
    }, HOVER_DELAY_MS);
  }, [actions, loc, stopHover, atFilm]);

  /* A different clip, or a lost focus, drops any uncommitted draft and its painted look. */
  React.useEffect(() => {
    setDraft(null);
    setCatalogOpen(false);
    setKeySel(null);
    stopHover();
    actions.previewFx(loc, null);
    return () => actions.previewFx(loc, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc]);
  React.useEffect(() => {
    const drop = () => {
      /* a lost focus: nothing previewed may stay painted — a draft's look or a hovered effect alike (clearing when
         nothing is previewed only repaints the committed style) */
      if (hoverTimer.current != null) {
        window.clearTimeout(hoverTimer.current);
        hoverTimer.current = null;
      }
      hoveringId.current = null;
      setDraft(null);
      actions.previewFx(loc, null);
    };
    window.addEventListener('blur', drop);
    return () => window.removeEventListener('blur', drop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc, draft]);
  /* A pending hover may not outlive the panel: its timer would paint on a clip that is no longer shown. */
  React.useEffect(() => () => {
    if (hoverTimer.current != null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
    hoveringId.current = null;
  }, []);

  /* Closing hands the keyboard back to the control it was opened from — the `+` in the title bar or the row at the foot
     of the stack — unless the person has already moved on to another field (the close then came from a click
     somewhere, and taking focus back would be rude). */
  const closeCatalog = React.useCallback(() => {
    stopHover();
    setCatalogOpen(false);
    /* The remembered opener is spent the moment the panel closes, whether or not focus goes back to it: leaving it set
       would anchor the next opening — from the header's `+` — at the row that opened this one. */
    const opener = catalogOpener.current;
    catalogOpener.current = null;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      (opener ?? document.querySelector<HTMLElement>('[data-fx-catalog-trigger]'))?.focus();
    });
  }, [stopHover]);

  /* The row at the foot of the stack: it is the door that is always on screen. It hands over its own element, not the
     focused one — a click focuses a button in most browsers but not all — so the catalogue points at the row the person
     pressed rather than at the `+` in the header. Pressing it again closes, the way a toggle should. */
  const openCatalogFromRow = React.useCallback((row: HTMLElement | null) => {
    if (catalogOpen) { closeCatalog(); return; }
    catalogOpener.current = row ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setCatalogOpen(true);
  }, [catalogOpen, closeCatalog]);

  const updateParamPatch = (chain: EffectChain, instId: string, patch: EffectParamPatch): EffectChain =>
    Object.entries(patch).reduce(
      (next, [key, value]) => updateParam(next, instId, key, value), chain,
    );
  const previewParam = (instId: string, patch: EffectParamPatch) => {
    const inst = chain.effects.find((one) => one.id === instId);
    let next = chain;
    for (const [key, value] of Object.entries(patch)) {
      next = inst && actions.setKeyframe && keyframesOf(inst, key).length
        ? setKeyframeInChain(next, instId, key, atSource, value)
        : updateParam(next, instId, key, value);
    }
    setDraft(next);
    actions.previewFx(loc, next, atFilm);
  };
  const commitParam = (instId: string, patch: EffectParamPatch) => {
    const inst = chain.effects.find((one) => one.id === instId);
    const entries = Object.entries(patch);
    const keyframed = entries.filter(([key]) => inst && actions.setKeyframe && keyframesOf(inst, key).length);
    /* a keyframed parameter writes the frame at the playhead: its static value is no longer what is drawn */
    if (entries.length === 1 && keyframed.length === 1) {
      const [key, value] = entries[0]!;
      actions.setKeyframe?.(loc, instId, key, atSource, value);
    } else {
      const next = updateParamPatch(chain, instId, patch);
      actions.commitChain(loc, next, 'effects.step.param');
    }
    setDraft(null);
    actions.previewFx(loc, null);
  };
  const commitStructure = (run: () => void) => {
    run();
    setDraft(null);
    actions.previewFx(loc, null);
  };

  /*
   * Open one card and put the cursor in its first field. The section itself may be folded (a folded section still shows
   * its `+`, so an add from there is legitimate): it is unfolded first, and the card is looked for over a few frames
   * because unfolding renders a new subtree that is not in the DOM yet when the first frame runs.
   */
  const openCard = React.useCallback((id: string) => {
    openSection(section.id);
    setExpanded((list) => withExpanded(list, id, true));
    const focusFirst = (tries: number) => {
      const card = document.querySelector(`[data-fx-card="${CSS.escape(id)}"]`);
      const field = card?.querySelector<HTMLElement>(
        '[data-fx-param-first] input, [data-fx-param-first] select, [data-fx-param-first] button, [data-fx-param-first] [data-hue-pad]',
      );
      if (field) { field.focus(); return; }
      if (tries > 0) requestAnimationFrame(() => focusFirst(tries - 1));
    };
    requestAnimationFrame(() => focusFirst(3));
  }, [section.id]);

  /*
   * An effect was just added: open its card, same as an add from the catalogue. `preId` is the instance the catalogue
   * (or an insertion line) pre-generated; without one — a drop on the clip, which appends — it is the last card of the
   * chain, read after the commit has landed.
   */
  const revealAdded = React.useCallback((preId?: string) => {
    window.setTimeout(() => {
      const effects = actions.getChain(loc).effects;
      const id = preId ?? effects[effects.length - 1]?.id;
      if (id) openCard(id);
    }, 0);
  }, [actions, loc, openCard]);

  /* A drop on the clip (T03's third path) appended an effect: open that card, same as an add from the catalogue. */
  const revealAsk = actions.revealLast ?? null;
  React.useEffect(() => {
    if (variant !== 'effects' || !revealAsk || revealAsk.loc !== loc) return;
    revealAdded();
    actions.revealLastDone?.(revealAsk.nonce);
  }, [revealAsk, variant, loc, actions, revealAdded]);

  const fixedCards = variant === 'effects' ? [] : FIXED_BY_VARIANT[variant]
    .filter((id) => { const def = effectDefOf(id); return !def || effectAppliesTo(def, kind); })
    .map((id) => {
      const keyframe = fixedKeyframeAt(id);
      return (
        <EffectCard key={id}
          inst={{ id, effectId: id, params: fixedParamsOf(clip ?? {}, id), enabled: true }}
          fixedId={id}
          fixedParams={fixedParamsOf(clip ?? {}, id)}
          expanded={expanded.includes(id)}
          disabled={disabled || !clip}
          {...(keyframe ? { keyframes: keyframe } : {})}
          onExpand={() => setExpanded((list) => withExpanded(list, id, !list.includes(id)))}
          onReset={() => commitStructure(() => {
            const before = fixedParamsOf(clip ?? {}, id);
            const patch = Object.fromEntries(Object.keys(before).map((key) => [key, defaultFor(id, key)]));
            actions.fixedEdit(loc, id, patch);
          })}
          onParamCommit={(patch) => actions.fixedEdit(loc, id, patch)}
        />
      );
    });

  /*
   * E-13/E-15: the frames of the parameter the inspector is on (`keySel`) and the curve of the frame picked in them. They
   * belong to the card that owns that parameter, so they are built here and handed to that card as its `footer`: the
   * order inside the card is parameters → diamonds → frames → curve, and a card that is folded takes its curve with it.
   */
  const keyframeArea: React.ReactNode = variant !== 'effects' ? null : (
    <>
      {clip && selectedPoints.length ? (
        <KeyframeDock points={selectedPoints} at={atSource} label={selectedLabel}
          onSeek={(sourceT) => {
            setKeySel((sel) => (sel ? { ...sel, t: sourceT } : sel));
            actions.seekTo?.(filmTimeOf(clip, sourceT));
          }}
          onRemove={actions.removeKeyframe ? removeSelectedFrame : undefined} />
      ) : null}
      {selectedPoint && keySel && selectedInst && actions.setKeyframeEasing ? (
        <CurveEditor key={`${keySel.instId}:${keySel.key}:${selectedPoint.t}`}
          point={selectedPoint} disabled={disabled}
          onEasing={(easing) => actions.setKeyframeEasing?.(loc, selectedInst.id, keySel.key, selectedPoint.t, easing)} />
      ) : null}
    </>
  );

  /*
   * M3-6: the Look card's own preset picker. It reads the project's presets — the ones that carry a look of their
   * own — and calls the very same `savePreset`/`applyPreset` actions the chain's preset row calls, so a save is one
   * edit and one undo and no second history is written.
   */
  const lookPresets: LookPresets = {
    items: actions.getPresets().items
      .filter((preset) => preset.effects.some((entry) => entry.effectId === EFFECT_IDS.lookCreative))
      .map((preset) => ({ id: preset.id, name: preset.name })),
    onSave: (name: string) => actions.savePreset(loc, name),
    onApply: (presetId: string) => actions.applyPreset(loc, presetId),
  };

  const cardOf = (inst: EffectInstance, index: number) => {
    const keyframe = keyframeAt(inst);
    /* the card the dock and the curve belong to, marked so the row itself says which effect is being shaped */
    const selected = keySel?.instId === inst.id;
    return (
    <EffectCard key={inst.id} inst={inst} index={index}
      expanded={expanded.includes(inst.id)}
      disabled={disabled}
      selected={selected}
      {...(keyframe ? { keyframes: keyframe } : {})}
      {...(selected ? { footer: keyframeArea } : {})}
      {...(inst.effectId === EFFECT_IDS.lookCreative ? { lookPresets } : {})}
      onExpand={() => setExpanded((list) => withExpanded(list, inst.id, !list.includes(inst.id)))}
      onToggle={() => commitStructure(() => actions.toggleEffect(loc, inst.id))}
      onReset={() => commitStructure(() => actions.resetEffect(loc, [inst.id]))}
      onRemove={() => commitStructure(() => actions.removeEffect(loc, inst.id))}
      onRename={(label) => commitStructure(() => {
        const next = setLabel(chain, inst.id, label);
        if (next !== chain) actions.commitChain(loc, next, 'effects.step.rename');
      })}
      onDragStart={(from) => { dragFrom.current = from; }}
      onDrop={(to) => {
        const from = dragFrom.current;
        dragFrom.current = null;
        if (from != null && from !== to) commitStructure(() => actions.reorderEffects(loc, from, to));
      }}
      onParamPreview={(patch) => previewParam(inst.id, patch)}
      onParamCommit={(patch) => commitParam(inst.id, patch)}
      {...(inst.effectId === EFFECT_IDS.colorPrimary ? {
        /* M3-1: one screen pick writes both neutral parameters in the same chain edit, hence one undo step. */
        onWhiteBalance: (hex: string) => {
          const patch = whiteBalancePatchOf(hex);
          if (patch) commitParam(inst.id, patch);
        },
      } : {})}
    />
    );
  };

  /*
   * The effects chain, with a drop line before every card and one after the last (T03): an effect dragged out of the
   * catalogue and let go on a line is inserted exactly there. The motion panel is fixed items only, so it has none.
   */
  const slotOf = (index: number) => (
    <ChainSlot key={`slot-${index}`} index={index} loc={loc} kind={kind} disabled={disabled}
      actions={actions} onInserted={revealAdded} />
  );
  const chainBody: React.ReactNode[] = variant === 'motion' ? []
    : variant === 'effects'
      ? chain.effects.flatMap((inst, index) => [slotOf(index), cardOf(inst, index)])
      : chain.effects.map(cardOf);
  if (variant === 'effects') chainBody.push(slotOf(chain.effects.length));

  return (
    <Section id={section.id} title={t(section.title)} closedByDefault={variant === 'motion'}
      aside={variant === 'effects' && !disabled ? (
        <EffectCatalogPanel open={catalogOpen} onOpen={() => setCatalogOpen(true)} onClose={closeCatalog}
          anchor={catalogOpener}
          targetLoc={loc} kind={kind} actions={actions} onAdded={revealAdded} onHover={hoverEffect} disabled={disabled}
          transitions={transitions} />
      ) : undefined}>
      <div className="flex flex-col gap-1.5">
        {variant === 'effects' ? <EffectPresetRow loc={loc} actions={actions} disabled={disabled} /> : null}
        {fixedCards}
        {chainBody}
        {extra}
        {/*
          * The door that is always on screen: one dashed row at the foot of the stack, opened through the very catalogue
          * the title bar's `+` opens. A clip with no effects draws it too, so an empty chain always says what to do next.
          */}
        {variant === 'effects' && !disabled ? (
          <button type="button" data-fx-add-row="" aria-haspopup="dialog" aria-expanded={catalogOpen}
            onClick={(event) => openCatalogFromRow(event.currentTarget)}
            className="flex h-7 shrink-0 items-center justify-center gap-1 rounded-[6px] border border-dashed border-[var(--border)] text-[11px] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]">
            <Plus size={11} aria-hidden />
            <span className="truncate">{t('effects.add.label')}</span>
          </button>
        ) : null}
        {variant === 'effects' && !chain.effects.length ? (
          <p className="text-[11px] text-[var(--text-muted)]">{t('effects.panel.empty')}</p>
        ) : null}
        {variant !== 'effects' && !fixedCards.length ? (
          <p className="text-[11px] text-[var(--text-muted)]">{t('effects.panel.noFixed')}</p>
        ) : null}
      </div>
    </Section>
  );
}

/**
 * The insertion line between two cards. It is 8 px of nothing until an effect from the catalogue is held over it: then
 * it lights up and says what letting go does. A drop is measured again with `canAddEffectTo` (the same rule the
 * catalogue lists by) and written as one `addEffectAt`, so it is one edit and one undo; a line that would refuse the
 * effect never calls `preventDefault`, so no drop event arrives and nothing is written.
 */
function ChainSlot({
  index, loc, kind, disabled, actions, onInserted,
}: {
  index: number;
  loc: string;
  kind: MediaKind;
  disabled: boolean;
  actions: FxPanelActions;
  /** The instance id that was made, so the panel opens that very card. */
  onInserted: (preId: string) => void;
}) {
  const t = useT();
  const [over, setOver] = React.useState<'ok' | 'invalid' | null>(null);

  /*
   * Two independent reasons a line can refuse, and both are worth showing rather than swallowing:
   *
   * 1. `canAddEffectTo` says this effect is not made for this medium. With today's ten builtins every effect is
   *    video/image/page, so a clip whose catalogue has nothing to drag cannot reach this — but the moment an effect is
   *    added that excludes a kind, the line is the thing that explains it.
   * 2. `addEffectAt` is not wired. Then every line refuses, which is how a broken integration looks instead of a chain
   *    that silently swallows drops.
   *
   * Deleting the invalid state as unreachable would take away the only answer the user gets in either case.
   */
  const allowed = (effectId: string): boolean => (
    !disabled && typeof actions.addEffectAt === 'function' && canAddEffectTo(effectId, kind)
  );

  return (
    <div
      data-fx-slot={index}
      data-fx-slot-state={over ?? undefined}
      aria-hidden
      /* 8 px tall, but the −4 px margins give it no extra height: the chain keeps the gap it had, and the line in the
         middle of that gap is a comfortable target */
      className="relative -my-1 h-2 shrink-0 rounded-[6px]"
      style={over === 'ok' ? { background: 'var(--accent)', opacity: 0.5 }
        : over === 'invalid' ? { background: 'var(--err)', opacity: 0.45 } : undefined}
      onDragOver={(event: React.DragEvent<HTMLDivElement>) => {
        if (!acceptsEffectDrag(event.dataTransfer)) return;
        /* an effect drag is not a card being reordered: the card's own handlers must not see it */
        event.stopPropagation();
        const effectId = peekEffectDrag()?.effectId ?? '';
        const ok = allowed(effectId);
        setOver(ok ? 'ok' : 'invalid');
        if (!ok) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(event: React.DragEvent<HTMLDivElement>) => {
        /* the line's own label is inside it: crossing it is not leaving */
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setOver(null);
      }}
      onDrop={(event: React.DragEvent<HTMLDivElement>) => {
        if (!acceptsEffectDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(null);
        const payload = readEffectDrag(event.dataTransfer);
        clearEffectDrag();
        if (!payload || !allowed(payload.effectId)) return;
        const preId = newInstanceId(payload.effectId);
        actions.addEffectAt?.(loc, payload.effectId, index, preId);
        onInserted(preId);
      }}
    >
      {over === 'ok' ? (
        <span className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-[6px] bg-[var(--bg-panel)] px-1 text-[10px] text-[var(--accent)] shadow-sm">
          {t('effects.catalog.drop.chain')}
        </span>
      ) : over === 'invalid' ? (
        /* R5: a line that would refuse says why, as the timeline's forbidden chip does — the red alone is not an answer */
        <span data-fx-drop-note=""
          className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-[6px] bg-[var(--bg-panel)] px-1 text-[10px] text-[var(--err)] shadow-sm">
          {t('effects.catalog.drop.invalid')}
        </span>
      ) : null}
    </div>
  );
}

/** Defaults for a fixed item's Reset button come from the same table as its schema. */
function defaultFor(id: string, key: string): EffectParamValue {
  return defaultOf(id, key) ?? 0;
}
