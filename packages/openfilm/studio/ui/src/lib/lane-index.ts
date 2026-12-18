type Span = {id:string;startMs:number;endMs:number};

/** Query an overscanned lane in document order. Prefix maxima retain long overlapping clips. */
export function indexLane<T extends Span>(blocks:readonly T[]) {
  const positions = new Map(blocks.map((b,i)=>[b.id,i]));
  let end = -Infinity;
  const sorted = blocks.map((b,i)=>({b,i,max:0})).sort((a,b)=>a.b.startMs-b.b.startMs);
  for (const entry of sorted) entry.max=end=Math.max(end,entry.b.endMs);
  return (from:number,to:number,pinned:ReadonlySet<string>):readonly T[] => {
    if (from === -Infinity && to === Infinity) return blocks;
    const indices=new Set<number>();
    if (from<=to) {
      let lo=0,hi=sorted.length;
      while (lo<hi) {
        const mid=(lo+hi)>>>1;
        if(sorted[mid].max<from) lo=mid+1;
        else hi=mid;
      }
      for(let i=lo;i<sorted.length && sorted[i].b.startMs<=to;i++) {
        if(sorted[i].b.endMs>=from) indices.add(sorted[i].i);
      }
    }
    if (pinned.size>blocks.length) {
      for(let i=0;i<blocks.length;i++) if(pinned.has(blocks[i].id)) indices.add(i);
    } else for(const id of pinned) {
      const i=positions.get(id);
      if(i!==undefined) indices.add(i);
    }
    return [...indices].sort((a,b)=>a-b).map(i=>blocks[i]);
  };
}
