import { useCallback, useEffect, useRef, useState } from 'react';
import type { ObservationStudy, CellObservation, BoundaryMode } from '../model/study';
import { createStudy, emptyFrame, emptySound, touchStudy, MAX_STUDY_GENERATIONS } from '../model/study';
import { clearStudyDraft, exportStudy, loadStudyDraft, parseStudy, saveStudyDraft } from '../lib/storage';
import type { InferenceReport, RuleVerdictInfo } from '../lib/inference';
import { runInference, explanationToStage, findAdditionalWitness } from '../lib/inference';
import { buildNeighborTables } from '../lib/neighbors';
import type { Rule, Boundary } from '../../../shared/types';

export interface StageExplanation {
  rule: Rule;
  seed: number[];
  label: string;
}

export interface StudyState {
  study: ObservationStudy;
  activeFrame: number;
  report: InferenceReport | null;
  inferring: boolean;
  status: string;
  selectedRule: RuleVerdictInfo | null;
  selectedWitness: number;
}

export function useStudy(size: number) {
  const initial = useRef<{ study: ObservationStudy | null; error: string } | null>(null);
  initial.current ??= loadStudyDraft(size);
  const [study, setStudy] = useState<ObservationStudy>(() => initial.current?.study ?? createStudy(size));
  const [activeFrame, setActiveFrame] = useState(0);
  const [report, setReport] = useState<InferenceReport | null>(null);
  const [inferring, setInferring] = useState(false);
  const [status, setStatus] = useState(initial.current.error || '就绪');
  const [selectedRule, setSelectedRule] = useState<RuleVerdictInfo | null>(null);
  const [selectedWitness, setSelectedWitness] = useState(0);
  const abortSignal = useRef<{ aborted: boolean }>({ aborted: false });
  const runToken = useRef(0);

  const mutate = useCallback((updater: (draft: ObservationStudy) => ObservationStudy) => {
    setStudy(previous => {
      const next = touchStudy(updater(structuredClone(previous)));
      try { saveStudyDraft(next); } catch { setStatus('本地空间不足，草稿仍在当前会话保留。'); }
      return next;
    });
    setReport(null);
    setSelectedRule(null);
  }, []);

  useEffect(() => () => { abortSignal.current.aborted = true; }, []);

  const cycleCell = useCallback((index: number) => {
    mutate(draft => {
      const frame = draft.frames[activeFrame];
      const order: CellObservation[] = [0, 1, 2];
      frame.cells[index] = order[(order.indexOf(frame.cells[index]) + 1) % 3];
      return draft;
    });
  }, [activeFrame, mutate]);

  const setCellState = useCallback((index: number, state: CellObservation) => {
    mutate(draft => { draft.frames[activeFrame].cells[index] = state; return draft; });
  }, [activeFrame, mutate]);

  const setBoundaryMode = useCallback((boundaryMode: BoundaryMode) => {
    mutate(draft => { draft.boundaryMode = boundaryMode; return draft; });
  }, [mutate]);

  const setSound = useCallback((field: 'births' | 'deaths', value: number | null) => {
    mutate(draft => { draft.frames[activeFrame].sound[field] = value; return draft; });
  }, [activeFrame, mutate]);

  const setRegionSound = useCallback((region: number, field: 'births' | 'deaths', value: number | null) => {
    mutate(draft => { draft.frames[activeFrame].sound.regions[region][field] = value; return draft; });
  }, [activeFrame, mutate]);

  const addFrame = useCallback(() => {
    setStudy(previous => {
      if (previous.frames.length >= MAX_STUDY_GENERATIONS) return previous;
      const next = touchStudy({ ...previous, frames: [...previous.frames, emptyFrame(previous.size)] });
      saveStudyDraft(next);
      return next;
    });
    setActiveFrame(previous => Math.min(previous + 1, MAX_STUDY_GENERATIONS - 1));
    setReport(null);
  }, []);

  const removeFrame = useCallback(() => {
    setStudy(previous => {
      if (previous.frames.length <= 1) return previous;
      const frames = previous.frames.filter((_, index) => index !== activeFrame);
      const next = touchStudy({ ...previous, frames });
      saveStudyDraft(next);
      return next;
    });
    setActiveFrame(previous => Math.max(0, previous - 1));
    setReport(null);
  }, [activeFrame]);

  const clearFrame = useCallback(() => {
    mutate(draft => { draft.frames[activeFrame] = emptyFrame(draft.size); return draft; });
  }, [activeFrame, mutate]);

  const resetStudy = useCallback(() => {
    abortSignal.current.aborted = true;
    const fresh = createStudy(size);
    saveStudyDraft(fresh);
    setStudy(fresh);
    setActiveFrame(0);
    setReport(null);
    setSelectedRule(null);
    setStatus('已开启新的观测研究台。');
  }, [size]);

  const runStudyInference = useCallback(async () => {
    const token = ++runToken.current;
    abortSignal.current = { aborted: false };
    setInferring(true);
    setStatus('正在按同一条隐藏细胞链检验全部规则…');
    const result = await runInference(study, abortSignal.current);
    if (token !== runToken.current) return;
    setInferring(false);
    setReport(result);
    setSelectedRule(result.feasible[0] ?? null);
    setSelectedWitness(0);
    if (result.aborted) setStatus('计算已中止：已排除范围与尚未判定部分均保留，可继续揭示后重算。');
    else if (result.feasible.length === 0 && result.undecided.length === 0) setStatus('没有任何规则符合整段证据，请检查观测是否互相矛盾。');
    else setStatus(`辨识完成：${result.feasible.length} 条可行，${result.undecided.length} 条尚未判定，${result.excluded.length} 条已排除。`);
  }, [study]);

  const stopInference = useCallback(() => {
    abortSignal.current.aborted = true;
    runToken.current++;
    setInferring(false);
    setStatus('正在停止，已完成的检验结果会保留。');
  }, []);

  const importStudyText = useCallback((text: string) => {
    try {
      const parsed = parseStudy(JSON.parse(text), size);
      const next = touchStudy(parsed);
      saveStudyDraft(next);
      setStudy(next);
      setActiveFrame(0);
      setReport(null);
      setSelectedRule(null);
      setStatus('观测文件已导入。');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '观测文件导入失败');
    }
  }, [size]);

  const discardDraft = useCallback(() => {
    clearStudyDraft();
    setStatus('本地草稿已清除。');
  }, []);

  const toStage = useCallback((verdict: RuleVerdictInfo, witnessIndex: number): StageExplanation | null => {
    const picked = explanationToStage(verdict, witnessIndex);
    if (!picked) return null;
    return { ...picked, label: verdict.label };
  }, []);

  const seekAnotherWitness = useCallback((verdict: RuleVerdictInfo) => {
    const tables: Record<Boundary, ReturnType<typeof buildNeighborTables>> = {
      wrap: buildNeighborTables(study.size, 'wrap'),
      wall: buildNeighborTables(study.size, 'wall'),
    };
    const extra = findAdditionalWitness(study, verdict, tables);
    if (!extra) { setStatus('该规则在当前证据下只有这一条贯穿各代的隐藏链，没有更多独立初态。'); return; }
    setReport(previous => {
      if (!previous) return previous;
      return {
        ...previous,
        feasible: previous.feasible.map(item =>
          item.label === verdict.label && item.boundary === verdict.boundary
            ? { ...item, witnesses: [...item.witnesses, extra] }
            : item),
        undecided: previous.undecided.map(item =>
          item.label === verdict.label && item.boundary === verdict.boundary
            ? { ...item, witnesses: [...item.witnesses, extra] }
            : item),
      };
    });
    setSelectedRule(previous => (previous && previous.label === verdict.label && previous.boundary === verdict.boundary)
      ? { ...previous, witnesses: [...previous.witnesses, extra] }
      : previous);
    setStatus('已补求一条不同的隐藏初态解释，与已有解释并列保留。');
  }, [study]);

  const state: StudyState = { study, activeFrame, report, inferring, status, selectedRule, selectedWitness };
  return {
    state,
    setActiveFrame,
    setSelectedRule: (verdict: RuleVerdictInfo | null) => { setSelectedRule(verdict); setSelectedWitness(0); },
    setSelectedWitness,
    cycleCell, setCellState, setBoundaryMode, setSound, setRegionSound,
    addFrame, removeFrame, clearFrame, resetStudy,
    runStudyInference, stopInference,
    exportStudy: () => exportStudy(study),
    importStudyText, discardDraft,
    toStage, seekAnotherWitness,
  };
}

export type StudyController = ReturnType<typeof useStudy>;

export { emptySound };
