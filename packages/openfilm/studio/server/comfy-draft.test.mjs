// @ts-check
/**
 * 库内 ComfyUI 自带的 `extra_model_paths.yaml` **底稿**要跟着库根走（2026-12-27）。
 *
 * 那份底稿是「直接起 ComfyUI」或自定义节点读的，以前写死过 `F:/HMXK/...`：库搬盘、换到新电脑以后
 * 它就指向不存在的目录，模型看起来全"消失"。应用自己的生成走 studioHome 下那份（extraModelPaths），
 * 所以修法是「扫描时顺手把底稿按当前库根重写」。这里验的就是这个重写：写对、写完不重复写。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'hhai-draft-home-'));
process.env.OPENFILM_HOME = home;

const { refreshComfyDraft } = await import('./moss.mjs');

test('扫描刷新底稿：base_path 跟着当前库根，再扫一次不重复写', () => {
  const outer = mkdtempSync(join(tmpdir(), 'hhai-draft-'));
  const root = join(outer, 'HMXK');
  mkdirSync(join(root, 'image', 'diffusion_models'), { recursive: true });
  const comfy = join(root, 'runtime', 'comfyui', 'ComfyUI');
  mkdirSync(comfy, { recursive: true });
  const draft = join(comfy, 'extra_model_paths.yaml');
  /* 底稿先写成「旧盘符」的样子，模拟换机器后留下的死路径 */
  writeFileSync(draft, 'hhaistudio_image:\n  base_path: F:/HMXK/image\n');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ modelRoot: root }));

  try {
    const wrote = refreshComfyDraft(root);
    assert.ok(wrote.some((one) => one.toLowerCase() === draft.toLowerCase()), '库内底稿被重写');
    const text = readFileSync(draft, 'utf8');
    const base = root.replace(/\\/g, '/');
    assert.ok(text.includes(`base_path: ${base}/image`), '指向当前库根，不是写死的 F:/HMXK');
    assert.ok(text.startsWith('# HHAIStudio 生成'), '带一行「这是生成的文件」的头，人看得懂');
    assert.ok(!text.includes('hhaistudio_image:'), '旧的手写段已经不在了（整份按当前库根重生成）');
    assert.deepEqual(refreshComfyDraft(root), [], '第二遍内容一样，不再写盘');
  } finally { rmSync(outer, { recursive: true, force: true }); }
});

test('库内没有 ComfyUI 时什么都不写（不凭空造目录）', () => {
  const outer = mkdtempSync(join(tmpdir(), 'hhai-draft-'));
  const root = join(outer, 'HMXK');
  mkdirSync(join(root, 'image', 'diffusion_models'), { recursive: true });
  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ modelRoot: root }));
  try {
    assert.deepEqual(refreshComfyDraft(root), []);
    assert.equal(existsSync(join(root, 'runtime')), false);
    assert.deepEqual(refreshComfyDraft(''), [], '库根为空直接返回');
  } finally { rmSync(outer, { recursive: true, force: true }); }
});
