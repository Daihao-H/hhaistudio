/**
 * The AI page (C04): three columns — the cards on the left, what to make in the middle, the result on the right.
 * The right column is the big preview (C19): what has been made, as large as the column is. Under the columns is
 * the strip of what has been made (C20), and each result there may be put on the canvas, on the timeline or in the
 * library (C21).
 *
 * The page is a stage of its own, like the canvas: while it is open the film's panes, its timeline and its chat
 * are not there, and the film is paused where it was — the playhead does not move.
 *
 * What is running is heard from the project's own event stream: a task as it is now, and a result that has landed
 * in the project. When the stream comes back after a break, the tasks are asked for again, and one the server no
 * longer knows (its table is in memory) is said to have timed out (方案二 §2.3, §2.6).
 */
import React from 'react';
import { ArrowLeft, History, Images, Sparkles, Workflow } from 'lucide-react';
import { useT, useLanguage } from '@/i18n';
import { api, listen, type AIPlatformStatus, type AITask, type CanvasMade, type DepReport, type RepairJob, type RepairPlan } from '@/api';
import { PaneDivider } from '@/components/PaneDivider';
import { aiComparePair, type AiAddToTimeline } from '@/lib/ai-deliver';
import {
  AI_MIN_CATALOG,
  AI_MIN_INPUT,
  AI_MIN_PREVIEW,
  aiAssistantError,
  aiCatalogFrom,
  aiCategoriesFor,
  aiCardOfTask,
  aiEventReduce,
  aiInputsFor,
  aiIsUpscale,
  aiMediaOfMake,
  aiParamsFor,
  aiParamsOf,
  aiPlatformsOf,
  aiPrefsRead,
  aiPrefsWrite,
  aiTabId,
  aiTasksFrom,
  DEFAULT_AI_WORKSPACE,
  EMPTY_AI_STATE,
  type AIWorkflow,
  type MediaKind,
  type MediaTab,
  type Platform,
} from '@/lib/ai-page';
import { MediaTabs } from './MediaTabs';
import { AudioSection } from './AudioSection';
import { WorkflowCatalog } from './WorkflowCatalog';
import { MyWorkflows } from './MyWorkflows';
import { GenerationInput } from './GenerationInput';
import { PromptTools } from './PromptTools';
import { PromptExpandModal } from './PromptExpandModal';
import { TranslateReview } from './TranslateReview';
import { SubmitBar } from './SubmitBar';
import { PreviewStage } from './PreviewStage';
import { ResultStrip } from './ResultStrip';
import { DependencyCheck } from './DependencyCheck';
import { RepairPlanView } from './RepairPlanView';
import { Model3DSection } from './model3d/Model3DSection';

type LeftView = 'catalog' | 'mine' | 'creations';

const errorText = (why: unknown) => (why instanceof Error ? why.message : String(why));

