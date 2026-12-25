/** 从 spec reporter 日志里取每个用例的耗时，用来给拆分做均衡（按真实秒数分箱，不是按用例个数）。 */
import { readFileSync } from 'node:fs';

const log = readFileSync(process.argv[2], 'utf8').split('\n').map((line) => line.replace(/\r$/, ''));
const rows = [];
for (const line of log) {
  const hit = /^\S*\s*(.+?) \((\d+(?:\.\d+)?)ms\)$/.exec(line);
  if (hit) rows.push({ name: hit[1].trim(), ms: Number(hit[2]) });
}
const total = rows.reduce((sum, row) => sum + row.ms, 0);
console.log(`用例 ${rows.length} 个，合计 ${(total / 1000).toFixed(1)} s`);
const bins = Number(process.argv[3] ?? 2);
const packed = Array.from({ length: bins }, () => ({ ms: 0, rows: [] }));
for (const row of [...rows].sort((a, b) => b.ms - a.ms)) {
  const bin = packed.reduce((least, one) => (one.ms < least.ms ? one : least));
  bin.ms += row.ms;
  bin.rows.push(row);
}
packed.forEach((bin, at) => {
  console.log(`\n箱 ${at + 1}: ${(bin.ms / 1000).toFixed(1)} s / ${bin.rows.length} 个`);
  for (const row of bin.rows.sort((a, b) => b.ms - a.ms)) console.log(`  ${(row.ms / 1000).toFixed(1)}s  ${row.name}`);
});
