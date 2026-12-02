import { useMemo, useRef, useState } from 'react';
import type { CellObservation } from '../model/study';
import { MAX_STUDY_GENERATIONS } from '../model/study';
import type { StudyController } from '../model/useStudy';
import { ObservationCanvas } from './ObservationCanvas';
import { SoundEditor } from './SoundEditor';
import { MiniGrid } from './MiniGrid';
import type { RuleVerdictInfo } from '../lib/inference';

interface Props {
  controller: StudyController;
  onSendToStage: (ruleLabel: string) => void;
}

const stateLabels: Record<CellObservation, string> = { 0: '遮挡', 1: '已知活格', 2: '已知空格' };
const boundaryOptions: { value: 'infer' | 'wrap' | 'wall'; label: string }[] = [
  { value: 'infer', label: '参与辨识（两种都试）' },
  { value: 'wrap', label: '锁定 · 环绕相接' },
  { value: 'wall', label: '锁定 · 边缘外全空' },
];
const RULE_PAGE = 12;

export function StudyPanel({ controller, onSendToStage }: Props) {
  const { state } = controller;
  const { study, report, inferring } = state;
  const frame = study.frames[state.activeFrame];
  const [page, setPage] = useState(0);
  const importInput = useRef<HTMLInputElement>(null);

  const feasible = report?.feasible ?? [];
  const undecided = report?.undecided ?? [];
  const selected = state.selectedRule;
  const shownRules = useMemo(() => [...feasible, ...undecided], [feasible, undecided]);
  const pageCount = Math.max(1, Math.ceil(shownRules.length / RULE_PAGE));
  const visibleRules = shownRules.slice(page * RULE_PAGE, page * RULE_PAGE + RULE_PAGE);
  const recommendation = report?.recommendation ?? null;

  function paintTool(value: CellObservation) {
    return <button key={value} disabled={!recommendation || recommendation.frame !== state.activeFrame} onClick={() => {
      if (recommendation && recommendation.frame === state.activeFrame) controller.setCellState(recommendation.cellIndex, value);
    }}>推荐格标为{stateLabels[value]}</button>;
  }

  return <section className="study-panel" aria-label="观测研究台">
    <div className="study-header">
      <div><span className="eyebrow">OBSERVATION BENCH</span><h2>观测研究台</h2><p className="hint">逐代标注录像里看清的格子与听到的数量，辨认实际使用的出生与存活规则。</p></div>
      <div className="study-toolbar">
        <button disabled={inferring} onClick={controller.runStudyInference}>开始辨识</button>
        <button disabled={!inferring} onClick={controller.stopInference}>中止计算</button>
        <button disabled={inferring} onClick={controller.exportStudy}>导出观测</button>
        <button disabled={inferring} onClick={() => importInput.current?.click()}>导入观测</button>
        <button disabled={inferring} onClick={controller.resetStudy}>新建研究</button>
        <input ref={importInput} type="file" hidden accept=".json,application/json" onChange={async event => {
          const file = event.target.files?.[0];
          if (file) controller.importStudyText(await file.text());
          event.target.value = '';
        }} />
      </div>
    </div>

    <div className="study-workspace">
      <div className="study-canvas-col">
        <div className="frame-nav">
          <button disabled={state.activeFrame === 0} onClick={() => controller.setActiveFrame(state.activeFrame - 1)}>← 上代</button>
          <span className="mono">第 {state.activeFrame} 代 / 共 {study.frames.length} 代</span>
          <button disabled={state.activeFrame >= study.frames.length - 1} onClick={() => controller.setActiveFrame(state.activeFrame + 1)}>下代 →</button>
          <button disabled={inferring || study.frames.length >= MAX_STUDY_GENERATIONS} onClick={controller.addFrame}>增加一代</button>
          <button disabled={inferring || study.frames.length <= 1} onClick={controller.removeFrame}>删除本代</button>
          <button disabled={inferring} onClick={controller.clearFrame}>清空本代标注</button>
        </div>
        <div className="canvas-frame study-canvas-frame">
          <ObservationCanvas cells={frame.cells} size={study.size} activeFrame={state.activeFrame}
            highlight={recommendation ? { frame: recommendation.frame, cellIndex: recommendation.cellIndex } : null}
            disabled={inferring} onCycle={controller.cycleCell} />
        </div>
        <div className="paint-tools">
          <span>点击格子在 遮挡 → 活格 → 空格 间循环；推荐格（橙框）快捷填：</span>
          <div>{([0, 1, 2] as CellObservation[]).map(paintTool)}</div>
        </div>
        <div className="legend-row">
          <span><i className="obs-dot occluded"/>遮挡未知</span>
          <span><i className="obs-dot alive"/>已知活格</span>
          <span><i className="obs-dot dead"/>已知空格</span>
          <span><i className="obs-dot target"/>推荐揭示</span>
        </div>
        <div className="boundary-row">
          <label className="inline-label">边界方式
            <select value={study.boundaryMode} disabled={inferring}
              onChange={event => controller.setBoundaryMode(event.target.value as 'infer' | 'wrap' | 'wall')}>
              {boundaryOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        </div>
        <SoundEditor sound={frame.sound} onTotal={controller.setSound} onRegion={controller.setRegionSound} />
      </div>

      <aside className="study-side">
        <div className="panel study-result-panel">
          <div className="section-heading"><h2>辨识结果</h2><span role="status" className="mono rule-code">{inferring ? '计算中' : '就绪'}</span></div>
          {!report && <p className="empty-takes">标注至少两代后开始辨识。遮挡格不会被逐帧独立补图，同一条隐藏细胞链必须贯穿相邻代。</p>}
          {report && <div className="verdict-summary">
            <div><strong>{report.feasible.length}</strong><span>符合规则</span></div>
            <div><strong>{report.undecided.length}</strong><span>尚未判定</span></div>
            <div><strong>{report.excluded.length}</strong><span>已排除</span></div>
            <div><strong>{report.totalRules}</strong><span>候选总数</span></div>
          </div>}
          {report && report.aborted && <p className="hint warn-hint">计算在预算内中止：已排除 {report.excluded.length} 条，其余 {report.feasible.length + report.undecided.length} 条保留，尚未判定不等于不符合。</p>}
          {report && report.feasible.length === 0 && report.undecided.length === 0 && <p className="hint warn-hint">没有规则能同时满足整段证据，相争的观测可在演奏对照中逐代查看。</p>}
          <p className="hint">{state.status}</p>
        </div>

        {report && recommendation && <div className="panel recommend-panel">
          <div className="section-heading"><h2>推荐揭格</h2><span className="mono rule-code">最坏剩 {recommendation.worstCaseRemaining}</span></div>
          <p className="hint">{recommendation.rationale}{recommendation.exact ? '' : '（部分精确计算未完成，为启发式建议）'}</p>
          <div className="reveal-actions">
            <button disabled={inferring} onClick={() => { controller.setActiveFrame(recommendation.frame); controller.setCellState(recommendation.cellIndex, 1); }}>标为已知活格</button>
            <button disabled={inferring} onClick={() => { controller.setActiveFrame(recommendation.frame); controller.setCellState(recommendation.cellIndex, 2); }}>标为已知空格</button>
          </div>
          <div className="evidence-list">
            {recommendation.evidence.map((witness, index) => <div className="evidence-card" key={recommendation.evidenceLabels[index]}>
              <div className="evidence-head"><strong>{recommendation.evidenceLabels[index]}</strong>
                <span className="mono">出 {witness.births[recommendation.frame] ?? 0} / 亡 {witness.deaths[recommendation.frame] ?? 0}</span></div>
              <MiniGrid grid={witness.grids[recommendation.frame]} size={study.size} highlightCell={recommendation.cellIndex} />
            </div>)}
          </div>
          <p className="hint">两条完整演化在推荐格上取值相反：无论揭开是活是空，都按最坏情形下剩余规则最少来选位。</p>
        </div>}

        {report && shownRules.length > 0 && <div className="panel rule-list-panel">
          <div className="section-heading"><h2>保留的规则与解释</h2>
            <span className="mono rule-code">{page + 1}/{pageCount}</span></div>
          <div className="rule-pager">
            <button disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - 1))}>上一页</button>
            <button disabled={page >= pageCount - 1} onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))}>下一页</button>
          </div>
          <div className="rule-rows">
            {visibleRules.map(verdict => <button key={`${verdict.label}-${verdict.boundary}`}
              className={`rule-row ${selected?.label === verdict.label && selected.boundary === verdict.boundary ? 'active' : ''} ${verdict.status === 'undecided' ? 'undecided' : ''}`}
              onClick={() => controller.setSelectedRule(verdict)}>
              <span className="mono">{verdict.label}</span>
              <small>{verdict.boundary === 'wrap' ? '环绕' : '边墙'} · {verdict.status === 'undecided' ? '尚未判定' : `${verdict.witnesses.length} 条隐藏链`}</small>
            </button>)}
          </div>
          {selected && <RuleDetail verdict={selected} witnessIndex={state.selectedWitness}
            onWitness={controller.setSelectedWitness} onSend={() => onSendToStage(ruleKey(selected))}
            onSeekAnother={() => controller.seekAnotherWitness(selected)} />}
        </div>}

        {report && report.excluded.length > 0 && <details className="panel excluded-panel">
          <summary>已排除规则（{report.excluded.length} 条，点击展开首条相争证据）</summary>
          <ul>
            {report.excluded.slice(0, 30).map(verdict => <li key={`${verdict.label}-${verdict.boundary}`}>
              <span className="mono">{verdict.label}</span><small>{verdict.boundary === 'wrap' ? '环绕' : '边墙'}：{verdict.reason}</small>
            </li>)}
            {report.excluded.length > 30 && <li className="hint">其余 {report.excluded.length - 30} 条可在导出的观测文件中重算查看。</li>}
          </ul>
        </details>}
      </aside>
    </div>
  </section>;
}

