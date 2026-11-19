import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND, brandLinksOf } from './brand-links.ts';
import { PROVIDER_SITES } from './providers.ts';
import { CREATOR_CHANNELS, creatorChannels } from './product-links.ts';
import { UPSTREAM_ACCOUNTS, UPSTREAM_HOSTS, UPSTREAM_SHARED } from './upstream-links.ts';

/* The brand's own addresses come from the product configuration (product.json `links`), not from here: with no
   configuration there is no address of our own, so there is no link either. What is asserted here is that the values
   come from the configuration, and that an absent or broken configuration leaves nothing behind. */

/* The addresses of upstream are taken from the list itself (upstream-links.ts), so that no address of upstream is
   written out in this file: the gate scans the sources for them. */
const upstreamHost = UPSTREAM_HOSTS[0]!;
const upstreamRepo = `${UPSTREAM_ACCOUNTS[0]!.host}/${UPSTREAM_ACCOUNTS[0]!.account}`;
const upstreamInvite = `${UPSTREAM_SHARED[0]!.host}${UPSTREAM_SHARED[0]!.path}`;

test('the addresses come from the configuration, each on its own', () => {
  const links = brandLinksOf({
    site: 'studio.example.com',
    account: 'https://studio.example.com/billing',
    docs: 'https://docs.example.com/',
    changelog: 'https://studio.example.com/releases',
    contributing: 'https://studio.example.com/contributing',
    community: { discordZh: 'https://chat.example.com/zh', discordEn: 'https://chat.example.com/en', discussions: 'https://forum.example.com/' },
    creator: { handle: 'studio', rednote: 'https://rednote.example.com/u/1', bilibili: 'https://bilibili.example.com/1', douyin: 'https://douyin.example.com/u/1' },
  });
  assert.equal(links.site, 'studio.example.com');
  assert.equal(links.siteUrl, 'https://studio.example.com');
  assert.equal(links.accountUrl, 'https://studio.example.com/billing');
  assert.equal(links.docsUrl, 'https://docs.example.com/');
  assert.equal(links.changelogUrl, 'https://studio.example.com/releases');
  assert.equal(links.contributingUrl, 'https://studio.example.com/contributing');
  assert.equal(links.community.discordZh, 'https://chat.example.com/zh');
  assert.equal(links.community.discordEn, 'https://chat.example.com/en');
  assert.equal(links.community.discussions, 'https://forum.example.com/');
  assert.equal(links.creator.handle, 'studio');
  assert.deepEqual(links.creator.channels.map((channel) => channel.id), ['rednote', 'bilibili', 'douyin', 'instagram', 'youtube']);
  /* 没有写主页的两个国际平台，按账号名拼出来 */
  assert.equal(links.creator.channels.find((channel) => channel.id === 'instagram')?.href, 'https://www.instagram.com/studio/');
  assert.equal(links.creator.channels.find((channel) => channel.id === 'youtube')?.href, 'https://www.youtube.com/@studio');
});

test('no configuration means no address of our own: nothing to link to, nothing to draw', () => {
  const links = brandLinksOf({});
  assert.equal(links.site, null);
  assert.equal(links.siteUrl, null);
  assert.equal(links.accountUrl, null, 'the account entry is ours alone; without our own site there is none');
  assert.equal(links.docsUrl, null);
  assert.equal(links.changelogUrl, null, 'without one there is no changelog entry to draw');
  assert.equal(links.contributingUrl, null);
  assert.deepEqual(links.community, { discordZh: null, discordEn: null, discussions: null });
  assert.deepEqual(links.creator, { handle: null, channels: [] });
});

test('a broken configuration is no configuration: it never reaches the interface', () => {
  const links = brandLinksOf({ site: 'not a host', account: 'javascript:alert(1)', changelog: 42, community: 'nope', creator: { handle: 'two words' } });
  assert.equal(links.site, null);
  assert.equal(links.accountUrl, null);
  assert.equal(links.changelogUrl, null);
  assert.equal(links.community.discordZh, null);
  assert.equal(links.creator.handle, null);
  assert.deepEqual(links.creator.channels, []);
});

test('without a configuration the app has no brand link at all', () => {
  /* the build has no configuration (node --test, or a build before the domain is known) */
  assert.equal(BRAND.changelogUrl, null);
  assert.equal(BRAND.siteUrl, null);
  assert.equal(BRAND.accountUrl, null);
  assert.deepEqual(CREATOR_CHANNELS, [], 'no creator channels without a configuration');
});

test('the service of ours has no website of its own in the constants', () => {
  assert.equal(PROVIDER_SITES.openfilm, undefined, 'no address of our own for it yet');
  assert.equal(PROVIDER_SITES.openai, 'openai.com', 'the other services keep their own addresses');
});

test('the creator channels are filtered by language, whichever set they are', () => {
  const channels = [
    { id: 'rednote', href: 'https://example.com/rednote' },
    { id: 'bilibili', href: 'https://example.com/bilibili' },
    { id: 'douyin', href: 'https://example.com/douyin' },
    { id: 'instagram', href: 'https://example.com/instagram' },
    { id: 'youtube', href: 'https://example.com/youtube' },
  ];
  assert.deepEqual(creatorChannels('zh-CN', channels).map((channel) => channel.id), ['rednote', 'bilibili', 'douyin', 'instagram', 'youtube']);
  assert.deepEqual(creatorChannels('en', channels).map((channel) => channel.id), ['instagram', 'youtube']);
});

test('an address of upstream written in the configuration is no address of ours', () => {
  /* the site is upstream's own host: there is no site of ours at all */
  const site = brandLinksOf({ site: upstreamHost });
  assert.equal(site.site, null);
  assert.equal(site.siteUrl, null);
  /* its subdomain is its too */
  assert.equal(brandLinksOf({ site: `www.${upstreamHost}` }).siteUrl, null);
  /* the changelog points at upstream's repository: voided */
  assert.equal(brandLinksOf({ site: 'studio.example.com', changelog: `https://${upstreamRepo}/releases` }).changelogUrl, null);
  /* the account entry points upstream: voided, and our own /account stands in */
  assert.equal(brandLinksOf({ site: 'studio.example.com', account: `https://${upstreamHost}/account` }).accountUrl, 'https://studio.example.com/account');
  /* the community entry is upstream's own invite: voided */
  assert.equal(brandLinksOf({ site: 'studio.example.com', community: { discordZh: `https://${upstreamInvite}` } }).community.discordZh, null);
});

test('our own addresses are left alone', () => {
  const links = brandLinksOf({
    site: 'studio.example.com',
    changelog: 'https://studio.example.com/releases',
    community: { discordZh: 'https://chat.example.com/zh' },
  });
  assert.equal(links.siteUrl, 'https://studio.example.com');
  assert.equal(links.changelogUrl, 'https://studio.example.com/releases');
  assert.equal(links.community.discordZh, 'https://chat.example.com/zh');
});
