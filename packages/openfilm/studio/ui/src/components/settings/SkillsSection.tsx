/**
 * 设置页的「技能」一节（方案一 C25b）：包着素材库里那个技能面板（components/library/SkillsPane.tsx），
 * 再补上三件事：
 *  - 三个分类：image / music / video（技能按它管哪种媒体的活儿分）；
 *  - 自动选择（'auto'，让它自己挑一个）与不使用（'default'，不用技能）；
 *  - 按媒体指定优化 Skill：哪种媒体用哪个技能（存 StudioPrefs.optimizeSkill）。
 *
 * 存的是**配置的 id**（技能 uid，或 'auto' / 'default'），不是密钥也不是脚本。
 * 技能本身来自既有的技能来源（studio/server/ai/skills.mjs 读 src/skills.mjs 的 offeredSkills），
 * 优化提示词时服务端按这里定的选择取那个技能的话；没有可选的技能时它照实说没有。
 */
import React from 'react';
import { useT } from '@/i18n';
import { api, type StudioPrefs } from '@/api';
import {
  OPTIMIZE_MEDIA, isAutoChoice, isDefaultChoice, skillCategory, skillsByCategory,
  withChoice, type OptimizeChoice, type OptimizeSkillChoice, type SkillCategory,
} from '@/lib/prompts';
import { seenSkills, sourcesApi, watchSkills } from '@/lib/project-sources';
import { SkillsPane } from '../library/SkillsPane';
import { SettingsGroup, SettingsItem, SettingsPage } from './ui';
import { SettingsSelect } from './SettingsSelect';

/** 三个媒体的名字（i18n 的键）。 */
const MEDIA_WORDS: Record<'image' | 'music' | 'video', string> = {
  image: 'ai.skills.image',
  music: 'ai.skills.music',
  video: 'ai.skills.video',
};

/** 从 prefs 里读出三种媒体各用哪个技能（读侧是 Partial：没有的就是没设）。 */
export function optimizePrefs(prefs: StudioPrefs | null): OptimizeSkillChoice {
  return prefs?.optimizeSkill ?? {};
}

/**
 * 改一种媒体的技能，别的照旧。'auto' 是自动选择，'default' 是不使用，
 * 其余是那个技能的 uid。存的是 id。
 */
export function optimizePatch(current: OptimizeSkillChoice, media: 'image' | 'music' | 'video', next: OptimizeChoice): OptimizeSkillChoice {
  return withChoice(current, media, next);
}

/** 一个技能在清单里的样子（只要 id 与名字）。 */
export interface SkillOption {
  uid: string;
  name: string;
}

/**
 * 给某个媒体挑技能时能选的那些：这个人自己的技能（按 uid 认）。
 * 'auto' 与 'default' 是另外两样，不在列表里。
 */
export function skillChoices(skills: SkillOption[]): { value: string; label: string }[] {
  return skills.map((skill) => ({ value: skill.uid, label: skill.name }));
}

/** 这个技能管哪种媒体的活儿（服务端给了分类就是它的，没有就按名字猜）。 */
export function categoryOf(skill: SkillOption & { description?: string }): SkillCategory {
  return skillCategory(skill);
}

export function SkillsSection() {
  const t = useT();
  const [prefs, setPrefs] = React.useState<StudioPrefs | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [skills, setSkills] = React.useState<SkillOption[]>([]);
  const [group, setGroup] = React.useState<SkillCategory | null>(null);
  React.useEffect(() => { void api.prefs().then(setPrefs).catch(() => {}); }, []);

  /* 技能清单：素材库里那一份（services 面板自己也在读它） */
  React.useEffect(() => {
    let live = true;
    const read = (list: { uid: string; name: string }[]) => { if (live) setSkills(list.map((skill) => ({ uid: skill.uid, name: skill.name }))); };
    read(seenSkills(null) ?? []);
    void sourcesApi.skills(null).then(read, () => {});
    const stop = watchSkills(null, read);
    return () => { live = false; stop(); };
  }, []);

  const current = optimizePrefs(prefs);
  const byKind = skillsByCategory(skills);
  /* 技能面板按技能是做什么分的，其中「别的」不是一种媒体；写更好提示词的技能只对三种媒体各选一个 */
  const optimizeKind: 'image' | 'music' | 'video' = group === 'music' || group === 'video' ? group : 'image';
  const options = (media: 'image' | 'music' | 'video') => {
    const value = current[media];
    const list = [
      { value: 'auto', label: t('ai.skills.auto') },
      { value: 'default', label: t('ai.skills.none') },
      ...skillChoices(byKind[media].map((skill) => ({ uid: skill.uid, name: skill.name }))),
    ];
    /* 存着的那个若不在清单里（技能被删了），仍然列出来 */
    return value && !list.some((one) => one.value === value) ? [...list, { value, label: value }] : list;
  };

  const change = (media: 'image' | 'music' | 'video', next: OptimizeChoice) => {
    const patched = optimizePatch(current, media, next);
    setPrefs({ ...(prefs ?? ({} as StudioPrefs)), optimizeSkill: patched });
    setError(null);
    void api.setPrefs({ optimizeSkill: patched })
      .then(setPrefs)
      .catch((e: unknown) => {
        setPrefs(prefs);
        setError(e instanceof Error ? e.message : String(e));
      });
  };

  return (
    <SettingsPage note={t('ai.skills.intro')}>
      <SettingsGroup title={t('ai.skills.optimizeGroup')} footnote={t('ai.skills.optimizeHint')}>
        {OPTIMIZE_MEDIA.map((media) => (
          <SettingsItem
            key={media}
            title={t(MEDIA_WORDS[media])}
            description={t('ai.skills.chooseHint')}
            control={(
              <SettingsSelect
                label={t(MEDIA_WORDS[media])}
                value={current[media] ?? 'default'}
                options={options(media)}
                onChange={(id) => change(media, id)}
              />
            )}
          />
        ))}
      </SettingsGroup>

      <SettingsGroup title={t('ai.skills.group')} footnote={t('ai.skills.listHint')}>
        <SettingsItem
          title={t('ai.skills.installed')}
          description={t('ai.skills.installedHint')}
          control={undefined}
        >
          <div className="mt-2 flex min-h-[280px] flex-col overflow-hidden rounded-[10px] border border-[var(--border)]">
            <SkillsPane
              line="installed"
              query=""
              projectId={null}
              opened={null}
              onOpen={() => {}}
              onDiscover={() => {}}
              group={group}
              onGroup={setGroup}
              optimize={current[optimizeKind] ?? null}
              onOptimize={(value) => change(optimizeKind, value)}
            />
          </div>
        </SettingsItem>
      </SettingsGroup>

      {error ? <p role="alert" className="text-[13px] leading-relaxed text-[var(--danger)]">{error}</p> : null}
      <p className="mt-6 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('ai.skills.notConnected')}</p>
    </SettingsPage>
  );
}

/** 自动选择与不使用，这两样在下拉里各自叫什么（供测试与别处引用）。 */
export const CHOICE_WORDS = { auto: 'ai.skills.auto', none: 'ai.skills.none' };

/** 这一个选择是不是自动挑（测试用）。 */
export { isAutoChoice, isDefaultChoice };
