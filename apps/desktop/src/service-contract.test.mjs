// @ts-check
/**
 * The service contract as the desktop app speaks it (phase 2, service decoupling — reference only, not scheduled).
 *
 * The boundary (docs/brand-scope/BRANDING-SCOPE.md §4.2, docs/PHASE2-SERVICE-DECOUPLING.md §2.2) is C1–C10 plus the
 * three hard constraints H1–H3. This file pins the half of it that belongs to the app: the base the built-in agent
 * talks to (C4/C5), the model ids it will show at all (H1/E2), how "no balance left" is recognized and where the
 * person is sent to top it up (H2), and where the service address comes from (E1).
 *
 * The point of pinning them here: when the service is decoupled, a change in any of these shows up in this file first,
 * and whoever builds the gateway knows exactly what the app will and will not accept.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OPENFILM_MODELS, modelPreferences, orderedModels } from './openfilm-models.mjs';
import { agentOffer, createOpenFilmAgent } from './openfilm-agent.mjs';
import { outOfBalance } from './pi-config.mjs';
import { agentEnvironment } from './agent-env.mjs';

/** The seven ids the app knows: H1 — the list the service must answer with. */
const SEVEN = [
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5.5',
  'anthropic/claude-haiku-5.5',
  'openai/gpt-6.1-sol',
  'openai/gpt-6.1-terra',
  'openai/gpt-6-luna',
  'deepseek/deepseek-v4.1-flash-1017',
];

test('H1/E2: the app shows seven models and only those — an id it does not know is dropped without a word', () => {
  assert.deepEqual(OPENFILM_MODELS.map((m) => m.id), SEVEN, 'E2: the id list, as it is');
  /* a service that answers with another id: the model is not shown, and nothing is said */
  const offered = [{ id: 'openai/gpt-6.2-x', name: 'GPT 6.2 X' }, { id: 'anthropic/claude-haiku-5.5', name: 'Haiku' }];
  assert.deepEqual(orderedModels(offered, {}, (m) => m.id).map((m) => m.id), ['anthropic/claude-haiku-5.5'], 'only the known id survives');
  assert.equal(orderedModels([{ id: 'openai/gpt-6.2-x', name: 'X' }], {}).length, 0, 'a catalogue of unknown ids shows nothing');
  /* the name shown is the app's own, not the one the service sent */
  assert.equal(orderedModels([{ id: 'anthropic/claude-haiku-5.5', name: 'old label' }], {})[0].name, 'Claude Haiku 5.5');
  /* a preference file that names an id the app no longer has: it is dropped, the rest is kept */
  const preferences = modelPreferences({ order: ['gone', SEVEN[0], SEVEN[0]], hidden: ['also-gone', SEVEN[3]] });
  assert.deepEqual(preferences.order, SEVEN, 'the order is the known ids, once each');
  assert.deepEqual(preferences.hidden, [SEVEN[3]], 'a hidden id the app does not know is forgotten');
});

test('C4/C5: the built-in agent talks to one base, with the account key, in the OpenRouter wire format', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'of-contract-agent-'));
  const catalog = { default: 'deepseek/deepseek-v4.1-flash-1017', data: [
    { id: 'deepseek/deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash', efforts: ['low', 'high'], default_effort: 'high', context_length: 1_048_576 },
    { id: 'anthropic/claude-haiku-5.5', name: 'Claude Haiku 5.5', efforts: ['off', 'low'], default_effort: 'low', context_length: 1_000_000 },
  ] };
  const asked = [];
  const account = { key: null, email: null, baseUrl: 'https://service.example/v1/agent', signingIn: false, error: null };
  const agent = createOpenFilmAgent({
    dataDir,
    readAccount: async () => ({ ...account }),
    signIn: async () => {}, cancelSignIn: async () => {}, signOut: async () => {},
    closeSessions: () => {}, onChange: () => {},
    fetch: async (url, init) => { asked.push({ url, auth: init.headers.authorization }); return Response.json(catalog); },
  });

  account.key = 'ofk_contract';
  await agent.refresh();
  assert.deepEqual(asked, [{ url: 'https://service.example/v1/agent/models', auth: 'Bearer ofk_contract' }], 'C4: the catalogue, with the key');

  const harness = await agent.harness();
  assert.deepEqual(harness.env, { OPENFILM_ACCOUNT_KEY: 'ofk_contract' }, 'the key travels in a variable, never written down');
  assert.equal(harness.models.length, 2);
  assert.equal(harness.model, 'deepseek/deepseek-v4.1-flash-1017', 'the default is the one the catalogue names');
  /* C5: the wire format the service must speak, as the app tells it */
  const model = harness.models.find((m) => m.id === 'deepseek/deepseek-v4.1-flash-1017');
  assert.equal(model.baseUrl, 'https://service.example/v1/agent', 'one base for everything');
  assert.equal(model.api, 'openai-completions');
  assert.equal(model.keyEnv, 'OPENFILM_ACCOUNT_KEY');
  assert.deepEqual(model.compat, {
    supportsDeveloperRole: false, supportsStore: false, supportsUsageInStreaming: true,
    maxTokensField: 'max_tokens', thinkingFormat: 'openrouter',
    sendSessionAffinityHeaders: true, sessionAffinityFormat: 'openrouter',
  }, 'C5: the OpenRouter line format, as it is');
  assert.equal(model.context, 1_048_576);
  assert.deepEqual(model.levels, ['low', 'high'], "'on' is high, as the service names it");
  assert.equal(harness.models.find((m) => m.id === 'anthropic/claude-haiku-5.5').levels.includes('off'), true, "'off' stays off");
});

