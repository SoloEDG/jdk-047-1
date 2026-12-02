import type { Boundary, Rule } from '../../../shared/types';
import { regionAt } from '../../../shared/grid';
import type { ObservationFrame } from '../model/study';
import type { NeighborTables } from './neighbors';

export const UNKNOWN = -1;
export const DEAD = 0;
export const ALIVE = 1;

// 位域标记：第 0 位 = 死可达，第 1 位 = 活可达；3 = 活死皆可（未知）
const DOM_DEAD = 1;
const DOM_ALIVE = 2;
const DOM_BOTH = 3;

export interface RuleKey {
  birthMask: number;
  surviveMask: number;
  boundary: Boundary;
}

export function ruleKeyOf(rule: Rule): RuleKey {
  return {
    birthMask: rule.birth.reduce((mask, n) => mask | (1 << n), 0),
    surviveMask: rule.survive.reduce((mask, n) => mask | (1 << n), 0),
    boundary: rule.boundary,
  };
}

export function keyToRule(key: RuleKey): Rule {
  const expand = (mask: number) => Array.from({ length: 9 }, (_, n) => n).filter(n => (mask & (1 << n)) !== 0);
  return { birth: expand(key.birthMask), survive: expand(key.surviveMask), boundary: key.boundary };
}

export function keyLabel(key: RuleKey): string {
  const expand = (mask: number) => Array.from({ length: 9 }, (_, n) => n).filter(n => (mask & (1 << n)) !== 0).join('');
  return `B${expand(key.birthMask)}/S${expand(key.surviveMask)}`;
}

export function enumerateRuleKeys(boundaryMode: Boundary | 'infer'): RuleKey[] {
  const boundaries: Boundary[] = boundaryMode === 'infer' ? ['wrap', 'wall'] : [boundaryMode];
  const keys: RuleKey[] = [];
  for (const boundary of boundaries) {
    for (let birthMask = 0; birthMask < 512; birthMask++) {
      for (let surviveMask = 0; surviveMask < 512; surviveMask++) {
        keys.push({ birthMask, surviveMask, boundary });
      }
    }
  }
  return keys;
}

export interface SolveOptions {
  frames: ObservationFrame[];
  size: number;
  key: RuleKey;
  tables: NeighborTables;
  workBudget: number;
  witnessLimit: number;
  assumptions?: Map<number, 0 | 1>;
  isAborted?: () => boolean;
}

export type SolveStatus = 'feasible' | 'contradiction' | 'undecided';

export interface SolveResult {
  status: SolveStatus;
  witnesses: Uint8Array[];
  work: number;
  reason: string | null;
}

const OK = 0;
const CONFLICT = 1;
const ABORT = 2;

/**
 * 时空 CSP：变量是 (格子, 代)，域为 {死, 活} 的 2 位位域。
 * 弧 (t,c) 用同一条规则把第 t 代中心与邻域、第 t+1 代输出贯穿，做双向 AC-3：
 * 前向按可达邻居元组裁剪输出域，反向裁剪中心输入域。弧修订是纯裁剪（域只与可达集相交），
 * 因此健全；剩余双值格由回溯补全，每条见证都是贯穿所有代的同一条隐藏细胞链。
 * 预算耗尽返回 undecided，规则不被排除。
 */
