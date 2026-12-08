/**
 * The floating toolbar over a picked audio clip, and the layers that hang under it (SPEC §1–§5).
 *
 * `AudioNodeToolbar` draws the bar itself; this file is the glue around it: which layer is open, the form
 * each popover keeps while it is open, and what the seven buttons do.
 *
 * 变速 / 音频分轨 / 导出 open a popover that needs nothing but the clip's own facts. 内容解析 / AI 分镜 open
 * a drawer. The work behind all five is not wired yet, so the popovers say so and the drawer says so too:
 * a button that stays pressed with nothing beside it reads as a bug, and a popover that closes on 确定
 * throws the choices away. 截取 / 加入素材库 are refused on the bar itself, with the reason, rather than left
 * enabled and doing nothing.
 */
import React from 'react';
import { useT } from '@/i18n';
import { AudioNodeToolbar } from './AudioNodeToolbar.tsx';
import { NotWiredDrawer } from './NotWiredDrawer.tsx';
import { useAudioNodeToolbar, type ToolbarAction } from '../../lib/audio-node/audio-toolbar-store.ts';
import type { ToolbarContext } from '../../lib/audio-node/audio-node-actions.ts';
import type { AnchorLookup } from './useAudioNodeAnchor.ts';
import { SpeedPopover, type SpeedMode } from './popovers/SpeedPopover.tsx';
import { StemPopover, type StemOutput } from './popovers/StemPopover.tsx';
import {
  ExportPopover, EXPORT_FORMATS, EXPORT_RATES,
  type ExportFormat, type ExportRate,
} from './popovers/ExportPopover.tsx';

/** The two buttons whose work is not built: refused on the bar, with the reason, instead of doing nothing. */
const NOT_WIRED_ACTIONS: readonly ToolbarAction[] = ['trim', 'library'];

/** What the popovers need to know about the clip the toolbar floats over. */
export interface AudioClipFacts {
  /** The clip's own id on the timeline (its block id). */
  id: string;
  /** Its length in seconds, as it is now. */
  seconds: number;
  /** The speed it plays at now. */
  speed: number;
  /** Where it sits on the timeline, in seconds. */
  startSec: number;
  endSec: number;
}

export interface AudioNodeToolbarHostProps {
  /** How to find the clip in the document and what it scrolls inside. */
  lookup: AnchorLookup | null;
  /** Changes whenever the timeline's view changes, so the toolbar follows the clip. */
  anchorKey: string;
  /** What can be done right now (how many clips, locked, missing…). */
  context: ToolbarContext;
  /** The clip the toolbar floats over: its own facts, for the popovers. */
  clip: AudioClipFacts | null;
  /** The clips to its right on the same track (变速's conflict count). */
  neighbours: readonly { startSec: number; endSec: number }[];
}

export function AudioNodeToolbarHost({ lookup, anchorKey, context, clip, neighbours }: AudioNodeToolbarHostProps) {
  const t = useT();
  const toolbar = useAudioNodeToolbar;
  const activePopover = toolbar((s) => s.activePopover);
  const activeDrawer = toolbar((s) => s.activeDrawer);
  const closePopover = toolbar((s) => s.closePopover);
  const closeDrawer = toolbar((s) => s.closeDrawer);
  /* the clip-level work behind the three popovers is not wired yet: they say so rather than take the choices away */
  const notWired = t('audioNode.notWired');

  /* 变速's own form */
  const [speed, setSpeed] = React.useState(1);
  const [speedMode, setSpeedMode] = React.useState<SpeedMode>('stretch');
  const [pitchLock, setPitchLock] = React.useState(true);
  /* 音频分轨's own form */
  const [tier, setTier] = React.useState<'2' | '4' | '6'>('4');
  const [output, setOutput] = React.useState<StemOutput>('newTrack');
  const [alignLoudness, setAlignLoudness] = React.useState(true);
  const [muteOriginal, setMuteOriginal] = React.useState(false);
  /* 导出's own form */
  const [format, setFormat] = React.useState<ExportFormat>(EXPORT_FORMATS[0]);
  const [rate, setRate] = React.useState<ExportRate>(EXPORT_RATES[0]);
  const [scope, setScope] = React.useState<'all' | 'selection'>('all');
  const [loudness, setLoudness] = React.useState<-14 | -16 | null>(null);

  /* a different clip starts its own form from its own speed */
  const clipId = clip?.id ?? '';
  React.useEffect(() => {
    if (!clip) return;
    setSpeed(clip.speed > 0 ? clip.speed : 1);
    setSpeedMode('stretch');
    setPitchLock(true);
  }, [clipId, clip]);

  /**
   * What each of the seven buttons does. The three popovers and the two drawers are opened here; the two whose
   * work is not built (截取 / 加入素材库) are refused on the bar with the reason, rather than left enabled and
   * doing nothing.
   */
  const runAction = React.useCallback((action: ToolbarAction) => {
    const state = useAudioNodeToolbar.getState();
    if (action === 'speed' || action === 'stem' || action === 'export') { state.openPopover(action); return; }
    if (action === 'analyze' || action === 'storyboard') { state.openDrawer(action); return; }
  }, []);

  const popover = React.useMemo(() => {
    if (!activePopover || !clip) return null;
    if (activePopover === 'speed') {
      return (
        <SpeedPopover
          seconds={clip.seconds}
          speed={speed}
          mode={speedMode}
          pitchLock={pitchLock}
          neighbours={neighbours}
          startSec={clip.startSec}
          endSec={clip.endSec}
          onChange={(patch) => {
            if (patch.speed !== undefined) setSpeed(patch.speed);
            if (patch.mode !== undefined) setSpeedMode(patch.mode);
            if (patch.pitchLock !== undefined) setPitchLock(patch.pitchLock);
          }}
          notWired={notWired}
          onConfirm={closePopover}
          onCancel={closePopover}
        />
      );
    }
    if (activePopover === 'stem') {
      return (
        <StemPopover
          tier={tier}
          output={output}
          alignLoudness={alignLoudness}
          muteOriginal={muteOriginal}
          onChange={(patch) => {
            if (patch.tier !== undefined) setTier(patch.tier);
            if (patch.output !== undefined) setOutput(patch.output);
            if (patch.alignLoudness !== undefined) setAlignLoudness(patch.alignLoudness);
            if (patch.muteOriginal !== undefined) setMuteOriginal(patch.muteOriginal);
          }}
          notWired={notWired}
          onConfirm={closePopover}
          onCancel={closePopover}
        />
      );
    }
    return (
      <ExportPopover
        format={format}
        rate={rate}
        scope={scope}
        loudness={loudness}
        count={context.count}
        onChange={(patch) => {
          if (patch.format !== undefined) setFormat(patch.format);
          if (patch.rate !== undefined) setRate(patch.rate);
          if (patch.scope !== undefined) setScope(patch.scope);
          if (patch.loudness !== undefined) setLoudness(patch.loudness);
        }}
        notWired={notWired}
        onConfirm={closePopover}
        onCancel={closePopover}
      />
    );
  }, [activePopover, clip, neighbours, context.count, notWired, speed, speedMode, pitchLock, tier, output, alignLoudness, muteOriginal, format, rate, scope, loudness, closePopover]);

  return (
    <AudioNodeToolbar
      lookup={lookup}
      anchorKey={anchorKey}
      context={context}
      notWired={NOT_WIRED_ACTIONS}
      onAction={runAction}
      popover={popover}
      drawer={activeDrawer ? <NotWiredDrawer drawer={activeDrawer} onClose={closeDrawer} /> : null}
    />
  );
}