export function AIPage({ projectId, projectFolder = null, onClose, onAddToTimeline }: {
  projectId: string;
  projectFolder?: string | null;
  onClose: () => void;
  /** put a made thing on the timeline through the project's own insertion (the media pane's "+"); a click alone asks for it */
  onAddToTimeline?: AiAddToTimeline;
}) {
  const t = useT();
  const language = useLanguage();

  const prefs = React.useMemo(() => aiPrefsRead(projectId), [projectId]);
  const [media, setMedia] = React.useState<MediaTab>(prefs.media);
  /* the three media kinds the catalog and the parameters belong to; 3D has its own section */
  const mediaKind: MediaKind = media === '3d' ? 'image' : media;
  const [category, setCategory] = React.useState('all');
  const [leftView, setLeftView] = React.useState<LeftView>('catalog');
  const [workflowId, setWorkflowId] = React.useState<string | null>(prefs.workflowId);
  const [platform, setPlatform] = React.useState<Platform>('local-comfyui');
  const [prompt, setPrompt] = React.useState('');
  const [params, setParams] = React.useState<Record<string, unknown>>(() => aiParamsOf(undefined, prefs.media === '3d' ? 'image' : prefs.media));
  const [refs, setRefs] = React.useState<string[]>([]);
  const [state, setState] = React.useState(EMPTY_AI_STATE);
  const [serverCatalog, setServerCatalog] = React.useState<AIWorkflow[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [assistantBusy, setAssistantBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [assistantError, setAssistantError] = React.useState<string | null>(null);
  const [seed, setSeed] = React.useState(-1);
  const [randomSeed, setRandomSeed] = React.useState(true);
  const [expandOpen, setExpandOpen] = React.useState(false);
  const [savedPrompt, setSavedPrompt] = React.useState(false);
  const [translate, setTranslate] = React.useState<{ open: boolean; text: string | null; via: string | null; error: string | null }>({ open: false, text: null, via: null, error: null });
  const [importError, setImportError] = React.useState<string | null>(null);
  const [importWarnings, setImportWarnings] = React.useState<string[]>([]);
  const [importing, setImporting] = React.useState(false);
  /* the result shown big, and the one it is compared with */
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);
  const [comparePath, setComparePath] = React.useState<string | null>(null);
  /* the dependency check (C22) and the plan that puts it right (C23) */
  const [depsOpen, setDepsOpen] = React.useState(false);
  const [depsReport, setDepsReport] = React.useState<DepReport | null>(null);
  const [depsPlan, setDepsPlan] = React.useState<RepairPlan | null>(null);
  const [depsJob, setDepsJob] = React.useState<RepairJob | null>(null);
  const [depsBusy, setDepsBusy] = React.useState(false);
  const [depsError, setDepsError] = React.useState<string | null>(null);

  /* the two seams: the catalog's width and the split between the input and the preview */
  const rowRef = React.useRef<HTMLDivElement>(null);
  const [rowWidth, setRowWidth] = React.useState(0);
  const [catalogSplit, setCatalogSplit] = React.useState(DEFAULT_AI_WORKSPACE.catalogSplit);
  const [inputSplit, setInputSplit] = React.useState(prefs.inputSplit);
  React.useEffect(() => {
    const node = rowRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => setRowWidth(node.clientWidth));
    watch.observe(node);
    setRowWidth(node.clientWidth);
    return () => watch.disconnect();
  }, []);
  const catalogWidth = Math.round(rowWidth * catalogSplit);
  const inputWidth = Math.round(rowWidth * inputSplit);

  /* the cards: the built-in ones, and the server's own catalog beside them when it answers */
  React.useEffect(() => {
    if (media === '3d') { setServerCatalog(null); return; }
    let alive = true;
    void api.aiWorkflows(media, projectId).then((rows) => { if (alive) setServerCatalog(rows); }, () => {
      /* the catalog API did not answer: the built-in cards are what there is */
      if (alive) setServerCatalog(null);
    });
    return () => { alive = false; };
  }, [media, projectId]);
  const catalog = React.useMemo(() => aiCatalogFrom(serverCatalog, mediaKind), [serverCatalog, mediaKind]);
  const categories = React.useMemo(() => aiCategoriesFor(mediaKind, catalog), [mediaKind, catalog]);

  /* which platforms can run on this computer: the server says (the engine does not pretend).
   * without it a card that can only run on a platform that is not there looks like it can. */
  const [platformStatuses, setPlatformStatuses] = React.useState<AIPlatformStatus[]>([]);
  React.useEffect(() => {
    let alive = true;
    void api.aiPlatforms().then((rows) => { if (alive) setPlatformStatuses(rows); }, () => { if (alive) setPlatformStatuses([]); });
    return () => { alive = false; };
  }, []);
  const card = React.useMemo(
    () => catalog.find((one) => one.id === workflowId) ?? null,
    [catalog, workflowId],
  );
  const mine = React.useMemo(() => catalog.filter((one) => one.custom), [catalog]);

  /* what the page was left like */
  React.useEffect(() => { aiPrefsWrite(projectId, { media }); }, [projectId, media]);
  React.useEffect(() => { aiPrefsWrite(projectId, { workflowId: workflowId ?? '' }); }, [projectId, workflowId]);
  React.useEffect(() => { aiPrefsWrite(projectId, { inputSplit }); }, [projectId, inputSplit]);

  /* the tab's own parameters: a picture's are not a video's. They are set when the tab is changed, and when a card
     is chosen — not here, or the card's own numbers would be thrown away. */

  /* the tasks and the results: heard from the project's own stream */
  React.useEffect(() => {
    if (!projectId) return;
    const stop = listen(`projects/${encodeURIComponent(projectId)}/events`, (event) => {
      if (event.type !== 'ai-task' && event.type !== 'ai-made') return;
      setState((was) => aiEventReduce(was, event));
    }, {
      onBack: () => {
        /* Studio was away and is back: what happened meanwhile was not told. The tasks are asked for again, and
           one the server no longer knows is said to have timed out. */
        void api.aiTasks(projectId).then((pulled) => {
          setState((was) => ({ ...was, tasks: aiTasksFrom(pulled, was.tasks) }));
        }, () => {});
      },
    });
    return stop;
  }, [projectId]);

  /* the tasks the server still has, when the page opens */
  React.useEffect(() => {
    let alive = true;
    void api.aiTasks(projectId).then((pulled) => {
      if (alive) setState((was) => ({ ...was, tasks: aiTasksFrom(pulled, was.tasks) }));
    }, () => {});
    return () => { alive = false; };
  }, [projectId]);

  const choose = (next: AIWorkflow) => {
    setWorkflowId(next.id);
    setParams(aiParamsOf(next, mediaKind));
    const platforms = aiPlatformsOf(next);
    setPlatform((was) => (platforms.includes(was) ? was : platforms[0]!));
  };

  const changeTab = (next: MediaTab) => {
    const kind: MediaKind = next === '3d' ? 'image' : next;
    setMedia(next);
    setCategory('all');
    setParams(aiParamsOf(card && card.media === kind ? card : undefined, kind));
    if (card && card.media !== kind) setWorkflowId(null);
  };

  const restoreDefaults = () => {
    setParams(aiParamsOf(card ?? undefined, mediaKind));
    /* the card's own words are put back only when it has any: a card whose default prompt is empty would
       otherwise wipe what the person wrote */
    const own = card?.defaults?.prompt;
    if (typeof own === 'string' && own) setPrompt(own);
  };

  /* ── the prompt assistant (方案一 组 E): the server answers; when it refuses, it says why ── */
  const askAssistant = async (what: 'optimize' | 'reverse' | 'translate') => {
    setAssistantBusy(true);
    setAssistantError(null);
    try {
      if (what === 'translate') {
        const answer = await api.aiPromptTranslate({ text: prompt, targetLang: language });
        setTranslate({ open: true, text: answer.text, via: answer.via, error: null });
        return;
      }
      if (what === 'optimize') {
        const answer = await api.aiPromptOptimize({ text: prompt, media: mediaKind });
        setPrompt(answer.text);
        return;
      }
      const answer = await api.aiPromptReverse({ refs: [...refs], media: mediaKind });
      setPrompt(answer.text);
    } catch (why) {
      const kind = aiAssistantError(why);
      const message = kind === 'not-connected' ? t('ai.sparkle.notConnected')
        : kind === 'no-model' ? t('ai.sparkle.noModel')
          : kind === 'no-key' ? t('ai.sparkle.noKey')
            : t('ai.sparkle.failed');
      setAssistantError(message);
      if (what === 'translate') setTranslate({ open: true, text: null, via: null, error: message });
    } finally {
      setAssistantBusy(false);
    }
  };

  /* the prompt kept for later (C17) */
  const savePrompt = async () => {
    try {
      const title = prompt.trim().split('\n')[0]!.slice(0, 60);
      await api.promptCreate({ title, content: prompt, tags: [mediaKind] });
      setSavedPrompt(true);
      window.setTimeout(() => setSavedPrompt(false), 2500);
    } catch (why) {
      setError(errorText(why));
    }
  };

  /* ── the run: prepare, then confirm ── */
  const run = async () => {
    if (!card) { setError(t('ai.submit.noCard')); return; }
    /* 超分不吃提示词：它要的是一张图 / 一段片 */
    const upscale = aiIsUpscale(card);
    if (upscale && !refs.length) { setError(t('ai.submit.noSource')); return; }
    if (!upscale && !prompt.trim()) { setError(t('ai.submit.noPrompt')); return; }
    setBusy(true);
    setError(null);
    const tabId = aiTabId();
    const inputs = aiInputsFor(card, params, prompt);
    const options = { batchSize: Number(params.batch ?? 1) || 1, seed: randomSeed ? -1 : seed, seedStep: 1 };
    try {
      const prepared = await api.aiPrepare(card.id, { projectId, tabId, platform, inputs, refs, options });
      await api.aiGenerate({ token: prepared.token, projectId, tabId, workflowId: card.id, platform, inputs, refs });
    } catch (why) {
      setError(errorText(why));
    } finally {
      setBusy(false);
    }
  };

  const stop = async (task: AITask) => {
    try { await api.aiCancelTask(task.taskId); } catch (why) { setError(errorText(why)); }
  };

  const retry = async (task: AITask) => {
    /* the server keeps no inputs of its own, so the run is asked for again with what is on the page now — and with
       the card the task was made from, so a card the person has since changed does not run the old task's words */
    const own = aiCardOfTask(task, catalog) ?? card;
    if (!own) { setError(t('ai.submit.noCard')); return; }
    try {
      await api.aiRetryTask(task.taskId, { inputs: aiInputsFor(own, params, prompt), platform, refs });
    } catch (why) {
      /* the route that runs a task again: no such task, or nothing to run it with */
      const status = (why as { status?: number } | null)?.status;
      setError(status === 404 ? t('ai.submit.retryNotYet') : errorText(why));
    }
  };

  /* ── the workflows the person imported (C10) ── */
  const importWorkflow = async (body: { json: string; file: string }) => {
    setImporting(true);
    setImportError(null);
    setImportWarnings([]);
    try {
      /* the server takes the workflow's own text, or a file inside the project — never both (the server refuses
         that), so the text of the file the person picked is what is sent, with the project it belongs to */
      const answer = await api.aiWorkflowImport({ json: body.json, projectId });
      setImportWarnings(answer.warnings ?? []);
      setServerCatalog((was) => [...(was ?? []), answer.workflow]);
    } catch (why) {
      setImportError(errorText(why));
    } finally {
      setImporting(false);
    }
  };

  const deleteWorkflow = async (workflow: AIWorkflow) => {
    setImportError(null);
    try {
      await api.aiWorkflowDelete(workflow.id, projectId);
      setServerCatalog((was) => (was ?? []).filter((one) => one.id !== workflow.id));
    } catch (why) {
      setImportError(errorText(why));
    }
  };

  /* ── the dependency check (C22) and the plan that puts it right (C23) ── */
  const checkDeps = async (workflow: AIWorkflow) => {
    setDepsOpen(true);
    setDepsBusy(true);
    setDepsError(null);
    setDepsPlan(null);
    setDepsJob(null);
    try {
      /* the imported workflow carries its own json; a card without one is asked for by its id */
      const report = await api.aiDepsInspect({ workflow: workflow.json ?? workflow.id, projectId });
      setDepsReport(report);
    } catch (why) {
      setDepsReport(null);
      setDepsError(errorText(why));
    } finally {
      setDepsBusy(false);
    }
  };

  const refreshIndex = async () => {
    setDepsBusy(true);
    setDepsError(null);
    try {
      await api.aiDepsRefreshIndex();
    } catch (why) {
      setDepsError(errorText(why));
    } finally {
      setDepsBusy(false);
    }
  };

  const makePlan = async () => {
    if (!depsReport) return;
    setDepsBusy(true);
    setDepsError(null);
    try {
      setDepsPlan(await api.aiDepsRepairPlan({ report: depsReport }));
    } catch (why) {
      setDepsError(errorText(why));
    } finally {
      setDepsBusy(false);
    }
  };

  const runRepair = async () => {
    if (!depsPlan) return;
    setDepsBusy(true);
    setDepsError(null);
    try {
      const asked = await api.aiDepsRepairExecute({ planId: depsPlan.planId, confirm: true });
      setDepsJob(await api.aiDepsRepairJob(asked.jobId));
    } catch (why) {
      setDepsError(errorText(why));
    } finally {
      setDepsBusy(false);
    }
  };

  const blocked = !card ? t('ai.submit.noCard') : !prompt.trim() ? t('ai.submit.noPrompt') : null;
  const results = state.results;

  /* 我的创作（C11）：这个项目自己做过的东西（canvas-made.json —— 生成的真相源），按媒体分开 */
  const [made, setMade] = React.useState<CanvasMade[]>([]);
  React.useEffect(() => {
    if (leftView !== 'creations') return;
    let alive = true;
    void api.canvasMade(projectId).then((rows) => { if (alive) setMade(rows); }, () => { if (alive) setMade([]); });
    return () => { alive = false; };
  }, [leftView, projectId]);
  const madeHere = React.useMemo(() => made.filter((one) => aiMediaOfMake(one.make) === mediaKind), [made, mediaKind]);

  /* the result shown big: the one that was picked, else the one that landed last */
  const activeMade = React.useMemo(() => {
    const all = [...results, ...made];
    if (!all.length) return null;
    return all.find((one) => one.path === previewPath) ?? results[0] ?? made[0] ?? null;
  }, [results, made, previewPath]);

  /* the two compared: the earlier one is the one before (方案二 §2.5) */
  const comparePair = React.useMemo(() => {
    if (!comparePath || !activeMade) return null;
    const other = [...results, ...made].find((one) => one.path === comparePath) ?? null;
    if (!other || other.path === activeMade.path) return null;
    return aiComparePair(activeMade, other);
  }, [activeMade, comparePath, results, made]);

  /* 超分的结果默认就和源文件比：左源右结果，拖着看 */
  const upscalePair = React.useMemo(() => {
    if (!card || !aiIsUpscale(card) || !activeMade || !refs[0]) return null;
    const before = { path: refs[0], make: card.media, at: 0 } as CanvasMade;
    return { before, after: activeMade };
  }, [card, activeMade, refs]);

  /* the run that made what is shown: the tasks do not name the file, so the one that ended when the file landed
     is taken for it (and only when it ended close by) */
  const activeTask = React.useMemo(() => {
    if (!activeMade) return null;
    let best: AITask | null = null;
    let gap = Number.POSITIVE_INFINITY;
    for (const task of state.tasks) {
      const ended = task.endedAt ?? task.at;
      const distance = Math.abs(ended - activeMade.at);
      if (distance < gap) { gap = distance; best = task; }
    }
    return best && gap < 120000 ? best : null;
  }, [activeMade, state.tasks]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-panel)]" data-ai-page="">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <Sparkles size={14} className="text-[var(--accent)]" />
        <span className="text-[12.5px] font-semibold text-[var(--text)]">{t('ai.page.title')}</span>
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text-muted)]">{t('ai.page.hint')}</span>
        {/* the same way back the canvas carries (workspacePages.backToMain): one button for both pages, not a second
            wording for the same journey */}
        <button
          type="button"
          onClick={onClose}
          data-ai-close=""
          title={t('workspacePages.backToMain')}
          aria-label={t('workspacePages.backToMain')}
          className="flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-2.5 text-[11.5px] font-semibold text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <ArrowLeft size={13} />{t('workspacePages.backToMain')}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-row">
        <MediaTabs media={media} onChange={changeTab} />
        {media === '3d' ? (
          <Model3DSection projectId={projectId} onBack={() => changeTab('image')} />
        ) : media === 'audio' ? (
          <AudioSection projectId={projectId} projectFolder={projectFolder} onAddToTimeline={onAddToTimeline} />
        ) : (
        <div ref={rowRef} className="flex min-h-0 flex-1 flex-row">
        <aside
          className="flex min-h-0 shrink-0 flex-col gap-2 bg-[var(--bg-panel)] p-2"
          style={{ width: catalogWidth || undefined }}
          data-ai-catalog-column=""
        >
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setLeftView('catalog')}
              aria-pressed={leftView === 'catalog'}
              className={`flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium transition ${
                leftView === 'catalog' ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
              }`}
            >
              <Workflow size={12} />
              {t('ai.mine.catalog')}
            </button>
            <button
              type="button"
              onClick={() => setLeftView('mine')}
              aria-pressed={leftView === 'mine'}
              className={`flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium transition ${
                leftView === 'mine' ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
              }`}
            >
              <Workflow size={12} />
              {t('ai.mine.workflows')}
            </button>
            <button
              type="button"
              onClick={() => setLeftView('creations')}
              aria-pressed={leftView === 'creations'}
              className={`flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium transition ${
                leftView === 'creations' ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
              }`}
            >
              <Images size={12} />
              {t('ai.mine.creations')}
            </button>
          </div>
          {leftView === 'catalog' ? (
            <WorkflowCatalog
              media={media}
              categories={categories}
              category={category}
              onCategory={setCategory}
              workflows={catalog}
              selectedId={workflowId}
              onSelect={choose}
              platform={platform}
              onPlatform={setPlatform}
              statuses={platformStatuses}
            />
          ) : leftView === 'mine' ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
              <MyWorkflows
                workflows={mine}
                onImport={(body) => void importWorkflow(body)}
                onDelete={(workflow) => void deleteWorkflow(workflow)}
                onCheck={(workflow) => void checkDeps(workflow)}
                busy={importing}
                error={importError}
                warnings={importWarnings}
              />
              {depsOpen ? (
                <DependencyCheck
                  report={depsReport}
                  loading={depsBusy}
                  error={depsError}
                  busy={depsBusy}
                  onRefresh={() => void refreshIndex()}
                  onPlan={() => void makePlan()}
                />
              ) : null}
              {depsPlan ? (
                <RepairPlanView
                  plan={depsPlan}
                  job={depsJob}
                  busy={depsBusy}
                  error={depsError}
                  onExecute={() => void runRepair()}
                />
              ) : null}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto" data-ai-my-creations="">
              {madeHere.length ? madeHere.map((one) => (
                <div key={`${one.path}-${one.at}`} className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5">
                  <History size={12} className="shrink-0 text-[var(--text-faint)]" />
                  <button
                    type="button"
                    onClick={() => setPreviewPath(one.path)}
                    data-ai-made={one.path}
                    className="min-w-0 flex-1 truncate text-left text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
                    title={one.path}
                  >
                    {one.path}
                  </button>
                  <button
                    type="button"
                    onClick={() => setComparePath(one.path)}
                    data-ai-made-compare={one.path}
                    className="shrink-0 rounded-md border border-[var(--border)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                  >
                    {t('ai.creations.compare')}
                  </button>
                </div>
              )) : (
                <p className="px-1 py-3 text-[12px] text-[var(--text-muted)]">{t('ai.creations.empty')}</p>
              )}
              <p className="px-1 text-[11px] leading-snug text-[var(--text-faint)]">{t('ai.creations.placeholder')}</p>
            </div>
          )}
        </aside>
        {rowWidth ? (
          <PaneDivider
            width={catalogWidth}
            onResize={(next) => setCatalogSplit(Math.min(Math.max(next / rowWidth, 0.12), 0.45))}
            containerRef={rowRef}
            label={t('ai.page.resizeCatalog')}
            min={AI_MIN_CATALOG}
            minRest={AI_MIN_INPUT + AI_MIN_PREVIEW}
            relative
          />
        ) : null}
        <section className="flex min-h-0 shrink-0 flex-col gap-2 border-l border-[var(--border)] p-3" style={{ width: inputWidth || undefined }} data-ai-input-column="">
          <GenerationInput
            media={media}
            prompt={prompt}
            onPrompt={setPrompt}
            fields={aiParamsFor(media, card ?? undefined)}
            params={params}
            onParam={(key, value) => setParams((was) => ({ ...was, [key]: value }))}
            refs={refs}
            onAddRef={(path) => setRefs((was) => (was.includes(path) ? was : [...was, path]))}
            onRemoveRef={(path) => setRefs((was) => was.filter((one) => one !== path))}
            onExpand={() => setExpandOpen(true)}
          >
            <PromptTools
              chars={prompt.length}
              onRestore={restoreDefaults}
              onOptimize={() => void askAssistant('optimize')}
              onReverse={() => void askAssistant('reverse')}
              onTranslate={() => void askAssistant('translate')}
              onSave={() => void savePrompt()}
              busy={assistantBusy}
              saved={savedPrompt}
            />
            {assistantError ? <p className="text-[11.5px] text-[var(--err)]" data-ai-assistant-error="">{assistantError}</p> : null}
          </GenerationInput>
          <SubmitBar
            tasks={state.tasks}
            seed={seed}
            randomSeed={randomSeed}
            onSeed={setSeed}
            onRandomSeed={setRandomSeed}
            onSubmit={() => void run()}
            onStop={(task) => void stop(task)}
            onRetry={(task) => void retry(task)}
            onRerun={() => void run()}
            busy={busy}
            error={error}
            blocked={blocked}
          />
        </section>
        {rowWidth ? (
          <PaneDivider
            width={inputWidth}
            onResize={(next) => setInputSplit(Math.min(Math.max(next / rowWidth, 0.2), 0.7))}
            containerRef={rowRef}
            label={t('ai.page.resizePreview')}
            min={AI_MIN_INPUT}
            minRest={AI_MIN_PREVIEW}
            relative
          />
        ) : null}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-viewer)]" data-ai-preview="">
          <PreviewStage
            projectId={projectId}
            made={activeMade}
            task={activeTask}
            platform={activeMade?.via ?? platform}
            workflow={card?.id ?? null}
            compare={comparePair ?? upscalePair}
            onCloseCompare={() => setComparePath(null)}
          />
        </section>
      </div>
        )}
      </div>
      {media !== '3d' && media !== 'audio' && results.length ? (
        <ResultStrip
          projectId={projectId}
          results={results}
          activePath={activeMade?.path ?? null}
          comparePath={comparePath}
          onPreview={(one) => { setPreviewPath(one.path); setComparePath(null); }}
          onCompare={(one) => setComparePath((was) => (was === one.path ? null : one.path))}
          onCloseCompare={() => setComparePath(null)}
          onAddToTimeline={onAddToTimeline}
        />
      ) : null}
      <PromptExpandModal
        open={expandOpen}
        prompt={prompt}
        onSave={(next) => { setPrompt(next); setExpandOpen(false); }}
        onCancel={() => setExpandOpen(false)}
      />
      <TranslateReview
        open={translate.open}
        original={prompt}
        translated={translate.text}
        via={translate.via}
        error={translate.error}
        onUse={(next) => { setPrompt(next); setTranslate({ open: false, text: null, via: null, error: null }); }}
        onCancel={() => setTranslate({ open: false, text: null, via: null, error: null })}
      />
    </div>
  );
}
