import type { ObservationStudy } from '../model/study';
import { createStudy } from '../model/study';

const key = 'cellular-band-study-v1';

export function saveStudyDraft(study: ObservationStudy) {
  localStorage.setItem(key, JSON.stringify(study));
}

export function loadStudyDraft(size: number): { study: ObservationStudy | null; error: string } {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { study: null, error: '' };
    const value: unknown = JSON.parse(raw);
    const study = parseStudy(value, size);
    return { study, error: '' };
  } catch {
    return { study: null, error: '本地观测草稿无法读取，已从空白研究台开始。' };
  }
}

export function clearStudyDraft() {
  localStorage.removeItem(key);
}

const isObservationCell = (value: unknown): boolean => value === 0 || value === 1 || value === 2;
const isCount = (value: unknown): boolean => value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 576);

export function parseStudy(value: unknown, size: number): ObservationStudy {
  if (typeof value !== 'object' || value === null) throw new Error('观测文件结构损坏');
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || record.size !== size || typeof record.id !== 'string' || !record.id || typeof record.name !== 'string' || record.name.length > 100 || !['infer', 'wrap', 'wall'].includes(String(record.boundaryMode)) || !Array.isArray(record.frames) || record.frames.length < 1 || record.frames.length > 32) {
    throw new Error('观测文件的版本、尺寸或代数不受支持');
  }
  const total = size * size;
  for (const frame of record.frames) {
    if (typeof frame !== 'object' || frame === null) throw new Error('观测帧损坏');
    const cells = (frame as Record<string, unknown>).cells;
    const sound = (frame as Record<string, unknown>).sound;
    if (!Array.isArray(cells) || cells.length !== total || !cells.every(isObservationCell)) throw new Error('观测帧包含非法格子状态');
    if (typeof sound !== 'object' || sound === null) throw new Error('观测帧缺少声音记录');
    const soundRecord = sound as Record<string, unknown>;
    if (!isCount(soundRecord.births) || !isCount(soundRecord.deaths) || !Array.isArray(soundRecord.regions) || soundRecord.regions.length !== 4) throw new Error('观测帧包含非法声音数量');
    for (const region of soundRecord.regions) {
      if (typeof region !== 'object' || region === null || !isCount((region as Record<string, unknown>).births) || !isCount((region as Record<string, unknown>).deaths)) throw new Error('观测帧包含非法分区声音');
    }
  }
  return record as unknown as ObservationStudy;
}

export function exportStudy(study: ObservationStudy) {
  const blob = new Blob([JSON.stringify(study)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `cellular-band-study-${study.id}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function newStudy(size: number): ObservationStudy {
  return createStudy(size);
}
