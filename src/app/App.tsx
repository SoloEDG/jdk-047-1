import { useEffect, useRef, useState } from 'react';
import type { Performance, Grid, BandDocument, CellEvent } from '../shared/types';
import { frameDocument } from '../shared/copy';
import { gridHash } from '../shared/grid';
import { RulesPanel } from '../features/rules';
import { GridPanel, evolve, makePattern, paintLine } from '../features/grid';
import type { PatternName } from '../features/grid';
import { MappingPanel, createAudioEngine, mapEvents } from '../features/mapping';
import { RhythmPanel, gateNotes, stepDuration } from '../features/rhythm';
import { RecordingPanel, appendConfirmation, appendFrame, createTake, exportPerformance, MAX_FRAMES } from '../features/recording';
import { StudyPanel, useStudy, confirmTransition, countTransition } from '../features/study';
import type { FrameConfirmation, StudyBundle } from '../features/study';
import { useBand } from './useBand';
import { useArchive } from './useArchive';
import { useTransport } from './useTransport';
import { TransportBar } from './TransportBar';

type View = 'stage' | 'study';

export function App() {
  const band = useBand();
  const archive = useArchive();
  const study = useStudy(band.document.size);
  const engine = useRef<ReturnType<typeof createAudioEngine> | null>(null);
  engine.current ??= createAudioEngine();
  const [sound, setSound] = useState(false);
  const audible = useRef(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);
  const [recording, setRecording] = useState(false);
  const take = useRef<Performance | null>(null);
  const [frameCount, setFrameCount] = useState(0);
  const [replaying, setReplaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const replay = useRef<{ take: Performance; index: number; saved: { document: BandDocument; grid: Grid; generation: number } } | null>(null);
  const [view, setView] = useState<View>('stage');
  const [confirmations, setConfirmations] = useState<FrameConfirmation[]>([]);
  const [studyMessage, setStudyMessage] = useState('');
  const stageExplanation = useRef<{ label: string; bundle: StudyBundle } | null>(null);
  const randomSeed = useRef(47);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  useEffect(() => () => { engine.current?.dispose(); }, []);

  function currentBundle(): StudyBundle | undefined {
    if (!stageExplanation.current) return undefined;
    const source = study.state.study;
    return {
      boundaryMode: source.boundaryMode,
      frames: structuredClone(source.frames),
      confirmations: [],
    };
  }

  function finishRecording() {
    if (take.current?.frames.length) archive.store(take.current);
    else archive.setStatus('录制尚未包含演化，可单步或开始演奏。');
    take.current = null;
    setRecording(false);
  }
  function endReplay() {
    const active = replay.current;
    if (active) band.restore(active.saved);
    replay.current = null;
    setReplaying(false);
    archive.setStatus('重放结束，已回到演出前的工作区。');
  }
  function recordConfirmation(confirmation: FrameConfirmation) {
    setConfirmations(previous => [...previous.filter(item => item.generation !== confirmation.generation), confirmation]);
    if (take.current?.study) {
      take.current = appendConfirmation(take.current, confirmation);
    }
  }
  function checkObservation(generation: number, input: Grid, output: Grid, events: CellEvent[]): FrameConfirmation | null {
    const source = stageExplanation.current;
    if (!source) return null;
    const frames = study.state.study.frames;
    const observation = frames[generation];
    if (!observation) return null;
    void events;
    const sounds = countTransition(input, output, band.document.size);
    return confirmTransition(generation, output, observation, band.document.size, sounds);
  }
  function publish(document: BandDocument, input: Grid, generation: number) {
    const output = evolve(input, document.size, document.rule);
    const notes = gateNotes(mapEvents(output.events, document.voices, document.size), document.rhythm, generation);
    band.updateGrid(output.grid, generation + 1);
    band.setEvents(output.events);
    band.setNotes(notes);
    if (audible.current) engine.current?.play(notes);
    const confirmation = checkObservation(generation, input, output.grid, output.events);
    if (confirmation) {
      recordConfirmation(confirmation);
      if (!confirmation.matched) {
        const cells = confirmation.cellContradictions.length;
        const soundBadge = !confirmation.soundBirths.ok || !confirmation.soundDeaths.ok || confirmation.regionContradictions.length > 0 ? '，且声音数量相争' : '';
        setStudyMessage(`第 ${generation}→${generation + 1} 代出现 ${cells} 处格子相争${soundBadge}，演奏已中止；已排除范围保留在研究台。`);
        return { ...output, contradiction: confirmation };
      }
      setStudyMessage(`第 ${generation}→${generation + 1} 代与观测一致（格子与声音全部吻合）。`);
    }
    return output;
  }
  function tick(): number | null {
    const active = replay.current;
    if (active) {
      const frame = active.take.frames[active.index];
      if (!frame) { endReplay(); return null; }
      const document = frameDocument(frame, active.take.size);
      const verified = evolve(frame.input, document.size, document.rule);
      if (gridHash(verified.grid) !== frame.outputHash) {
        endReplay(); archive.setStatus('录制校验失败，已恢复工作区。'); return null;
      }
      band.updateDocument(document);
      const published = publish(document, frame.input, frame.generation);
      if ('contradiction' in published) { transport.stop(); return null; }
      active.index++;
      setReplayIndex(active.index);
      return stepDuration(frame.rhythm);
    }
    const { document, grid, generation } = band.current.current;
    const output = publish(document, grid, generation);
    if ('contradiction' in output) { transport.stop(); return null; }
    if (take.current) {
      take.current = appendFrame(take.current, document, grid, generation, output.grid);
      setFrameCount(take.current.frames.length);
      if (take.current.frames.length === MAX_FRAMES) finishRecording();
    }
    return stepDuration(document.rhythm);
  }
  const transport = useTransport(tick, () => engine.current?.stop());
  async function enableSound(): Promise<boolean> {
    try { await engine.current?.unlock(); return true; }
    catch { archive.setStatus('浏览器未能启动声音，可继续无声演化。'); return false; }
  }
  async function play() {
    if (transport.running) { transport.stop(); return; }
    const token = ++operation.current;
    setBusy(true);
    if (soundRef.current) audible.current = await enableSound();
    if (token === operation.current) transport.start();
    setBusy(false);
  }
  function reset() {
    operation.current++;
    transport.stop();
    if (replay.current) endReplay();
    else { band.updateGrid([...band.current.current.document.seed], 0); band.setEvents([]); band.setNotes([]); setConfirmations([]); }
  }
  function pattern(name: PatternName) {
    transport.stop();
    const document = band.current.current.document;
    const grid = makePattern(name, document.size, randomSeed.current++);
    band.updateDocument({ ...document, seed: [...grid] });
    band.updateGrid(grid, 0); band.setEvents([]); band.setNotes([]);
  }
  function paint(from: number, to: number, value: number) {
    const document = band.current.current.document;
    const grid = paintLine(band.current.current.grid, document.size, from, to, value);
    band.updateGrid(grid);
    if (band.current.current.generation === 0) band.updateDocument({ ...document, seed: [...grid] });
  }
  function beginReplay(selected: Performance) {
    transport.stop();
    replay.current = { take: selected, index: 0, saved: structuredClone(band.current.current) };
    setConfirmations(selected.study ? structuredClone(selected.study.confirmations) : []);
    setReplaying(true); setReplayIndex(0); transport.start();
  }
  function sendToStage(ruleLabel: string) {
    const verdict = study.state.selectedRule;
    if (!verdict) return;
    const picked = study.toStage(verdict, study.state.selectedWitness);
    if (!picked) { setStudyMessage('该解释尚无完整隐藏链，无法送入演奏。'); return; }
    transport.stop();
    const document: BandDocument = {
      ...structuredClone(band.current.current.document),
      rule: picked.rule,
      seed: [...picked.seed],
    };
    band.updateDocument(document);
    band.updateGrid([...picked.seed], 0);
    band.setEvents([]); band.setNotes([]);
    stageExplanation.current = { label: ruleLabel, bundle: currentBundle()! };
    setConfirmations([]);
    setStudyMessage(`已送入解释 ${ruleLabel}（边界 ${picked.rule.boundary === 'wrap' ? '环绕' : '边墙'}），单步或演奏即可逐代对照观测。`);
    setView('stage');
  }
  return <main>
    <header className="page-header"><div className="brand-mark" aria-hidden="true"><span/><span/><span/><span/></div><div className="brand"><span className="eyebrow">CELLULAR BAND</span><h1>细胞自动机乐队</h1></div><p>让规则生长，让变化发声。</p>
      <nav className="view-switch" aria-label="工作台切换">
        <button className={view === 'stage' ? 'active' : ''} onClick={() => setView('stage')}>演奏工作台</button>
        <button className={view === 'study' ? 'active' : ''} onClick={() => setView('study')}>观测研究台</button>
      </nav>
    </header>
    <TransportBar running={transport.running} replaying={replaying} generation={band.generation} sound={sound} busy={busy} onPlay={() => { void play(); }} onStep={() => { tick(); }} onReset={reset} onSound={() => {
      const next = !sound;
      soundRef.current = next;
      setSound(next);
      if (!next) { audible.current = false; engine.current?.stop(); }
      else { void enableSound().then(ok => { if (soundRef.current) audible.current = ok; }); }
    }}/>
    {studyMessage && <div className="study-banner" role="status"><span>{studyMessage}</span><button onClick={() => setStudyMessage('')}>×</button></div>}
    <div style={{ display: view === 'stage' ? 'block' : 'none' }}>
      <div className="workspace"><GridPanel grid={band.grid} size={band.document.size} generation={band.generation} events={band.events} disabled={replaying} onPaint={paint} onPattern={pattern}/><aside><RulesPanel rule={band.document.rule} disabled={replaying} onChange={rule => band.updateDocument({ ...band.current.current.document, rule })}/><MappingPanel voices={band.document.voices} notes={band.notes} disabled={replaying} onChange={voices => band.updateDocument({ ...band.current.current.document, voices })}/></aside></div>
      <RhythmPanel rhythm={band.document.rhythm} voices={band.document.voices} generation={band.generation} disabled={replaying} onChange={rhythm => band.updateDocument({ ...band.current.current.document, rhythm })}/>
      {stageExplanation.current && <ConfirmationStrip confirmations={confirmations} generation={band.generation} totalFrames={study.state.study.frames.length} />}
      <RecordingPanel takes={archive.takes} recording={recording} frameCount={frameCount} replaying={replaying} replayIndex={replayIndex} status={archive.status} attachedStudy={Boolean(take.current?.study)} onRecord={() => {
        if (take.current) finishRecording();
        else { take.current = createTake(band.document.size, currentBundle()); setRecording(true); setFrameCount(0); archive.setStatus(stageExplanation.current ? '录制中，观测证据与逐代确认结果将随演出保存。' : '录制中，演奏或单步以写入每一代。'); }
      }} onReplay={beginReplay} onExport={exportPerformance} onDelete={archive.remove} onImportTake={archive.importTake}/>
    </div>
    <div style={{ display: view === 'study' ? 'block' : 'none' }}>
      <StudyPanel controller={study} onSendToStage={sendToStage} />
    </div>
    <footer className="page-footer"><span>出生与消亡，都是一次演奏。</span><span className="mono">BAND / JDK–047</span></footer>
  </main>;
}

function ConfirmationStrip({ confirmations, generation, totalFrames }: { confirmations: FrameConfirmation[]; generation: number; totalFrames: number }) {
  const latest = confirmations[confirmations.length - 1];
  const matched = confirmations.filter(item => item.matched).length;
  return <section className="panel confirmation-strip" aria-label="观测逐代对照">
    <div className="section-heading"><h2>演奏逐代对照</h2><span className="mono rule-code">{matched}/{confirmations.length} 代吻合 · 观测共 {totalFrames} 代</span></div>
    <div className="confirmation-dots">
      {Array.from({ length: Math.max(0, Math.min(generation, totalFrames - 1)) }, (_, index) => {
        const item = confirmations.find(confirmation => confirmation.generation === index);
        const state = !item ? 'pending' : item.matched ? 'matched' : 'conflict';
        return <span key={index} className={`confirm-dot ${state}`} title={item ? `第 ${index} 代：${item.matched ? '吻合' : '相争'}` : `第 ${index} 代：尚未演奏`}>{index}</span>;
      })}
    </div>
    {latest && !latest.matched && <div className="conflict-detail">
      <p className="hint warn-hint">相争证据：{latest.cellContradictions.length} 个格子的实际状态与录像不符。</p>
      <ul>
        {latest.cellContradictions.slice(0, 8).map(item => <li key={item.index}>格 ({item.x}, {item.y})：观测为 {item.observed === 1 ? '活' : '空'}，规则演化为 {item.expected === 1 ? '活' : '空'}</li>)}
      </ul>
      {!latest.soundBirths.ok && <p className="hint warn-hint">出生数相争：听到 {latest.soundBirths.heard}，实际 {latest.soundBirths.expected}。</p>}
      {!latest.soundDeaths.ok && <p className="hint warn-hint">消亡数相争：听到 {latest.soundDeaths.heard}，实际 {latest.soundDeaths.expected}。</p>}
      {latest.regionContradictions.map(row => <p key={row.region} className="hint warn-hint">第 {row.region + 1} 区声音相争：听到 出{row.heardBirths ?? '?'}/亡{row.heardDeaths ?? '?'}，实际 出{row.expectedBirths}/亡{row.expectedDeaths}。</p>)}
    </div>}
  </section>;
}