function ruleKey(verdict: RuleVerdictInfo): string {
  return `${verdict.label}-${verdict.boundary}`;
}

function RuleDetail({ verdict, witnessIndex, onWitness, onSend, onSeekAnother }: {
  verdict: RuleVerdictInfo;
  witnessIndex: number;
  onWitness: (index: number) => void;
  onSend: () => void;
  onSeekAnother: () => void;
}) {
  const witness = verdict.witnesses[witnessIndex] ?? verdict.witnesses[0];
  if (!witness) {
    return <div className="rule-detail"><p className="hint warn-hint">该规则在预算内尚未判定，也未求得完整隐藏链；增加揭示或放宽预算后重算。</p></div>;
  }
  return <div className="rule-detail">
    <div className="detail-head">
      <strong className="mono">{verdict.label} · {verdict.boundary === 'wrap' ? '环绕边界' : '边墙边界'}</strong>
      <button onClick={onSend}>送入演奏并逐代对照</button>
    </div>
    <div className="witness-actions">
      {verdict.witnesses.length > 1 && <div className="witness-switch">
        <span>隐藏初态解释：</span>
        {verdict.witnesses.map((_, index) => <button key={index} className={index === witnessIndex ? 'active' : ''}
          onClick={() => onWitness(index)}>解释 {index + 1}</button>)}
      </div>}
      <button className="seek-witness" onClick={onSeekAnother}>再求一条不同隐藏链</button>
    </div>
    <p className="hint">同一规则可能存在多组贯穿全部代的隐藏细胞链，全部保留，不取最顺眼的一帧。</p>
    <div className="witness-strip">
      {witness.grids.map((grid, generation) => <div className="witness-frame" key={generation}>
        <MiniGrid grid={grid} size={Math.round(Math.sqrt(grid.length))} />
        <small className="mono">G{generation}{generation < witness.births.length ? ` · 出${witness.births[generation]}/亡${witness.deaths[generation]}` : ''}</small>
      </div>)}
    </div>
  </div>;
}
