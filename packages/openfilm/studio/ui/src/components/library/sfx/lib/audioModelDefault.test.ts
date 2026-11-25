import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { preferredAudioModel } from './audioModelDefault.ts'

describe('preferredAudioModel', () => {
  it('音乐同时有 ace_step 与 yue2 时先落在 ace_step（它尊重请求的秒数）', () => {
    assert.equal(preferredAudioModel('music', ['yue2-3b-q8_0', 'ace-step-1.5-turbo']), 'ace-step-1.5-turbo')
  })

  it('文件夹里扫到的 ace_step 权重名同样认（下划线）', () => {
    assert.equal(preferredAudioModel('music', ['scan:yue2', 'scan:ace_step_v1.5']), 'scan:ace_step_v1.5')
  })

  it('只有 yue2 时仍用它，不凭空指向没装上的 ace_step', () => {
    assert.equal(preferredAudioModel('music', ['yue2-3b-q8_0']), 'yue2-3b-q8_0')
  })

  it('音效等其他类别先落在第一个，不挑 ace_step', () => {
    assert.equal(preferredAudioModel('sfx', ['stable-audio-3-small-sfx', 'ace-step-1.5-turbo']), 'stable-audio-3-small-sfx')
  })

  it('一个也没有时给空串，由调用方的兜底接手', () => {
    assert.equal(preferredAudioModel('music', []), '')
  })
})
