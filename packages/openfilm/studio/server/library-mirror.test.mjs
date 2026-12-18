import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mirroredWeight } from './library.mjs';

/* 模型的默认取源（2026-12-18）：随包分发的 Whisper 是 transformers.js 的 ONNX 版本，文件与 onnx-community 的
   仓库一一对应，所以按仓库名从国内镜像取；huggingface.co 直连在这台机器上超时，不能作为默认源。
   这里钉住两件事：映射对得上，且不猜库里没有的地址。 */

test('a whisper weight is fetched from the domestic mirror, under its own repository name', () => {
  assert.equal(
    mirroredWeight('models/whisper-large-v3-turbo/onnx/encoder_model_quantized.onnx'),
    'https://hf-mirror.com/onnx-community/whisper-large-v3-turbo/resolve/main/onnx/encoder_model_quantized.onnx',
  );
  assert.equal(
    mirroredWeight('models/whisper-small/config.json'),
    'https://hf-mirror.com/onnx-community/whisper-small/resolve/main/config.json',
  );
});

test('nothing else is guessed from the mirror: the runtime files ship with the package', () => {
  assert.equal(mirroredWeight('models/onnxruntime-web-1.31.1/ort.wasm.min.mjs'), null);
  assert.equal(mirroredWeight('models/transformers-4.3.2/transformers.min.js'), null);
  assert.equal(mirroredWeight('audio/sfx/boom.m4a'), null);
  assert.equal(mirroredWeight('models/birefnet-lite/model.onnx'), null);
});
