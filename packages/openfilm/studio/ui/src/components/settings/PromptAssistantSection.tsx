/**
 * 设置页的「提示词助手」一节（方案一 C25）：
 * 优化提示词、翻译提示词、从参考图反推，各用哪个模型；以及本地三个后端（ComfyUI 的 Qwen H3、
 * Ollama、LM Studio）里用哪个语言模型、哪个视觉投影器。
 *
 * 存的地方是既有的 StudioPrefs.promptAssistant（studio/server/prefs.mjs 已经收这个字段）：
 * 只存「配置 id」——那个人自己配好的模型/服务的 id，或本地后端的名字——**绝不存密钥**。
 * 密钥在别处（那个服务的连接里），这里只说"用哪一个"。
 *
 * 模型的下拉读的是**既有配置**，不另建存储：
 *  - 桌面端 Agents 一节里那个人自己的模型（studioHost.agents 的 byok 模型，就是 AgentsSection 用的那一份）；
 *  - Services 一节（settings.models / settings.providers）里连好的服务（lib/providers.ts 的 useProviders）；
 *  - 本地三后端。
 *
 * 诚实：这一节只管"用哪个模型"。真正去跑的是服务端（组 E，studio/server/ai/prompt.mjs）：
 * 优化、翻译、反推都走 OpenAI 兼容的 chat/completions。没配模型或没配密钥时它照实拒绝
 * （no-prompt-model / no-key），页面照实说为什么，不假装优化过。
 */
import React from 'react';
import { useT } from '@/i18n';
import { api } from '@/api';
import { studioHost } from '@/lib/host';
import { useProviders, type ProviderVerb } from '@/lib/providers';
import { SettingsGroup, SettingsItem, SettingsPage, SettingsStatus } from './ui';
import { SettingsSelect } from './SettingsSelect';

/**
 * 本地三后端（方案一 §2.6）：存进 prefs 的 id 与它们默认在哪儿。
 *
 * id 与服务端那张表（studio/server/ai/prompt.mjs 的 SERVICES）**必须一样**：
 * 页面存的就是这个 id，服务端照它找服务；不一样的话这一档永远解析不出来，
 * 页面只会说「还没配模型」，而那个人明明刚选过。
 */
export interface LocalBackend {
  /** 存进 promptAssistant 的那一个 id（与服务端 SERVICES 的键一字不差） */
  id: string;
  /** 默认地址（地址不进 prefs：这里只说用哪个后端） */
  address: string;
  /** 它能做的活儿 */
  verbs: ProviderVerb[];
}

/** 本地三后端：ComfyUI 的 Qwen H3、Ollama、LM Studio。 */
export const LOCAL_BACKENDS: readonly LocalBackend[] = [
  { id: 'comfyui-qwen', address: 'http://127.0.0.1:8188', verbs: ['image', 'video', 'translate'] },
  { id: 'ollama', address: 'http://127.0.0.1:11434', verbs: ['translate'] },
  { id: 'lmstudio', address: 'http://127.0.0.1:1234', verbs: ['translate'] },
];

/** 一个能选的东西：连好的服务或那个人自己的模型（按 id 认），或本地的一个后端。 */
export interface AssistantChoice {
  /** 存进 prefs 的 id */
  id: string;
  /** 这个人看到的样子 */
  label: string;
}

/** 没有选的那个：下拉里那一条。 */
export const NONE = '';

/** 这一节存的三样。 */
export type AssistantConfig = { optimize: string; translate: string; vision: string };

/**
 * 优化/翻译能用的：那个人自己的模型（桌面端 Agents 一节里配的）、连好的服务里带 translate 的，
 * 加上本地三后端。没有连好的服务也还有本地后端可选 —— 这一节永远不是空的。
 */
export function assistantChoices(services: { id: string; name: string; verbs: ProviderVerb[] }[], own: { id: string; name: string }[] = []): AssistantChoice[] {
  const mine = own.map((model) => ({ id: model.id, label: model.name }));
  const connected = services
    .filter((service) => service.verbs.includes('translate'))
    .map((service) => ({ id: service.id, label: service.name }));
  const local = LOCAL_BACKENDS.map((backend) => ({ id: backend.id, label: backend.id }));
  return [...mine, ...connected, ...local];
}

/**
 * 视觉投影器能用的：那个人自己的模型、连好的服务里能看图或能做翻译的，加上本地三后端。
 */
export function visionChoices(services: { id: string; name: string; verbs: ProviderVerb[] }[], own: { id: string; name: string }[] = []): AssistantChoice[] {
  const mine = own.map((model) => ({ id: model.id, label: model.name }));
  const connected = services
    .filter((service) => service.verbs.includes('image') || service.verbs.includes('translate'))
    .map((service) => ({ id: service.id, label: service.name }));
  const local = LOCAL_BACKENDS.map((backend) => ({ id: backend.id, label: backend.id }));
  return [...mine, ...connected, ...local];
}

