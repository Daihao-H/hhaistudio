import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { en } from '../i18n/en.ts';
import { zhCN } from '../i18n/zh-CN.ts';
import { es } from '../i18n/es.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';

const tables = { en, 'zh-CN': zhCN, es, ja, ko } as const;

function lookup(table: unknown, path: string): unknown {
  let cur: unknown = table;
  for (const part of path.split('.')) {
    if (!cur || typeof cur !== 'object' || !(part in (cur as Record<string, unknown>))) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function placeholders(s: string): string[] {
  return [...s.matchAll(/\{[a-z]+\}/g)].map((m) => m[0]).sort();
}

const panelSrc = readFileSync(new URL('../components/library/audio/DubScriptPanel.tsx', import.meta.url), 'utf8');
const projectViewSrc = readFileSync(new URL('../components/ProjectView.tsx', import.meta.url), 'utf8');

function literalDubKeys(src: string): string[] {
  const keys = new Set<string>();
  for (const m of src.matchAll(/t\(\s*['"`]dubScript\.([A-Za-z]+)['"`]\s*\)/g)) keys.add(`dubScript.${m[1]}`);
  return [...keys];
}

test('all five languages provide audioWork.source.script and every dubScript key used by the UI, with matching placeholders', () => {
  const used = new Set([...literalDubKeys(panelSrc), ...literalDubKeys(projectViewSrc), 'dubScript.labelFormat', 'dubScript.stepPlace']);
  assert.ok(used.size >= 45, `sanity: extracted keys, got ${used.size}`);

  for (const [lang, table] of Object.entries(tables)) {
    assert.equal(typeof lookup(table, 'audioWork.source.script'), 'string', `${lang} audioWork.source.script`);
    assert.ok((lookup(table, 'audioWork.source.script') as string).length > 0, `${lang} audioWork.source.script non-empty`);
    for (const key of used) {
      const value = lookup(table, key);
      assert.equal(typeof value, 'string', `${lang} missing string ${key}`);
      assert.ok((value as string).length > 0, `${lang} empty string ${key}`);
      const enVal = lookup(en, key) as string;
      assert.deepEqual(placeholders(value as string), placeholders(enVal), `${lang} placeholder mismatch on ${key}`);
    }
    for (const st of ['queued', 'running', 'done', 'failed', 'cancelled']) {
      assert.equal(typeof lookup(table, `dubScript.status.${st}`), 'string', `${lang} status.${st}`);
    }
  }
});

test('DubScriptPanel uses no undeclared status words or dynamic t keys outside verified patterns', () => {
  const dynamic = [...panelSrc.matchAll(/\bt\(\s*`([^`$]+)\$\{([^`]+)\}`/g)].map((m) => m[1]);
  for (const prefix of dynamic) {
    assert.equal(prefix, 'dubScript.status.', `unexpected dynamic t template prefix: ${prefix}`);
  }
});

test('multi-speaker script tab is wired through AudioWorkbench, LibraryDrawer and ProjectView', () => {
  const workbenchSrc = readFileSync(new URL('../components/library/audio/AudioWorkbench.tsx', import.meta.url), 'utf8');
  const drawerSrc = readFileSync(new URL('../components/library/LibraryDrawer.tsx', import.meta.url), 'utf8');

  assert.match(workbenchSrc, /domain === 'tts' \? \['make', 'script', 'shelf'\]/);
  assert.match(workbenchSrc, /source === 'script' && domain === 'tts'/);
  assert.match(workbenchSrc, /<DubScriptPanel/);
  assert.match(workbenchSrc, /onPlaceScript=\{onPlaceScript\}/);

  assert.match(drawerSrc, /onPlaceScript=\{onDubScriptPlace\}/);
  assert.match(projectViewSrc, /onDubScriptPlace=\{placeDubScript\}/);
  assert.match(projectViewSrc, /buildDubScriptPlaceOps\(editModel\(\), input\)/);
  assert.match(projectViewSrc, /edit\(plan\.ops, 'dubScript\.stepPlace'\)/);
});
