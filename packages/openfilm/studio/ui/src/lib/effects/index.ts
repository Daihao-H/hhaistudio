/**
 * Public entry point for the FX subsystem. Importing it registers the builtin effects once; the state bridge and
 * components should import everything they need from here rather than from individual modules.
 */
import './builtins.ts';

export type {
  EffectParamValue, ParamKind, ParamSpec, Keyframe, KeyframeMap, EaseCurve, EffectInstance, EffectChain, MediaKind,
  FxFilterPart, FxStep, PreviewContext, PreviewAdapter, ExportStep, ExportAdapter, EffectCategory, EffectDef,
  FixedId, FxActions, EffectPreset, EffectPresetEntry, EffectPresets,
} from './model.ts';
export { FIXED_IDS, FX_SHARPEN_ID } from './model.ts';

export { EFFECT_IDS, DEFAULT_PARAMS, defaultsOf, defaultOf, hasDefaults } from './defaults.ts';
export {
  clampParam, normalizeParams, paramsForWrite, paramsWithDefaults,
  numberParam, stringParam, booleanParam, percentToFactor,
} from './params.ts';
export { migrate, normalizeChain, chainOf, chainToField, hasEffects, presetsOf, PRESET_VERSION } from './serialize.ts';
export type { PresetResolver, PresetApply } from './presets.ts';
export {
  newPresetId, readPresets, presetsCompatible, presetById, presetFromChain,
  savePreset, deletePreset, renamePreset, applyPreset,
} from './presets.ts';
export {
  EffectRegistry, effectRegistry, registerEffect, effectDefOf, effectsByCategory, addableEffectsOf,
  effectAppliesTo, unknownDefOf, isUnknownEffect,
} from './registry.ts';
export { registerBuiltins, sharpenPart, isFixedEffectId } from './builtins.ts';
export {
  newInstanceId, newInstance, add, insertAt, remove, toggle, reset, reorder, updateParam, setLabel,
  effectOf, withExpanded, emptyChain,
} from './chain.ts';
export type {
  SearchTextResolver, SearchEffectsOptions, CategoryBucket, CatalogUiState, CatalogGroup, CatalogGroupChoice,
  CatalogCollection, TransitionEntry, TransitionBucket, SearchTransitionsOptions, CatalogGroups,
} from './catalog.ts';
export {
  CATEGORY_ORDER, defaultCategoryKeyOf, searchEffects, groupByCategory, categoryCounts, canAddEffectTo,
  initialCatalogState, previewInstanceOf,
  TRANSITION_GROUP, CUT_TRANSITION_KINDS, binIdOf, transitionEntryIdOf, isTransitionEntryId, transitionEntriesOf,
  transitionBucketOf, searchTransitionEntries, groupCatalog,
} from './catalog.ts';
export type { EffectDragPayload, EffectDropTarget, TransitionDragPayload, CatalogDragPayload } from './catalog-drag.ts';
export {
  FX_EFFECT_DRAG_TYPE, FX_TRANSITION_DRAG_TYPE, encodeEffectDrag, decodeEffectDrag, setEffectDragData, peekEffectDrag,
  readEffectDrag, acceptsEffectDrag, clearEffectDrag,
  encodeTransitionDrag, decodeTransitionDrag, setTransitionDragData, peekTransitionDrag, readTransitionDrag,
  acceptsTransitionDrag, clearTransitionDrag, clearCatalogDrag, peekCatalogDrag, dropTargetAccepts, dropRefusalKeyOf,
} from './catalog-drag.ts';
export type { BinRef, CatalogBin } from './catalog-prefs.ts';
export {
  favoriteEffectIds, recentEffectIds, recordRecentEffect, toggleFavoriteEffect, subscribeCatalogPrefs,
  catalogBins, catalogBinOf, createCatalogBin, renameCatalogBin, deleteCatalogBin, binHasRef, addToCatalogBin,
  removeFromCatalogBin, toggleCatalogBinRef, sameRef, effectRef, transitionRef, refKindOfId, refOfId,
} from './catalog-prefs.ts';
export { fixedParamsOf, fixedEditsOf, nonDefaultFixedOf, isFixedId, isPropValue, gainOfDb, dbOfGain } from './fixed-mapping.ts';
export type { FxPreviewContext, FxPreviewPatch } from './preview-css.ts';
export { composeFxCss } from './preview-css.ts';
export type { CompareView, CompareClip } from './color-compare.ts';
export {
  COMPARE_VIEWS, otherCompareView, compareFrameMs, scopeFrameMs, composedLookOf, paintedLookOf,
} from './color-compare.ts';
export type { FxExportCapability, FxExportNote, FxEffectNote, FxExportPlan } from './export-map.ts';
export {
  noExportAdapter, cssBakedAdapter, exportAdapterOf, exportCapabilityOf, toExport, mapChainToExport,
  unsupportedNotesOf, notesAcross, exportFilterOf, exportPlanOf,
} from './export-map.ts';
export { hasFfmpegMapping, unsupportedReasonOf, ffmpegStepOf, ffmpegExport, UNSUPPORTED_REASONS } from './ffmpeg-map.ts';
export type { FxCssPatch, FxAnimation, FxAnimationStop } from './export-css.ts';
export { fxPatchOf, fxCssForFilm, fxAnimationsForFilm, clipMediaKind } from './export-css.ts';
export {
  animatableParams, keyframesOf, keyframeEntries, isKeyframeOff, hasKeyframes, chainHasKeyframes, valueAt, chainAt,
  setKeyframe, removeKeyframe, neighborKeyframes, shiftKeyframes, trimKeyframes, keyframeTimesOf,
  sourceTimeOf, filmTimeOf, localTimeOf, localSourceTimeOf, localSourceFilmTimeOf,
  setKeyframeInChain, removeKeyframeInChain, setParamAnimation, setParamAnimationInChain,
  clearKeyframes, clearKeyframesInChain,
  setEasing, setEasingInChain, curveOf, isLinearCurve, withInstance, easeAt, easeCss, bezierAt, EASE_CURVES,
} from './keyframes.ts';
export { CURVE_PRESETS, presetOf, curveOfPoint, withHandle, sampleCurve, curveCss } from './curve.ts';
export type { RgbTables, WheelParams, PrimaryParams, ColorPoints, HuePadPoint, HuePadValue } from './color-tables.ts';
export {
  CURVE_SAMPLES, WHEEL_GAIN, clamp01, clampRange, round, sampleInput, identityTable, isIdentity, lerpTables, tableAttr,
  hueTint, huePadValue, huePadPoint, wheelTables, primaryTables, primarySaturation, colorPointsOf,
} from './color-tables.ts';
export type { CurvePoint, CurvePoints } from './curves.ts';
export {
  IDENTITY_CURVE, isIdentityCurve, encodeCurve, decodeCurve, normalizeCurve, monotoneAt, curveTable, curvesTables,
} from './curves.ts';
export type { HslTarget, HslWeight, HslBucket, Rgb, HslSecondary, HslPickMode } from './hsl-select.ts';
export {
  HSL_BUCKETS, HSL_EPS, snapWeight, hslWeightOf, weightTable, hueBucketOf,
  hslSecondaryFrom, lumaWeightOf, secondaryWeightOf, mergedWeight, mergeSelection, selectionMaskOf,
  rampColorOf, selectionProfileOf,
} from './hsl-select.ts';
export { FX_HSL_MASK_ID, MASK_SAMPLES, maskRampColor, maskTableOf, hslMaskPart } from './hsl-mask.ts';
export type { LookParams, LookTint } from './look.ts';
export {
  LOOK_NEUTRAL_TINT, LOOK_TINT_GAIN, parseLookColor, isLookColor, lookAlphaOf, lookHsl, lookTintOf, lookStrengthOf,
  lookSaturation, lookContrast, lookTintBalances, lookTables, lookIsNeutral,
} from './look.ts';
export type { WhiteBalance } from './white-balance.ts';
export { whiteBalanceOf, whiteBalancePatchOf } from './white-balance.ts';
export type { VignetteParams } from './vignette.ts';
export {
  FX_VIGNETTE_ID, vignetteParamsOf, isLegacyVignette, vignetteShadowCss, vignettePart,
  roundnessFactor, featherStops,
} from './vignette.ts';
