/** The animation's progress a preview draws from: the spec's own functions, and the count each kind takes. */
export { applyChartEasing, chartAnimationProgress, chartAnimationTotalMs } from '../../../../../src/chart-spec.mjs';
import { chartItemCount, type ChartSpec } from './types.ts';

/** How many elements take part in a chart's animation (its categories, series or segments, by kind). */
export const animationCountOf = (spec: ChartSpec): number => chartItemCount(spec);
