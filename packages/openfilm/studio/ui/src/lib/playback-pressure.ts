/** Each report is about one second. Ignore partial reports, cached renders and hidden tabs. */
export function playbackPressure() {
  let bad=0,good=0,level=0;
  return {
    reset() { bad=good=level=0; },
    sample(frames:number,late:number,ms:number,skip=false) {
      if (skip || !Number.isFinite(frames+late+ms) || frames<=0 || late<0 || ms<650 || ms>2200) {
        bad=good=0;
        return level;
      }
      const fraction=late/(frames+late);
      bad=fraction>=0.18 ? bad+1 : 0;
      good=fraction<=0.035 ? good+1 : 0;
      if (bad>=3 || good>=10) {
        level=Math.min(2,Math.max(0,level+(bad>=3 ? 1 : -1)));
        bad=good=0;
      }
      return level;
    },
  };
}
