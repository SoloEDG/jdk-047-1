import type { Boundary } from '../../../shared/types';

/** 0 = 遮挡未知，1 = 已知活格，2 = 已知空格 */
export type CellObservation = 0 | 1 | 2;
/** infer = 边界方式参与辨识；锁定后只评估指定边界 */
export type BoundaryMode = 'infer' | Boundary;
export const MAX_STUDY_GENERATIONS = 32;

export interface RegionSound {
  births: number | null;
  deaths: number | null;
}

/** 一次转移中“当时确实听到”的出生/消亡数量，null 表示未听清 */
export interface SoundCount {
  births: number | null;
  deaths: number | null;
  regions: RegionSound[];
}

export interface ObservationFrame {
  cells: CellObservation[];
  sound: SoundCount;
}

export interface ObservationStudy {
  version: 1;
  id: string;
  name: string;
  size: number;
  boundaryMode: BoundaryMode;
  frames: ObservationFrame[];
  updatedAt: string;
}

export function emptySound(): SoundCount {
  return { births: null, deaths: null, regions: [{ births: null, deaths: null }, { births: null, deaths: null }, { births: null, deaths: null }, { births: null, deaths: null }] };
}

export function emptyFrame(size: number): ObservationFrame {
  return { cells: Array<CellObservation>(size * size).fill(0), sound: emptySound() };
}

export function createStudy(size: number): ObservationStudy {
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: `观测 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
    size,
    boundaryMode: 'infer',
    frames: [emptyFrame(size)],
    updatedAt: new Date().toISOString(),
  };
}

export function cloneStudy(study: ObservationStudy): ObservationStudy {
  return structuredClone(study);
}

export function touchStudy(study: ObservationStudy): ObservationStudy {
  return { ...study, updatedAt: new Date().toISOString() };
}

/** 随演出保存的观测证据与逐代确认结果 */
export interface StudyBundle {
  boundaryMode: BoundaryMode;
  frames: ObservationFrame[];
  confirmations: FrameConfirmation[];
}

export interface CellContradiction {
  index: number;
  x: number;
  y: number;
  observed: CellObservation;
  expected: 0 | 1;
}

export interface FrameConfirmation {
  generation: number;
  matched: boolean;
  cellContradictions: CellContradiction[];
  soundBirths: { expected: number; heard: number | null; ok: boolean };
  soundDeaths: { expected: number; heard: number | null; ok: boolean };
  regionContradictions: { region: number; expectedBirths: number; expectedDeaths: number; heardBirths: number | null; heardDeaths: number | null }[];
}
