/**
 * 「3D 建模」的接线与文案：
 * - AI 功能页只有一个入口，点进去是「图片生 3D / 自动绑骨」两个页签；
 * - 上传、提交、取消、分阶段进度、只读预览、FBX/GLB 下载都在各自的组件里；
 * - 五套语言表都带 model3d 的每一句话，占位符一致，且不是英文占位。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../../i18n/en.ts';
import { es } from '../../i18n/es.ts';
import { ja } from '../../i18n/ja.ts';
import { ko } from '../../i18n/ko.ts';
import { zhCN } from '../../i18n/zh-CN.ts';
import { ERROR_CODES, errorKey, formatElapsed, stageKey } from '../../lib/model3d.ts';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const page = read('AIPage.tsx');
const section = read('model3d/Model3DSection.tsx');
const imagePanel = read('model3d/ImageTo3DPanel.tsx');
const rigPanel = read('model3d/AutoRigPanel.tsx');
const dropZone = read('model3d/ImageDropZone.tsx');
const sourcePicker = read('model3d/SourcePicker.tsx');
const viewer = read('model3d/ModelViewerCard.tsx');
const exports_ = read('model3d/ExportRow.tsx');
const progress = read('model3d/StageProgress.tsx');

const tables = { en, es, ja, ko, zhCN };

/** 一张语言表里所有字符串的路径 → 文案。 */
function leaves(value: unknown, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof value === 'string') out.set(prefix, value);
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      for (const [path, text] of leaves(inner, prefix ? `${prefix}.${key}` : key)) out.set(path, text);
    }
  }
  return out;
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((one) => one[1]).sort();

test('the AI page’s 3D tab opens the section', () => {
  assert.match(page, /<Model3DSection projectId=\{projectId\}/);
  assert.match(page, /media === '3d'/);
  /* the title bar's button is gone: 3D is a tab beside the three media ones */
  assert.doesNotMatch(page, /data-ai-model3d-entry/);
});

test('the section has the two tabs, the engine banner and both panels', () => {
  assert.match(section, /data-model3d-tab=\{one\}/);
  assert.match(section, /'image2mesh', 'autorig'/);
  assert.match(section, /data-model3d-engine-start=""/);
  assert.match(section, /<ImageTo3DPanel/);
  assert.match(section, /<AutoRigPanel/);
  assert.match(section, /api\.model3dTask/);
  assert.match(section, /api\.model3dCancelTask|api\.model3dStatus/);
});

test('the image tab uploads, submits, cancels and downloads the GLB', () => {
  assert.match(imagePanel, /api\.model3dUploadImage/);
  assert.match(imagePanel, /api\.model3dImage2Mesh/);
  assert.match(imagePanel, /api\.model3dCancelTask/);
  assert.match(imagePanel, /data-model3d-submit="image2mesh"/);
  assert.match(imagePanel, /data-model3d-download="glb"/);
  assert.match(imagePanel, /StageProgress/);
  assert.match(imagePanel, /ModelViewerCard/);
});

test('the rig tab takes the previous result or a local GLB and downloads both files', () => {
  assert.match(rigPanel, /api\.model3dAutoRig/);
  assert.match(rigPanel, /api\.model3dCancelTask/);
  assert.match(rigPanel, /kind: 'fromMesh'/);
  assert.match(rigPanel, /kind: 'local'/);
  assert.match(rigPanel, /data-model3d-submit="autorig"/);
  assert.match(rigPanel, /ExportRow/);
  assert.match(sourcePicker, /data-model3d-mesh-input=""/);
  assert.match(exports_, /download/);
});

test('the picture goes in by drop, paste or click, and the preview is read-only', () => {
  assert.match(dropZone, /onDrop=/);
  assert.match(dropZone, /onPaste=/);
  assert.match(dropZone, /accept="image\/png,image\/jpeg,image\/webp"/);
  assert.match(viewer, /import '@google\/model-viewer'/);
  assert.match(viewer, /camera-controls/);
  assert.match(viewer, /data-model3d-preview=/);
  assert.match(progress, /data-model3d-progress=/);
});

test('stage and error codes map to words every table carries', () => {
  const own = leaves(en);
  assert.equal(stageKey('image2mesh', 'bg_removal'), 'model3d.stage.bg_removal');
  assert.equal(stageKey('image2mesh', 'done'), 'model3d.stage.done');
  assert.equal(stageKey('autorig', 'skin'), 'model3d.stage.skin');
  assert.equal(errorKey('E_OOM'), 'model3d.err.E_OOM');
  assert.equal(errorKey('not-a-code'), 'model3d.err.unknown');
  for (const code of ERROR_CODES) assert.equal(typeof own.get(`model3d.err.${code}`), 'string', code);
  for (const stage of ['prepare', 'bg_removal', 'geometry', 'shape', 'remesh', 'uv', 'texture', 'export', 'weights', 'rig', 'skin', 'done']) {
    assert.equal(typeof own.get(`model3d.stage.${stage}`), 'string', stage);
  }
});

test('every table carries every 3D word, with the same placeholders', () => {
  const paths = [...leaves(en)].map(([path]) => path).filter((path) => path === 'model3d' || path.startsWith('model3d.'));
  assert.ok(paths.length > 60);
  for (const [name, table] of Object.entries(tables)) {
    const own = leaves(table);
    for (const path of paths) {
      const text = own.get(path);
      assert.equal(typeof text, 'string', `${name} has ${path}`);
      assert.deepEqual(placeholders(text!), placeholders(leaves(en).get(path)!), `${path} keeps its placeholders in ${name}`);
    }
  }
});

test('the other four tables are not left in English', () => {
  for (const [name, table] of Object.entries(tables)) {
    if (name === 'en') continue;
    const own = leaves(table);
    for (const path of ['model3d.title', 'model3d.submit', 'model3d.tab.autorig', 'model3d.engine.offline']) {
      assert.notEqual(own.get(path), leaves(en).get(path), `${name} says its own for ${path}`);
    }
  }
});

test('elapsed time reads as minutes and seconds', () => {
  assert.equal(formatElapsed(0), '0:00');
  assert.equal(formatElapsed(7000), '0:07');
  assert.equal(formatElapsed(83000), '1:23');
});
