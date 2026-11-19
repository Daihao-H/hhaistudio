/**
 * QA 工具：解析 app.asar，逐文件扫描端口字面量（发行包审计用）。
 *
 * 为什么不用现成工具：仓库无 @electron/asar，本机也无独立 asar 包；
 * asar 格式简单（Pickle 头 + JSON 目录 + 连续文件数据），自己解析更可控。
 *
 * 为什么留在这里（而不是 tmp\）：tmp\ 会被定期清空，**证据不能放在会被清掉的目录**。
 *
 * 用法：node qa\stage1\scan-asar-ports.mjs <app.asar 路径> [端口1,端口2,...]
 * 输出：每个命中端口的逐处上下文（便于区分真实代码与哈希 / 数值误命中）。
 */
import fs from 'node:fs';

const asarPath = process.argv[2];
const ports = (process.argv[3] || '4747,4748,4757,4767,4777').split(',').map((s) => s.trim());
if (!asarPath || !fs.existsSync(asarPath)) {
  console.error('用法: node scan-asar-ports.mjs <app.asar> [ports]');
  process.exit(1);
}

const buf = fs.readFileSync(asarPath);
const headerSize = buf.readUInt32LE(4);
const jsonSize = buf.readUInt32LE(12);
const header = JSON.parse(buf.slice(16, 16 + jsonSize).toString('utf8'));
const dataStart = 8 + headerSize;

function walk(node, prefix, out) {
  if (!node.files) return;
  for (const [name, entry] of Object.entries(node.files)) {
    const p = prefix ? `${prefix}/${name}` : name;
    if (entry.files) walk(entry, p, out);
    else out.push({ path: p, size: entry.size, offset: entry.offset, unpacked: !!entry.unpacked });
  }
}

const files = [];
walk(header, '', files);
console.log(`asar files: ${files.length}（unpacked ${files.filter((f) => f.unpacked).length} 个不在本文件内，需另扫 app.asar.unpacked）`);

const NEEDLES = ports;
const hits = [];
let binarySkipped = 0;

for (const f of files) {
  if (f.unpacked) continue;
  let content;
  try {
    content = buf.slice(dataStart + Number(f.offset), dataStart + Number(f.offset) + f.size);
  } catch {
    continue;
  }
  const text = content.toString('utf8');
  let printable = 0;
  const sampleLen = Math.min(text.length, 2000);
  for (let i = 0; i < sampleLen; i++) {
    const c = text.charCodeAt(i);
    if (c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127) || c > 159) printable++;
  }
  if (sampleLen > 0 && printable / sampleLen < 0.85) { binarySkipped++; continue; }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const n of NEEDLES) {
      if (lines[i].includes(n)) {
        hits.push({ path: f.path, line: i + 1, needle: n, text: lines[i].trim().slice(0, 180) });
      }
    }
  }
}

console.log(`binary files skipped: ${binarySkipped}`);
console.log(`hits: ${hits.length}\n`);

const byPath = new Map();
for (const h of hits) {
  if (!byPath.has(h.path)) byPath.set(h.path, []);
  byPath.get(h.path).push(h);
}
for (const [p, hs] of byPath) {
  console.log(`### ${p}  (${hs.length})`);
  for (const h of hs.slice(0, 12)) console.log(`  L${h.line} [${h.needle}] ${h.text}`);
  if (hs.length > 12) console.log(`  ... +${hs.length - 12} more`);
}