/** 从 prefs 里读出这一节要的三样（缺的就是没选）。
 *  prefs 里那三个槽存的是**字符串**：那个人自己配好的模型/服务的 id（prefs.mjs 的清洗只留 200 字以内的字符串）。 */
export function assistantPrefs(prefs: { promptAssistant?: { optimize?: string; translate?: string; vision?: string } | null } | null): AssistantConfig {
  const saved = prefs?.promptAssistant ?? null;
  return {
    optimize: saved?.optimize ?? NONE,
    translate: saved?.translate ?? NONE,
    vision: saved?.vision ?? NONE,
  };
}

/**
 * 改一样，别的照旧。存的是配置 id，不是密钥。
 */
export function assistantPatch(current: AssistantConfig, media: 'optimize' | 'translate' | 'vision', id: string): AssistantConfig {
  return { ...current, [media]: id };
}

/**
 * 本地后端那一档存的是什么。
 *
 * Ollama 与 LM Studio 自己的清单里就有模型名，服务端问它要就行（`firstModelAt`），
 * 所以只存 id 就够。**ComfyUI 没有**：它的 `/models` 是模型目录，不是 OpenAI 那样的
 * 清单，而且 ComfyUI 核心根本没有 `/v1/chat/completions`（那是第三方扩展才有的）——
 * 所以那一档必须由人自己说清楚「地址」和「模型名」，它才跑得起来。
 *
 * 服务端本来就认这个形状（studio/server/ai/prompt.mjs 的 resolveSlot：那段 JSON
 * 照着来），所以这里存 JSON 字符串，与服务端那一份对得上。
 */
export interface LocalSlot {
  /** 服务端 SERVICES 的键 */
  provider: string;
  /** 他自己配的地址（http(s)） */
  baseUrl?: string;
  /** 模型名 */
  modelId?: string;
}

/**
 * 本地后端这一档存进 prefs 的那个字符串。
 *
 * Ollama / LM Studio：光有 id 就够（服务端问它要模型清单），存 id。
 * ComfyUI：要有地址和模型名才跑得起来，存成 JSON。
 * 别的（不是本地后端的）：存什么就是什么。
 */
export function localSlotValue(slot: LocalSlot): string {
  if (slot.provider !== 'comfyui-qwen') return slot.provider;
  const out: Record<string, string> = { provider: slot.provider };
  if (slot.baseUrl?.trim()) out.baseUrl = slot.baseUrl.trim();
  if (slot.modelId?.trim()) out.modelId = slot.modelId.trim();
  /* 地址和模型名都给全了才存 JSON；只给一半，那一档还是跑不起来，不如让服务端照实说缺哪个 */
  if (!out.baseUrl || !out.modelId) return slot.provider;
  return JSON.stringify(out);
}

/** 这个 id 是不是本地后端（本地后端才要地址与模型名那两栏）。 */
export function isLocalBackend(id: string): boolean {
  return LOCAL_BACKENDS.some((backend) => backend.id === id);
}

