// 找出被当成正文印出来的源码注释：JSX 里的 JsxText 节点中含「/*」或「*/」的，就是漏了花括号的那种。
const ts = require('typescript');
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
const bad = [];
function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const at = path.join(dir, name);
    const st = fs.statSync(at);
    if (st.isDirectory()) { if (name !== 'node_modules') walk(at); continue; }
    if (!/\.(tsx)$/.test(name)) continue;
    const text = fs.readFileSync(at, 'utf8');
    const sf = ts.createSourceFile(at, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    (function visit(node) {
      if (node.kind === ts.SyntaxKind.JsxText) {
        const raw = node.getText(sf);
        if (raw.includes('/*') || raw.includes('*/')) {
          const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          bad.push(`${at}:${pos.line + 1}  ${raw.trim().slice(0, 60)}`);
        }
      }
      ts.forEachChild(node, visit);
    })(sf);
  }
}
walk(root);
if (!bad.length) console.log('no comment text rendered as JSX');
else { console.log(bad.join('\n')); process.exitCode = 1; }
