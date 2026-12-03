/**
 * The few shapes the SFX drawer's pure helpers share: one asset of the local library, the analysis the server keeps
 * of it (duration, rate, waveform peaks, fingerprint), and the ways the list can be ordered.
 *
 * Only what those helpers read — not the studio's whole project model.
 */

/** What a library asset is: the drawer only ever lists sound, but the shape carries the rest for a shared list. */
export type AssetKind = 'audio' | 'video' | 'image' | 'other'

/** One asset of the local library: the server knows where it is on disk, we record how the person filed it. */
export interface Asset {
  id: string
  name: string
  path: string
  kind: AssetKind
  /** seconds */
  duration: number
  /** everything the importer and the person wrote about it (folders, tags, Eagle fields, BWF/iXML, star) */
  meta: Record<string, unknown> | null
  /** ISO 8601 UTC, used as the tie-breaker of "just imported first" */
  createdAt: string
  /** UCS category id (taxonomy cat_id, e.g. 'AIRBlow'); '' or missing = uncategorized */
  ucsCatId?: string
  /** bytes on disk; missing (old libraries, test fixtures) counts as 0 */
  size?: number
}

/** Asset list order. star = Eagle rating (unrated counts 0), size = bytes, ucs = taxonomy tree order
 * lastUsed = 最近用过（meta.lastUsedAt），loudness = 响度（RMS） */
export type LibrarySort = 'name' | 'duration' | 'createdAt' | 'star' | 'size' | 'ucs' | 'lastUsed' | 'loudness'

/** What the server measured in the background for one asset. */
export interface AssetAnalysis {
  assetId: string
  duration: number
  sampleRate: number
  channels: number
  /** normalized waveform envelope, 0~1 */
  peaks: number[]
  rms: number
  /** where the loudest moment is, in seconds: used to line an asset up with a cut */
  peakOffset: number
  /** fixed-length fingerprint, for "find similar sounding assets" (cosine) */
  embedding?: number[]
  /** 512-dimension description vector, for "find similarly described assets" — kept beside the fingerprint */
  clapEmbedding?: number[]
  analyzedAt: string
}