export function PromptAssistantSection() {
  const t = useT();
  const providers = useProviders();
  const [config, setConfig] = React.useState<AssistantConfig>({ optimize: NONE, translate: NONE, vision: NONE });
  const [error, setError] = React.useState<string | null>(null);
  const [own, setOwn] = React.useState<{ id: string; name: string }[]>([]);
  React.useEffect(() => { void api.prefs().then((prefs) => setConfig(assistantPrefs(prefs))).catch(() => {}); }, []);

  /* 桌面端 Agents 一节里那个人自己的模型（AgentsSection 读的就是这一份） */
  React.useEffect(() => {
    const host = studioHost?.agents;
    if (!host) return undefined;
    let live = true;
    void host.list().then((list) => {
      if (!live) return;
      const byok = list.find((agent) => agent.id === 'byok');
      setOwn((byok?.byok?.models ?? []).map((model) => ({ id: model.id, name: model.name })));
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  const services = providers.state?.providers ?? [];
  const language = assistantChoices(services, own);
  const vision = visionChoices(services, own);
  /* 存着的那个若已经不在列表里（服务解绑了），仍然列出来，让人看见它还在那儿 */
  const options = (choices: AssistantChoice[], value: string) => [
    { value: NONE, label: t('ai.assistant.none') },
    ...choices.map((choice) => ({ value: choice.id, label: choice.label })),
    ...(value && !choices.some((choice) => choice.id === value) ? [{ value, label: value }] : []),
  ];

  const change = (media: 'optimize' | 'translate' | 'vision', id: string) => {
    const next = assistantPatch(config, media, id);
    const before = config;
    setConfig(next);
    setError(null);
    void api.setPrefs({ promptAssistant: next })
      .catch((e: unknown) => {
        setConfig(before);
        setError(e instanceof Error ? e.message : String(e));
      });
  };

  /* ComfyUI 那一档：地址与模型名是人自己说的（ComfyUI 核心没有 OpenAI 那样的
     模型清单，也没有 /v1/chat/completions）。改了就把那一档写成 JSON 存回去。 */
  const comfy = React.useMemo(() => {
    const raw = config.optimize;
    if (!raw.startsWith('{')) return { provider: 'comfyui-qwen', baseUrl: '', modelId: '' };
    try {
      const parsed = JSON.parse(raw) as { provider?: string; baseUrl?: string; modelId?: string };
      return {
        provider: parsed.provider ?? 'comfyui-qwen',
        baseUrl: parsed.baseUrl ?? '',
        modelId: parsed.modelId ?? '',
      };
    } catch { return { provider: 'comfyui-qwen', baseUrl: '', modelId: '' }; }
  }, [config.optimize]);

  const saveComfy = (baseUrl: string, modelId: string) => {
    const next = assistantPatch(config, 'optimize', localSlotValue({ provider: 'comfyui-qwen', baseUrl, modelId }));
    const before = config;
    setConfig(next);
    setError(null);
    void api.setPrefs({ promptAssistant: next })
      .catch((e: unknown) => {
        setConfig(before);
        setError(e instanceof Error ? e.message : String(e));
      });
  };

  return (
    <SettingsPage note={t('ai.assistant.intro')}>
      <SettingsGroup title={t('ai.assistant.group')}>
        <SettingsItem
          title={t('ai.assistant.optimize')}
          description={t('ai.assistant.optimizeHint')}
          control={(
            <SettingsSelect
              label={t('ai.assistant.optimize')}
              value={config.optimize}
              options={options(language, config.optimize)}
              onChange={(id) => change('optimize', id)}
            />
          )}
        />
        <SettingsItem
          title={t('ai.assistant.translate')}
          description={t('ai.assistant.translateHint')}
          control={(
            <SettingsSelect
              label={t('ai.assistant.translate')}
              value={config.translate}
              options={options(language, config.translate)}
              onChange={(id) => change('translate', id)}
            />
          )}
        />
        <SettingsItem
          title={t('ai.assistant.vision')}
          description={t('ai.assistant.visionHint')}
          control={(
            <SettingsSelect
              label={t('ai.assistant.vision')}
              value={config.vision}
              options={options(vision, config.vision)}
              onChange={(id) => change('vision', id)}
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup title={t('ai.assistant.localGroup')} footnote={t('ai.assistant.localHint')}>
        {LOCAL_BACKENDS.map((backend) => (
          <SettingsItem
            key={backend.id}
            title={backend.id}
            description={backend.address}
            control={<SettingsStatus tone="muted">{t('ai.assistant.localOnly')}</SettingsStatus>}
          />
        ))}
      </SettingsGroup>

      {/* ComfyUI 那一档要人自己说地址与模型名：ComfyUI 核心没有 OpenAI 那样的模型清单，
          也没有 /v1/chat/completions（那是第三方扩展才有的），所以它跑不跑得起来全看这两栏。 */}
      {config.optimize.startsWith('comfyui-qwen') ? (
        <SettingsGroup title={t('ai.assistant.comfyGroup')} footnote={t('ai.assistant.comfyHint')}>
          <SettingsItem
            title={t('ai.assistant.comfyAddress')}
            description={t('ai.assistant.comfyAddressHint')}
            control={(
              <ComfyField
                value={comfy.baseUrl}
                placeholder="http://127.0.0.1:8188/v1"
                onCommit={(value) => saveComfy(value, comfy.modelId)}
              />
            )}
          />
          <SettingsItem
            title={t('ai.assistant.comfyModel')}
            description={t('ai.assistant.comfyModelHint')}
            control={(
              <ComfyField
                value={comfy.modelId}
                placeholder="Qwen3-8B"
                onCommit={(value) => saveComfy(comfy.baseUrl, value)}
              />
            )}
          />
        </SettingsGroup>
      ) : null}

      {error ? <p role="alert" className="text-[13px] leading-relaxed text-[var(--danger)]">{error}</p> : null}
      <p className="mt-6 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('ai.assistant.notConnected')}</p>
    </SettingsPage>
  );
}

/** 一栏输入：改完按回车（或点开失焦）才写回去 —— 改一个字就存一次不好。 */
function ComfyField({ value, placeholder, onCommit }: { value: string; placeholder: string; onCommit: (value: string) => void }) {
  const [text, setText] = React.useState(value);
  React.useEffect(() => { setText(value); }, [value]);
  return (
    <input
      type="text"
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => { if (text !== value) onCommit(text.trim()); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.currentTarget.blur(); }
        if (e.key === 'Escape') { setText(value); e.currentTarget.blur(); }
      }}
      className="h-10 w-[260px] rounded-[8px] border border-[var(--border)] bg-[var(--bg-panel)] px-3 text-[14.5px] text-[var(--text)] outline-none transition placeholder:text-[var(--text-faint)] focus:border-[var(--text-muted)]"
    />
  );
}