export function solveRule(options: SolveOptions): SolveResult {
  const { frames, size, key, tables, workBudget, witnessLimit } = options;
  const G = frames.length;
  const N = size * size;
  const total = G * N;
  const birthMask = key.birthMask;
  const surviveMask = key.surviveMask;

  const dom = new Uint8Array(total).fill(DOM_BOTH);
  for (let t = 0; t < G; t++) {
    for (let i = 0; i < N; i++) {
      const observed = frames[t].cells[i];
      if (observed === 1) dom[t * N + i] = DOM_ALIVE;
      else if (observed === 2) dom[t * N + i] = DOM_DEAD;
    }
  }
  if (options.assumptions) {
    for (const [flat, value] of options.assumptions) {
      const t = Math.floor(flat / N);
      const index = flat % N;
      if (t >= G) return { status: 'contradiction', witnesses: [], work: 0, reason: '揭示假设超出录像代数' };
      const required = value === ALIVE ? DOM_ALIVE : DOM_DEAD;
      const current = dom[t * N + index];
      if ((current & required) === 0) return { status: 'contradiction', witnesses: [], work: 0, reason: '揭示假设与已知观测相争' };
      dom[t * N + index] = required;
    }
  }

  const regionOfCell = new Uint8Array(N);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) regionOfCell[y * size + x] = regionAt(x, y, size);

  const witnesses: Uint8Array[] = [];
  let work = 0;
  let aborted = false;
  let reason: string | null = null;

  function tick(): boolean {
    if (++work % 8192 === 0 && (work > workBudget || options.isAborted?.())) { aborted = true; return true; }
    return false;
  }

  // 可复用的邻居计数可达标记（最多 8 邻居 + 1）
  const countReachable = new Uint8Array(9);

  /** 计算某层某格邻居的可达活邻数集合，写入 countReachable 并返回最大计数 */
  function neighborCountSet(t: number, c: number): number {
    const ns = tables.neighbors[c];
    countReachable.fill(0);
    countReachable[0] = 1;
    let maxCount = 0;
    for (const n of ns) {
      const neighborDom = dom[t * N + n];
      const canDead = (neighborDom & DOM_DEAD) !== 0;
      const canAlive = (neighborDom & DOM_ALIVE) !== 0;
      for (let count = maxCount; count >= 0; count--) {
        if (countReachable[count] === 0) continue;
        if (canAlive) { countReachable[count + 1] = 1; if (count + 1 > maxCount) maxCount = count + 1; }
        if (!canDead) countReachable[count] = 0;
      }
      if (tick()) break;
    }
    return maxCount;
  }

  /** 弧 (t,c) 前向修订：返回可达输出位域，0 表示无支撑 */
  function reachableOutput(t: number, c: number): number {
    const centerDom = dom[t * N + c];
    const maxCount = neighborCountSet(t, c);
    let out = 0;
    for (let count = 0; count <= maxCount; count++) {
      if (countReachable[count] === 0) continue;
      if (centerDom & DOM_DEAD) out |= ((birthMask >> count) & 1) ? DOM_ALIVE : DOM_DEAD;
      if (centerDom & DOM_ALIVE) out |= ((surviveMask >> count) & 1) ? DOM_ALIVE : DOM_DEAD;
      if (out === DOM_BOTH) break;
    }
    return out;
  }

  /** 弧 (t,c) 反向修订：给定输出域，中心输入各取值是否仍有支撑 */
  function reachableCenter(t: number, c: number, outDom: number): number {
    const maxCount = neighborCountSet(t, c);
    let center = 0;
    for (const centerVal of [DOM_DEAD, DOM_ALIVE] as const) {
      const mask = centerVal === DOM_ALIVE ? surviveMask : birthMask;
      let supported = false;
      for (let count = 0; count <= maxCount; count++) {
        if (countReachable[count] === 0) continue;
        const goesAlive = ((mask >> count) & 1) === 1;
        if (goesAlive && (outDom & DOM_ALIVE) !== 0) supported = true;
        if (!goesAlive && (outDom & DOM_DEAD) !== 0) supported = true;
        if (supported) break;
      }
      if (supported) center |= centerVal;
    }
    return center;
  }

  /** 声音基数安全区间剪枝，精确核对留给 simulateFromG0 */
  function soundPrune(): 0 | 1 | 2 {
    for (let t = 0; t < G - 1; t++) {
      let birthMin = 0, deathMin = 0, birthCap = 0, deathCap = 0;
      const rBirthMin = [0, 0, 0, 0], rDeathMin = [0, 0, 0, 0];
      const rBirthCap = [0, 0, 0, 0], rDeathCap = [0, 0, 0, 0];
      for (let c = 0; c < N; c++) {
        const inDom = dom[t * N + c];
        const outDom = dom[(t + 1) * N + c];
        const inSingle = inDom !== DOM_BOTH;
        const outSingle = outDom !== DOM_BOTH;
        const inAlive = (inDom & DOM_ALIVE) !== 0;
        const outAlive = (outDom & DOM_ALIVE) !== 0;
        const region = regionOfCell[c];
        const birthPossible = (inDom & DOM_DEAD) !== 0 && (outDom & DOM_ALIVE) !== 0;
        const deathPossible = (inDom & DOM_ALIVE) !== 0 && (outDom & DOM_DEAD) !== 0;
        const birthForced = inSingle && outSingle && !inAlive && outAlive;
        const deathForced = inSingle && outSingle && inAlive && !outAlive;
        if (birthPossible) { birthCap++; rBirthCap[region]++; if (birthForced) { birthMin++; rBirthMin[region]++; } }
        if (deathPossible) { deathCap++; rDeathCap[region]++; if (deathForced) { deathMin++; rDeathMin[region]++; } }
      }
      const sound = frames[t].sound;
      if (sound.births !== null && (sound.births < birthMin || sound.births > birthCap)) {
        reason = `第 ${t}→${t + 1} 代听到的出生数 ${sound.births} 落在可能区间 [${birthMin}, ${birthCap}] 之外`;
        return CONFLICT;
      }
      if (sound.deaths !== null && (sound.deaths < deathMin || sound.deaths > deathCap)) {
        reason = `第 ${t}→${t + 1} 代听到的消亡数 ${sound.deaths} 落在可能区间 [${deathMin}, ${deathCap}] 之外`;
        return CONFLICT;
      }
      for (let r = 0; r < 4; r++) {
        const region = sound.regions[r];
        if (!region) continue;
        if (region.births !== null && (region.births < rBirthMin[r] || region.births > rBirthCap[r])) {
          reason = `第 ${t}→${t + 1} 代第 ${r + 1} 区出生数 ${region.births} 超出可能区间 [${rBirthMin[r]}, ${rBirthCap[r]}]`;
          return CONFLICT;
        }
        if (region.deaths !== null && (region.deaths < rDeathMin[r] || region.deaths > rDeathCap[r])) {
          reason = `第 ${t}→${t + 1} 代第 ${r + 1} 区消亡数 ${region.deaths} 超出可能区间 [${rDeathMin[r]}, ${rDeathCap[r]}]`;
          return CONFLICT;
        }
      }
      if (tick()) return ABORT;
    }
    return OK;
  }

  function ac3(): 0 | 1 | 2 {
    // 工作队列：元素 = t*N+c 表示弧 (t,c)。初始全部入队，之后仅重查受影响弧。
    const queue: number[] = [];
    const inQueue = new Uint8Array(total);
    const enqueueArc = (t: number, c: number) => {
      if (t >= G - 1) return;
      const flat = t * N + c;
      if (inQueue[flat] === 0) { inQueue[flat] = 1; queue.push(flat); }
    };
    for (let t = 0; t < G - 1; t++) for (let c = 0; c < N; c++) enqueueArc(t, c);

    while (queue.length > 0) {
      if (tick()) return ABORT;
      const flat = queue.pop()!;
      inQueue[flat] = 0;
      const t = Math.floor(flat / N);
      const c = flat % N;
      const outFlat = (t + 1) * N + c;
      const reachable = reachableOutput(t, c);
      if (aborted) return ABORT;
      if (reachable === 0) { reason = `第 ${t + 1} 代格 (${c % size}, ${Math.floor(c / size)}) 无可达取值`; return CONFLICT; }
      const beforeOut = dom[outFlat];
      const afterOut = beforeOut & reachable;
      if (afterOut === 0) { reason = `第 ${t + 1} 代格被规则与邻域共同排除`; return CONFLICT; }
      if (afterOut !== beforeOut) {
        dom[outFlat] = afterOut;
        // 输出变化：重查同层以它为邻居的弧，以及它作为中心的下一条弧
        for (const c2 of tables.influence[c]) enqueueArc(t, c2);
        enqueueArc(t + 1, c);
      }
      // 反向：仅对双值中心裁剪
      if (dom[flat] === DOM_BOTH) {
        const supportedCenter = reachableCenter(t, c, dom[outFlat]);
        if (aborted) return ABORT;
        if (supportedCenter === 0) { reason = `第 ${t} 代格 (${c % size}, ${Math.floor(c / size)}) 输入无支撑`; return CONFLICT; }
        const afterIn = dom[flat] & supportedCenter;
        if (afterIn === 0) return CONFLICT;
        if (afterIn !== dom[flat]) {
          dom[flat] = afterIn;
          // 中心输入变化：重查同层以它为邻居的弧
          for (const c2 of tables.influence[c]) enqueueArc(t, c2);
        }
      }
    }
    const sound = soundPrune();
    return sound;
  }

  function chooseG0Variable(): number {
    let best = -1;
    let bestScore = -1;
    for (let index = 0; index < N; index++) {
      if (dom[index] !== DOM_BOTH) continue;
      let score = 0;
      for (const n of tables.neighbors[index]) if (dom[n] !== DOM_BOTH) score++;
      if (score > bestScore) { bestScore = score; best = index; }
    }
    return best;
  }

  /** G0 全部单值后，确定性模拟整条轨迹并核对观测与声音 */
  function simulateFromG0(): Uint8Array | null {
    const flat = new Uint8Array(total);
    for (let i = 0; i < N; i++) flat[i] = (dom[i] & DOM_ALIVE) !== 0 ? ALIVE : DEAD;
    for (let t = 0; t < G - 1; t++) {
      let births = 0, deaths = 0;
      const rBirths = [0, 0, 0, 0], rDeaths = [0, 0, 0, 0];
      for (let c = 0; c < N; c++) {
        let count = 0;
        for (const n of tables.neighbors[c]) count += flat[t * N + n];
        const centerAlive = flat[t * N + c] === ALIVE;
        const mask = centerAlive ? surviveMask : birthMask;
        const value = ((mask >> count) & 1) === 1 ? ALIVE : DEAD;
        flat[(t + 1) * N + c] = value;
        const region = regionOfCell[c];
        if (!centerAlive && value === ALIVE) { births++; rBirths[region]++; }
        else if (centerAlive && value === DEAD) { deaths++; rDeaths[region]++; }
        if (tick()) return null;
      }
      const sound = frames[t].sound;
      if (sound.births !== null && sound.births !== births) { reason = `第 ${t}→${t + 1} 代出生数 ${births} 与听到的 ${sound.births} 不符`; return null; }
      if (sound.deaths !== null && sound.deaths !== deaths) { reason = `第 ${t}→${t + 1} 代消亡数 ${deaths} 与听到的 ${sound.deaths} 不符`; return null; }
      for (let r = 0; r < 4; r++) {
        const region = sound.regions[r];
        if (!region) continue;
        if (region.births !== null && region.births !== rBirths[r]) { reason = `第 ${t}→${t + 1} 代第 ${r + 1} 区出生数不符`; return null; }
        if (region.deaths !== null && region.deaths !== rDeaths[r]) { reason = `第 ${t}→${t + 1} 代第 ${r + 1} 区消亡数不符`; return null; }
      }
    }
    // 与所有已知观测逐格核对
    for (let t = 0; t < G; t++) {
      for (let i = 0; i < N; i++) {
        const observed = frames[t].cells[i];
        if (observed !== 0 && flat[t * N + i] !== (observed === 1 ? ALIVE : DEAD)) {
          reason = `第 ${t} 代格 (${i % size}, ${Math.floor(i / size)}) 与已知观测相争`;
          return null;
        }
      }
    }
    return flat;
  }

  // 生命类规则的整条轨迹由第 0 代唯一决定：回溯只在 G0 的双值格上分支，
  // AC-3 在每次赋值后连锁裁剪；G0 定案后用确定性模拟核对整条轨迹。
  function dfs(): 0 | 1 | 2 {
    if (work > workBudget || options.isAborted?.()) { aborted = true; return ABORT; }
    const snapshot = dom.slice();
    const propagated = ac3();
    if (propagated === ABORT) { dom.set(snapshot); return ABORT; }
    if (propagated === CONFLICT) { dom.set(snapshot); return OK; }
    const target = chooseG0Variable();
    if (target < 0) {
      const flat = simulateFromG0();
      dom.set(snapshot);
      if (aborted) return ABORT;
      if (flat) {
        witnesses.push(flat);
        if (witnesses.length >= witnessLimit) return OK;
      }
      return OK;
    }
    let outcome: 0 | 1 | 2 = OK;
    for (const value of [DOM_DEAD, DOM_ALIVE] as const) {
      dom.set(snapshot);
      dom[target] = value;
      outcome = dfs();
      if (outcome === ABORT) return ABORT;
      if (witnesses.length >= witnessLimit) return OK;
    }
    dom.set(snapshot);
    return outcome;
  }

  const finalResult = dfs();
  if (witnesses.length > 0) return { status: 'feasible', witnesses, work, reason: null };
  if (finalResult === ABORT || aborted) return { status: 'undecided', witnesses: [], work, reason: '计算预算内无法判定，该规则尚未排除' };
  return { status: 'contradiction', witnesses: [], work, reason: reason ?? '与整段观测不相容' };
}
