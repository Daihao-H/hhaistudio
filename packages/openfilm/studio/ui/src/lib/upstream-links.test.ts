import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UPSTREAM_ACCOUNTS, UPSTREAM_HOSTS, UPSTREAM_SHARED, isUpstreamAddress, isUpstreamUrl, safeBrandUrl, safeExternalUrl } from './upstream-links.ts';

/* 上游目录带来的数据里带着上游自己的地址。口径 v7：这些地址在界面上不渲染。
   这里断言的是判定依据本身：什么算上游、什么不算、什么根本不是地址。 */

test('the addresses of upstream are never drawn', () => {
  assert.equal(safeExternalUrl('https://openfilm.dev'), null);
  assert.equal(safeExternalUrl('https://openfilm.dev/account'), null);
  assert.equal(safeExternalUrl('https://openfilm.dev/zh/docs/quickstart/'), null);
  assert.equal(safeExternalUrl('https://api.openfilm.dev/v1/agent/models'), null, 'its subdomains are its too');
  assert.equal(safeExternalUrl('https://OPENFILM.DEV/account'), null, 'the host is compared without regard to case');
  assert.equal(safeExternalUrl('https://openfilm.dev:8443/x'), null, 'the port does not make it another host');
  assert.equal(safeExternalUrl('https://user@openfilm.dev/x'), null);
  assert.equal(safeExternalUrl('https://github.com/openfilm/openfilm'), null, 'its repository is its too');
  assert.equal(safeExternalUrl('https://github.com/openfilm'), null);
  assert.equal(safeExternalUrl('https://github.com/openfilm/openfilm/releases'), null);
});

test('the addresses of anyone else are drawn', () => {
  assert.equal(safeExternalUrl('https://github.com/someone/skill'), 'https://github.com/someone/skill');
  assert.equal(safeExternalUrl('https://huggingface.co/audio-cpp/audio.cpp-gguf'), 'https://huggingface.co/audio-cpp/audio.cpp-gguf');
  assert.equal(safeExternalUrl('https://github.com/openfilm-extra/x'), 'https://github.com/openfilm-extra/x', 'the account is compared as a whole segment');
  assert.equal(safeExternalUrl('https://openfilm.dev.evil.example/x'), 'https://openfilm.dev.evil.example/x', 'that host is not its host');
  assert.equal(safeExternalUrl('http://example.com/x'), 'http://example.com/x');
});

test('what is not an address is not drawn', () => {
  assert.equal(safeExternalUrl(undefined), null);
  assert.equal(safeExternalUrl(null), null);
  assert.equal(safeExternalUrl(42), null);
  assert.equal(safeExternalUrl(''), null);
  assert.equal(safeExternalUrl('   '), null);
  assert.equal(safeExternalUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalUrl('mailto:someone@example.com'), null);
  assert.equal(safeExternalUrl('file:///c:/windows'), null);
  assert.equal(safeExternalUrl('/relative/path'), null);
  assert.equal(safeExternalUrl('//example.com/x'), null);
});

test('upstream is told from anyone else by the same rule every time', () => {
  assert.equal(isUpstreamUrl('https://openfilm.dev/account'), true);
  assert.equal(isUpstreamUrl('https://github.com/openfilm/openfilm'), true);
  assert.equal(isUpstreamUrl('https://github.com/someone/skill'), false);
  assert.equal(isUpstreamUrl('https://example.com'), false);
  assert.equal(isUpstreamUrl('not an address'), false);
});

test('the list of what is not drawn is one place, and it holds only upstream', () => {
  assert.deepEqual([...UPSTREAM_HOSTS], ['openfilm.dev']);
  assert.deepEqual(UPSTREAM_ACCOUNTS.map((acc) => `${acc.host}/${acc.account}`), ['github.com/openfilm']);
  assert.deepEqual(UPSTREAM_SHARED.map((one) => `${one.host}${one.path}`), ['discord.gg/dgk4MtNWFZ']);
});

test('an address of upstream on a shared host is voided where it is ours, and left alone where it is theirs', () => {
  const invite = 'https://discord.gg/dgk4MtNWFZ';
  /* 共享主机：别人的邀请不归我们管，按目录数据带来的链接照常画 */
  assert.equal(safeExternalUrl(invite), invite, 'a shared host is not an upstream host');
  assert.equal(isUpstreamUrl(invite), false, 'that host is not upstream\'s own');
  /* 但我们自己的配置里不该有上游的邀请：那一处地址作废 */
  assert.equal(isUpstreamAddress(invite), true);
  assert.equal(safeBrandUrl(invite), null);
  /* 同主机上别人的邀请不受影响 */
  assert.equal(safeBrandUrl('https://discord.gg/someoneelse'), 'https://discord.gg/someoneelse');
});
