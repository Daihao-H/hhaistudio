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
import {
  COMFY_ID, comfyDraftOf, comfySlotProblem, comfySlotValue, isComfySlot, sameComfyDraft, slotProvider,
  withComfyField, type ComfyDraft,
} from '@/lib/prompt-assistant-slot';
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
  /** 默认地址（地址不进 prefs：这里只说用哪个后端）；随库的千问没有地址，留空 */
  address: string;
  /** 它能做的活儿 */
  verbs: ProviderVerb[];
  /** 能不能看图（反推那一栏）。不写就是能。 */
  vision?: boolean;
}

/**
 * 本地后端：随 MX 库的本机千问、ComfyUI 的 Qwen H3、Ollama、LM Studio。
 *
 * `local-qwen` 是 1.1.26 加的：资产在库里的 `MX\llm`（llama.cpp 的 llama-server + Qwen3-1.7B gguf），
 * 地址与模型名都不用填 —— 换电脑换盘符、扫一次模型总目录就认出来了。它只有语言权重，
 * 看图反推做不了，所以 `vision: false`（那一栏的下拉里不出现它）。
 */
export const LOCAL_BACKENDS: readonly LocalBackend[] = [
  { id: 'local-qwen', address: '', verbs: ['image', 'video', 'translate'], vision: false },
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
  const local = LOCAL_BACKENDS.filter((backend) => backend.vision !== false).map((backend) => ({ id: backend.id, label: backend.id }));
  return [...mine, ...connected, ...local];
}

/**
 * 从 prefs 里读出这一节要的三样（缺的就是没选）。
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
 * 这一档的状态机（两栏共用一份草稿、存成 JSON、存完仍然显示、超长不存）不在这个组件里，
 * 在 `lib/prompt-assistant-slot.ts` —— 那里是纯函数，`node --test` 能直接跑（见它的 .test.ts）。
 * 以前这里有一份 `localSlotValue` / `isLocalBackend`，正是「填了两栏却一个字都没存进去」与
 * 「存成 JSON 之后这一组就不显示」两个缺陷的所在，已经整段搬走并修好。
 */

export function PromptAssistantSection() {
  const t = useT();
  const providers = useProviders();
  const [config, setConfig] = React.useState<AssistantConfig>({ optimize: NONE, translate: NONE, vision: NONE });
  const [error, setError] = React.useState<string | null>(null);
  const [own, setOwn] = React.useState<{ id: string; name: string }[]>([]);
  /* ComfyUI 那一档的两栏共用**一份草稿**：任何一栏提交都带着另一栏当前的内容。
     ref 与 state 是同一份 —— 提交那一刻读 ref，不会因为一次还没重渲染的输入而丢掉最后一两个字。 */
  const [comfy, setComfy] = React.useState<ComfyDraft>({ baseUrl: '', modelId: '' });
  const comfyRef = React.useRef<ComfyDraft>({ baseUrl: '', modelId: '' });
  const setDraft = (next: ComfyDraft) => { comfyRef.current = next; setComfy(next); };
  React.useEffect(() => {
    void api.prefs().then((prefs) => {
      const next = assistantPrefs(prefs);
      setConfig(next);
      setDraft(comfyDraftOf(next.optimize));
    }).catch(() => {});
  }, []);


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
     模型清单，也没有 /v1/chat/completions）。两栏共用 comfyRef 那份草稿，改完提交时
     **两栏当前的内容一起**存回去 —— 以前这里送的是另一栏「已经存着的值」，于是每次提交
     都只有一半，而只给一半就不写 JSON，结果一个字都没存进去。 */
  const commitComfy = (draft: ComfyDraft) => {
    const problem = comfySlotProblem(draft);
    if (problem) {
      /* 存不进去的东西不存：超长的会被 prefs 截成半截 JSON，服务端读不出来。草稿留着让人改。 */
      setError(t('ai.assistant.comfyTooLong'));
      return;
    }
    const before = config;
    const next = assistantPatch(config, 'optimize', comfySlotValue(draft));
    setDraft(draft);
    setConfig(next);
    setError(null);
    void api.setPrefs({ promptAssistant: next })
      .catch((e: unknown) => {
        setConfig(before);
        setError(e instanceof Error ? e.message : String(e));
      });
  };

  /* 一栏失焦（或按回车）：草稿没变就不必再存一次 */
  const commitField = () => {
    const draft = comfyRef.current;
    if (isComfySlot(config.optimize) && sameComfyDraft(draft, comfyDraftOf(config.optimize))) return;
    commitComfy(draft);
  };

  /* Esc：这一栏回到存着的那一份 */
  const revertComfy = () => { setDraft(comfyDraftOf(config.optimize)); };

  /* 下拉里选「ComfyUI (Qwen H3)」：已经填过的两栏不丢（存回去的就是草稿里的两栏） */
  const chooseOptimize = (id: string) => {
    if (id === COMFY_ID) { commitComfy(comfyRef.current); return; }
    change('optimize', id);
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
              value={slotProvider(config.optimize)}
              options={options(language, slotProvider(config.optimize))}
              onChange={chooseOptimize}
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
          也没有 /v1/chat/completions（那是第三方扩展才有的），所以它跑不跑得起来全看这两栏。
          判据认两种形态：裸 id 与存进去的 JSON —— 存成 JSON 之后这一组仍然要显示。 */}
      {isComfySlot(config.optimize) ? (
        <SettingsGroup title={t('ai.assistant.comfyGroup')} footnote={t('ai.assistant.comfyHint')}>
          <SettingsItem
            title={t('ai.assistant.comfyAddress')}
            description={t('ai.assistant.comfyAddressHint')}
            control={(
              <ComfyField
                value={comfy.baseUrl}
                placeholder="http://127.0.0.1:8188/v1"
                onEdit={(text) => setDraft(withComfyField(comfyRef.current, 'baseUrl', text))}
                onCommit={commitField}
                onRevert={revertComfy}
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
                onEdit={(text) => setDraft(withComfyField(comfyRef.current, 'modelId', text))}
                onCommit={commitField}
                onRevert={revertComfy}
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

/**
 * 一栏输入：字写进**共用的一份草稿**（所以另一栏提交时带着这一栏现在写着的字），
 * 失焦或按回车才存 —— 改一个字就存一次不好。Esc 回到存着的那一份。
 */
function ComfyField({ value, placeholder, onEdit, onCommit, onRevert }: {
  value: string;
  placeholder: string;
  onEdit: (text: string) => void;
  onCommit: () => void;
  onRevert: () => void;
}) {
  return (
    <input
      type="text"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onEdit(e.target.value)}
      onBlur={onCommit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.currentTarget.blur(); }
        if (e.key === 'Escape') { onRevert(); e.currentTarget.blur(); }
      }}
      className="h-10 w-[260px] rounded-[8px] border border-[var(--border)] bg-[var(--bg-panel)] px-3 text-[14.5px] text-[var(--text)] outline-none transition placeholder:text-[var(--text-faint)] focus:border-[var(--text-muted)]"
    />
  );
}
