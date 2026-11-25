import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageText, type StageTextKey } from './stage-window-text.ts';

test('every Stage drag, dock and window control has copy in all five languages', () => {
  const keys: StageTextKey[] = ['dragHandle', 'releaseToDock', 'dock', 'minimize', 'close', 'openInWindowHint'];
  for (const language of ['zh-CN', 'en', 'ja', 'ko', 'es'] as const) {
    for (const key of keys) assert.ok(stageText(language, key)?.trim(), `${language}: ${key}`);
  }
});
