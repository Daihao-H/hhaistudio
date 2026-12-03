import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SERVICE_VERBS, USE_VERBS, offered, providerOrder, type OwnProvider, type ProviderVerb, type ProvidersState } from './providers.ts';

const own = (id: string, name: string, verbs: ProviderVerb[], source: OwnProvider['source'] = null): OwnProvider =>
  ({ id, name, verbs, models: {}, keysUrl: '', pricingUrl: '', env: '', source, last4: null });
const state: ProvidersState = {
  providers: [own('openai', 'OpenAI', ['tts', 'image']), own('openrouter', 'OpenRouter', ['image', 'video']), own('google', 'Google', ['image'], 'file')],
  use: {}, model: {},
};

test('a kind is offered when any provider makes it, connected or not; web search is offered by nothing', () => {
  assert.equal(offered(state, 'video'), true);
  assert.equal(offered(state, 'cutout'), false);
  for (const verb of [...USE_VERBS, ...SERVICE_VERBS]) assert.notEqual(verb, 'web-search' as ProviderVerb);
});

test('the providers in order: the connected first, each part in the recommended order, then the rest by name', () => {
  const p = (id: string, name: string, source: 'file' | 'env' | null = null) => ({ id, name, source });
  const all = [p('mozartai', 'Mozart AI'), p('openai', 'OpenAI'), p('openrouter', 'OpenRouter'), p('doubao', 'Doubao'), p('google', 'Google'), p('openfilm', 'OpenFilm', 'file')];
  const order = providerOrder(all);
  assert.deepEqual(order.connected.map((x) => x.id), ['openfilm']);
  assert.deepEqual(order.recommended.map((x) => x.id), ['openai', 'google', 'openrouter']);
  assert.deepEqual(order.more.map((x) => x.id), ['doubao', 'mozartai']);
});
