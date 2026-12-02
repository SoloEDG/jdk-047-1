import type { Boundary } from '../../../shared/types';
import type { ObservationFrame, ObservationStudy } from '../model/study';
import { buildNeighborTables, type NeighborTables } from './neighbors';
import { enumerateRuleKeys, keyLabel, keyToRule, solveRule, type RuleKey, type SolveResult } from './solver';

export interface WitnessEvolution {
  grids: Uint8Array[];
  births: number[];
  deaths: number[];
}

export interface RuleVerdictInfo {
  key: RuleKey;
  label: string;
  boundary: Boundary;
  status: SolveResult['status'];
  reason: string | null;
  witnesses: WitnessEvolution[];
  work: number;
}

export interface RevealRecommendation {
  frame: number;
  cellIndex: number;
  x: number;
  y: number;
  ifAliveRemaining: number;
  ifDeadRemaining: number;
  worstCaseRemaining: number;
  exact: boolean;
  rationale: string;
  evidence: WitnessEvolution[];
  evidenceLabels: string[];
}

export interface InferenceReport {
  createdAt: string;
  totalRules: number;
  feasible: RuleVerdictInfo[];
  undecided: RuleVerdictInfo[];
  excluded: RuleVerdictInfo[];
  recommendation: RevealRecommendation | null;
  workTotal: number;
  aborted: boolean;
  elapsedMs: number;
}

const PER_RULE_BUDGET = 3_000_000;
const GLOBAL_BUDGET = 120_000_000;
const WALL_CLOCK_MS = 20_000;
// 可行性判定只需一条贯穿各代的见证；第二条见证在需要对照时单独补求
const WITNESS_LIMIT = 1;
const EXACT_CANDIDATES = 4;
const ASSUMPTION_BUDGET = 1_500_000;

function toWitness(flat: Uint8Array, frames: ObservationFrame[], size: number): WitnessEvolution {
  const n = size * size;
  const grids: Uint8Array[] = [];
  for (let t = 0; t < frames.length; t++) grids.push(flat.slice(t * n, (t + 1) * n));
  const births: number[] = [];
  const deaths: number[] = [];
  for (let t = 0; t < frames.length - 1; t++) {
    let b = 0;
    let d = 0;
    for (let i = 0; i < n; i++) {
      if (grids[t][i] === 0 && grids[t + 1][i] === 1) b++;
      else if (grids[t][i] === 1 && grids[t + 1][i] === 0) d++;
    }
    births.push(b);
    deaths.push(d);
  }
  return { grids, births, deaths };
}

const yieldToEventLoop = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const popcount8 = (mask: number) => { let count = 0; for (let bit = 0; bit < 9; bit++) if ((mask >> bit) & 1) count++; return count; };

// 应用内四个预设规则优先，其余按掩码紧凑度（位数少）排序，边界内分组
const PRIORITY: { birthMask: number; surviveMask: number }[] = [
  { birthMask: 1 << 3, surviveMask: (1 << 2) | (1 << 3) },
  { birthMask: (1 << 3) | (1 << 6), surviveMask: (1 << 2) | (1 << 3) },
  { birthMask: 1 << 2, surviveMask: 0 },
  { birthMask: (1 << 3) | (1 << 6) | (1 << 7) | (1 << 8), surviveMask: (1 << 3) | (1 << 4) | (1 << 6) | (1 << 7) | (1 << 8) },
];

function orderKeys(keys: RuleKey[]): RuleKey[] {
  const priorityOf = (key: RuleKey): number => {
    const index = PRIORITY.findIndex(p => p.birthMask === key.birthMask && p.surviveMask === key.surviveMask);
    return index < 0 ? PRIORITY.length + popcount8(key.birthMask) + popcount8(key.surviveMask) : index;
  };
  return [...keys].sort((a, b) =>
    priorityOf(a) - priorityOf(b)
    || a.boundary.localeCompare(b.boundary)
    || a.birthMask - b.birthMask
    || a.surviveMask - b.surviveMask);
}

