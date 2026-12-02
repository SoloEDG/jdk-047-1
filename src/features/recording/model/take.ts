import type { BandDocument, Grid, Performance } from '../../../shared/types';
import { gridHash } from '../../../shared/grid';
import type { FrameConfirmation, StudyBundle } from '../../study/model/study';
export const MAX_FRAMES = 512;
export function createTake(size: number, study?: StudyBundle): Performance {
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: `演出 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
    created: new Date().toISOString(),
    size,
    frames: [],
    ...(study ? { study: structuredClone(study) } : {}),
  };
}
export function appendFrame(take: Performance, document: BandDocument, input: Grid, generation: number, output: Grid): Performance {
  if (take.frames.length >= MAX_FRAMES) return take;
  return { ...take, frames: [...take.frames, {
    generation, input: [...input], rule: structuredClone(document.rule), voices: structuredClone(document.voices), rhythm: structuredClone(document.rhythm), outputHash: gridHash(output),
  }] };
}
export function appendConfirmation(take: Performance, confirmation: FrameConfirmation): Performance {
  if (!take.study) return take;
  return { ...take, study: { ...take.study, confirmations: [...take.study.confirmations.filter(item => item.generation !== confirmation.generation), confirmation] } };
}
