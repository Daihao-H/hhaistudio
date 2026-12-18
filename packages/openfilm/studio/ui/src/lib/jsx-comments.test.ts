/*
 * 源码注释漏了花括号就会被 JSX 当成正文：2026-12-17 时间轴顶上真的印出一整段中文注释（「AI 音效」那一处）。
 * 这个测试把 UI 里所有 .tsx 走一遍，JsxText 节点里出现 `/*` 或 `*&#47;` 就是又漏了。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    const at = path.join(dir, name);
    const stat = fs.statSync(at);
    if (stat.isDirectory()) {
      if (name !== 'node_modules') out.push(...tsxFiles(at));
      continue;
    }
    if (name.endsWith('.tsx')) out.push(at);
  }
  return out;
}

test('no source comment is rendered as JSX text', () => {
  const bad: string[] = [];
  for (const file of tsxFiles(root)) {
    const text = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if (node.kind === ts.SyntaxKind.JsxText) {
        const raw = node.getText(sf);
        if (raw.includes('/*') || raw.includes('*/')) {
          const at = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          bad.push(`${path.relative(root, file)}:${at.line + 1} ${raw.trim().slice(0, 60)}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  assert.deepEqual(bad, []);
});