export async function runInference(study: ObservationStudy, signal?: { aborted: boolean }): Promise<InferenceReport> {
  const started = Date.now();
  const size = study.size;
  const frames = study.frames;
  const allKeys = enumerateRuleKeys(study.boundaryMode);
  // 预设与紧凑规则优先评估：它们更可能是真实规则，且通常更快判定，
  // 这样即使墙钟耗尽，最有价值的结论也已得出。
  const keys = orderKeys(allKeys);
  const tables: Record<Boundary, NeighborTables> = {
    wrap: buildNeighborTables(size, 'wrap'),
    wall: buildNeighborTables(size, 'wall'),
  };
  const feasible: RuleVerdictInfo[] = [];
  const undecided: RuleVerdictInfo[] = [];
  const excluded: RuleVerdictInfo[] = [];
  let workTotal = 0;
  let aborted = false;
  const deadline = Date.now() + WALL_CLOCK_MS;

  for (let idx = 0; idx < keys.length; idx++) {
    if (idx % 12 === 0) await yieldToEventLoop();
    if (signal?.aborted || workTotal > GLOBAL_BUDGET || Date.now() > deadline) { aborted = true; break; }
    const key = keys[idx];
    const result = solveRule({ frames, size, key, tables: tables[key.boundary], workBudget: PER_RULE_BUDGET, witnessLimit: WITNESS_LIMIT });
    workTotal += result.work;
    const verdict: RuleVerdictInfo = {
      key,
      label: keyLabel(key),
      boundary: key.boundary,
      status: result.status,
      reason: result.reason,
      witnesses: result.witnesses.map(flat => toWitness(flat, frames, size)),
      work: result.work,
    };
    if (result.status === 'feasible') feasible.push(verdict);
    else if (result.status === 'undecided') undecided.push(verdict);
    else excluded.push(verdict);
  }

  const liveKeys = [...feasible, ...undecided];
  const recommendation = liveKeys.length === 0
    ? null
    : buildRecommendation(study, liveKeys, tables, signal, () => (aborted = true));

  return {
    createdAt: new Date().toISOString(),
    totalRules: keys.length,
    feasible,
    undecided,
    excluded,
    recommendation,
    workTotal,
    aborted,
    elapsedMs: Date.now() - started,
  };
}

interface Candidate { frame: number; cellIndex: number; aliveVotes: number; totalVotes: number }

function gatherCandidates(study: ObservationStudy, verdicts: RuleVerdictInfo[]): Candidate[] {
  const size = study.size;
  const n = size * size;
  const map = new Map<number, Candidate>();
  for (const verdict of verdicts) {
    const witness = verdict.witnesses[0];
    if (!witness) continue;
    for (let t = 0; t < study.frames.length; t++) {
      for (let i = 0; i < n; i++) {
        if (study.frames[t].cells[i] !== 0) continue;
        const flat = t * n + i;
        let candidate = map.get(flat);
        if (!candidate) { candidate = { frame: t, cellIndex: i, aliveVotes: 0, totalVotes: 0 }; map.set(flat, candidate); }
        candidate.totalVotes++;
        if (witness.grids[t][i] === 1) candidate.aliveVotes++;
      }
    }
  }
  return [...map.values()]
    .filter(c => c.aliveVotes > 0 && c.aliveVotes < c.totalVotes)
    .sort((a, b) => Math.min(b.aliveVotes, b.totalVotes - b.aliveVotes) - Math.min(a.aliveVotes, a.totalVotes - a.aliveVotes))
    .slice(0, EXACT_CANDIDATES);
}

