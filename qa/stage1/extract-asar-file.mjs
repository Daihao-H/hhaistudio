/**
 * QA 工具：从 app.asar 里取出指定文件（发行包审计用）。
 *
 * 留存在 qa\stage1\ 而不是 tmp\：tmp\ 会被定期清空，**证据不能放在会被清掉的目录**。
 *
 * 用法：node qa\stage1\extract-asar-file.mjs <app.asar> <输出目录> <包内相对路径...>
 * 例：  node qa\stage1\extract-asar-file.mjs win-unpacked\resources\app.asar .\out src\flavor.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const [asarPath, outDir, ...wanted] = process.argv.slice(2);
if (!asarPath || !outDir || wanted.length === 0) {
  console.error('用法: node extract-asar-file.mjs <app.asar> <输出目录> <包内相对路径...>');
  process.exit(1);
}

const buf = fs.readFileSync(asarPath);
const headerSize = buf.readUInt32LE(4);
const jsonSize = buf.readUInt32LE(12);
const header = JSON.parse(buf.slice(16, 16 + jsonSize).toString('utf8'));
const dataStart = 8 + headerSize;

function find(node, parts) {
  for (const part of parts) {
    if (!node.files || !node.files[part]) return null;
    node = node.files[part];
  }
  return node;
}

fs.mkdirSync(outDir, { recursive: true });
for (const raw of wanted) {
  // asar 内部一律用 '/' 分隔：把调用方给的 \ 也归一
  const w = raw.replace(/\\/g, '/');
  const entry = find(header, w.split('/'));
  if (!entry || entry.offset === undefined) {
    // unpacked 文件不在 asar 数据区里，要去 app.asar.unpacked 找
    const unpacked = path.join(path.dirname(asarPath), 'app.asar.unpacked', w);
    if (fs.existsSync(unpacked)) {
      const dest = path.join(outDir, w.replace(/\//g, '__'));
      fs.copyFileSync(unpacked, dest);
      console.log(`OK(unpacked) ${w} -> ${dest}`);
    } else {
      console.log(`MISS ${w}`);
    }
    continue;
  }
  const content = buf.slice(dataStart + Number(entry.offset), dataStart + Number(entry.offset) + entry.size);
  const dest = path.join(outDir, w.replace(/\//g, '__'));
  fs.writeFileSync(dest, content);
  console.log(`OK ${w} -> ${dest} (${entry.size} bytes)`);
}