test('H2: no balance left is one outcome, with the service\'s own page to top it up', () => {
  const own = (id, baseUrl) => ({ id, baseUrl });
  const balance = (provider, message) => outOfBalance(provider, new Error(message))?.balance ?? null;
  /* the app's own account is not offered any more: no top-up page, and no dead link */
  assert.deepEqual(balance(own('openfilm', 'https://openfilm.dev/v1/agent'), '402 Payment Required'),
    { provider: 'openfilm.dev', url: null });
  /* the others' own pages, each with its own words */
  assert.deepEqual(balance(own('openai', 'https://api.openai.com/v1'), '429 insufficient_quota'),
    { provider: 'OpenAI', url: 'https://platform.openai.com/settings/organization/billing' });
  assert.deepEqual(balance(own('anthropic', 'https://api.anthropic.com/v1'), 'credit balance is too low'),
    { provider: 'Anthropic', url: 'https://console.anthropic.com/settings/billing' });
  assert.deepEqual(balance(own('openrouter', 'https://openrouter.ai/api/v1'), '402 Payment Required'),
    { provider: 'OpenRouter', url: 'https://openrouter.ai/settings/credits' });
  assert.deepEqual(balance(own('deepseek', 'https://api.deepseek.com/v1'), '402 Payment Required'),
    { provider: 'DeepSeek', url: 'https://platform.deepseek.com/top_up' });
  assert.deepEqual(balance(own('gemini', 'https://generativelanguage.googleapis.com/v1beta'), '402 Payment Required'),
    { provider: 'Google Gemini', url: 'https://aistudio.google.com/apikey' });
  /* a service not known here: named, but no page to send the person to */
  assert.deepEqual(balance(own('own', 'https://llm.example.com/v1'), '402 Payment Required'), { provider: 'llm.example.com', url: null });
  /* what is not a balance: a rate limit, an overloaded service, a revoked key */
  assert.equal(balance(own('openai', 'https://api.openai.com/v1'), '429 Rate limit reached for gpt-6 in organization org-1'), null);
  assert.equal(balance(own('anthropic', 'https://api.anthropic.com/v1'), '529 {"type":"error","error":{"type":"overloaded_error"}}'), null);
  assert.equal(balance(own('openai', 'https://api.openai.com/v1'), '401 key revoked'), null);
  /* the outcome is one, everywhere */
  assert.equal(outOfBalance(own('openai', 'https://api.openai.com/v1'), new Error('402 Payment Required')).code, 'balance');
  /* C10: the page the person is sent to must be one the app will open (https) */
  const url = outOfBalance(own('openai', 'https://api.openai.com/v1'), new Error('402 Payment Required')).balance.url;
  assert.match(url ?? '', /^https:\/\//, 'C10: the top-up page is https');
});

test('E1: the service address is the environment\'s alone — with none, the app names no service', () => {
  /* the app passes the address on only when the environment names one */
  const withIt = agentEnvironment({ OPENFILM_API_URL: 'https://service.example' });
  assert.equal(withIt.OPENFILM_API_URL, 'https://service.example');
  const without = agentEnvironment({});
  assert.equal(without.OPENFILM_API_URL, undefined, 'E1: nothing in the app says which service to talk to');
  /* an installed app, started from the menu with no environment, has no service to call: no upstream fallback */
  assert.equal(process.env.OPENFILM_API_URL, undefined, 'the test itself names no service');
});
