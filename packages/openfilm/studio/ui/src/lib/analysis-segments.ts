type Line = {startMs:number;endMs:number;text:string};

/** Cuts and VTT cues use source time. Only seek positions use the film clock. */
export function segments(times:number[], lines:Line[], originMs:number, speed:number) {
  const rows = times.slice(0,-1).map((at,i)=>({
    index:i+1, at, to:times[i+1], ms:Math.round(originMs+(at-times[0])*1000/speed), words:[] as string[],
  }));
  let first=0;
  for (const line of [...lines].sort((a,b)=>a.startMs-b.startMs)) {
    if (line.endMs<=line.startMs) continue;
    while (first<rows.length && Math.round(rows[first].to*1000)<=line.startMs) first++;
    for (let i=first;i<rows.length && Math.round(rows[i].at*1000)<line.endMs;i++) {
      rows[i].words.push(line.text.trim());
    }
  }
  return rows.map(({words,...row})=>({...row,text:words.join(' ')}));
}

export function csvDialogue(text:string) {
  const flat=text.replace(/\s+/g,' ').trim();
  return '"' + (/^[=+@-]/.test(flat) ? "'" : '') + flat.replaceAll('"','""') + '"';
}