function buildRecommendation(
  study: ObservationStudy,
  liveKeys: RuleVerdictInfo[],
  tables: Record<Boundary, NeighborTables>,
  signal: { aborted: boolean } | undefined,
  markAborted: () => void,
): RevealRecommendation | null {
  const size = study.size;
  const n = size * size;
  // 未判定规则没有见证，先各求一条见证用于评估候选；仍无见证的规则不参与投票但参与精确计数
  const witnessed: RuleVerdictInfo[] = [];
  for (const verdict of liveKeys) {
    if (verdict.witnesses.length > 0) { witnessed.push(verdict); continue; }
    const result = solveRule({
      frames: study.frames, size, key: verdict.key, tables: tables[verdict.boundary],
      workBudget: ASSUMPTION_BUDGET, witnessLimit: 1,
    });
    if (result.status === 'feasible' && result.witnesses.length > 0) {
      witnessed.push({ ...verdict, witnesses: [toWitness(result.witnesses[0], study.frames, size)] });
    }
  }
  const candidates = gatherCandidates(study, witnessed);
  if (candidates.length === 0) return null;
  let exact = true;
  const scored = candidates.map(candidate => {
    if (signal?.aborted) { exact = false; return { candidate, ifAlive: liveKeys.length, ifDead: liveKeys.length }; }
    let ifAlive = 0;
    let ifDead = 0;
    for (const verdict of liveKeys) {
      const aliveAssumption = new Map<number, 0 | 1>([[candidate.frame * n + candidate.cellIndex, 1]]);
      const aliveResult = solveRule({
        frames: study.frames, size, key: verdict.key, tables: tables[verdict.boundary],
        workBudget: ASSUMPTION_BUDGET, witnessLimit: 1, assumptions: aliveAssumption,
      });
      if (aliveResult.status !== 'contradiction') ifAlive++;
      const deadAssumption = new Map<number, 0 | 1>([[candidate.frame * n + candidate.cellIndex, 0]]);
      const deadResult = solveRule({
        frames: study.frames, size, key: verdict.key, tables: tables[verdict.boundary],
        workBudget: ASSUMPTION_BUDGET, witnessLimit: 1, assumptions: deadAssumption,
      });
      if (deadResult.status !== 'contradiction') ifDead++;
    }
    return { candidate, ifAlive, ifDead };
  });
  if (signal?.aborted) markAborted();
  scored.sort((a, b) =>
    Math.max(b.ifAlive, b.ifDead) - Math.max(a.ifAlive, a.ifDead)
    || Math.abs(b.ifAlive - b.ifDead) - Math.abs(a.ifAlive - a.ifDead));
  const best = scored[0];
  if (!best) return null;
  const { candidate } = best;

  // 两条取值相反、来自不同规则的完整演化，作为揭格依据
  const evidence: WitnessEvolution[] = [];
  const evidenceLabels: string[] = [];
  const usedLabels = new Set<string>();
  for (const verdict of witnessed) {
    const witness = verdict.witnesses[0];
    if (!witness) continue;
    const value = witness.grids[candidate.frame][candidate.cellIndex];
    const suffix = value === 1 ? '（该格为活）' : '（该格为空）';
    const label = `${verdict.label}${suffix}`;
    const hasPolarity = value === 1
      ? evidenceLabels.some(text => text.endsWith('活）'))
      : evidenceLabels.some(text => text.endsWith('空）'));
    if (hasPolarity || usedLabels.has(label)) continue;
    usedLabels.add(label);
    evidence.push(witness);
    evidenceLabels.push(label);
    if (evidence.length >= 2) break;
  }
  return {
    frame: candidate.frame,
    cellIndex: candidate.cellIndex,
    x: candidate.cellIndex % size,
    y: Math.floor(candidate.cellIndex / size),
    ifAliveRemaining: best.ifAlive,
    ifDeadRemaining: best.ifDead,
    worstCaseRemaining: Math.max(best.ifAlive, best.ifDead),
    exact,
    rationale: `揭示第 ${candidate.frame} 代 (${candidate.cellIndex % size}, ${Math.floor(candidate.cellIndex / size)})：若为活剩 ${best.ifAlive} 条规则，若为空剩 ${best.ifDead} 条，最坏情形最少。`,
    evidence,
    evidenceLabels,
  };
}

/** 选定解释送入演奏台所需的规则与初态（第 0 代完整补全） */
export function explanationToStage(verdict: RuleVerdictInfo, witnessIndex = 0): { rule: ReturnType<typeof keyToRule>; seed: number[] } | null {
  const witness = verdict.witnesses[witnessIndex] ?? verdict.witnesses[0];
  if (!witness) return null;
  return { rule: keyToRule(verdict.key), seed: Array.from(witness.grids[0]) };
}

/**
 * 为同一规则补求一条与所有已知见证在第 0 代不同的隐藏链。
 * 逐格反设已知见证的取值：只要某格强制取反后仍可行，就得到一条独立的完整演化，
 * 从而保留多组隐藏初态解释，而不是只展示最顺眼的一帧。
 */
export function findAdditionalWitness(
  study: ObservationStudy,
  verdict: RuleVerdictInfo,
  tables: Record<Boundary, NeighborTables>,
): WitnessEvolution | null {
  const size = study.size;
  const n = size * size;
  const known = verdict.witnesses;
  if (known.length === 0) return null;
  const first = known[0];
  for (let i = 0; i < n; i++) {
    // 要求该格取与第一条见证相反的值，得到不同的初态
    const opposite: 0 | 1 = first.grids[0][i] === 1 ? 0 : 1;
    const assumption = new Map<number, 0 | 1>([[i, opposite]]);
    const result = solveRule({
      frames: study.frames, size, key: verdict.key, tables: tables[verdict.boundary],
      workBudget: ASSUMPTION_BUDGET, witnessLimit: 1, assumptions: assumption,
    });
    if (result.status === 'feasible' && result.witnesses.length > 0) {
      const candidate = toWitness(result.witnesses[0], study.frames, size);
      // 确认与所有已知见证都不同
      const distinct = known.every(witness => witness.grids[0].some((value, index) => value !== candidate.grids[0][index]));
      if (distinct) return candidate;
    }
  }
  return null;
}
