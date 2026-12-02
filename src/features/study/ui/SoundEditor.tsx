import type { SoundCount } from '../model/study';

interface Props {
  sound: SoundCount;
  onTotal: (field: 'births' | 'deaths', value: number | null) => void;
  onRegion: (region: number, field: 'births' | 'deaths', value: number | null) => void;
}

const regionNames = ['钟琴区', '拨弦区', '低音区', '打击区'];

function parseInput(raw: string): number | null {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 576) return null;
  return value;
}

export function SoundEditor({ sound, onTotal, onRegion }: Props) {
  return <div className="sound-editor">
    <div className="sound-row sound-total">
      <span>全场听到</span>
      <label>出生 <input type="number" min={0} max={576} placeholder="?"
        value={sound.births ?? ''} onChange={event => onTotal('births', parseInput(event.target.value))} /></label>
      <label>消亡 <input type="number" min={0} max={576} placeholder="?"
        value={sound.deaths ?? ''} onChange={event => onTotal('deaths', parseInput(event.target.value))} /></label>
    </div>
    <div className="sound-regions">
      {regionNames.map((name, region) => <div className="sound-row" key={name}>
        <span>{name}</span>
        <label>出 <input type="number" min={0} max={576} placeholder="?"
          value={sound.regions[region].births ?? ''}
          onChange={event => onRegion(region, 'births', parseInput(event.target.value))} /></label>
        <label>亡 <input type="number" min={0} max={576} placeholder="?"
          value={sound.regions[region].deaths ?? ''}
          onChange={event => onRegion(region, 'deaths', parseInput(event.target.value))} /></label>
      </div>)}
    </div>
    <p className="hint">留空或 ? 表示当时没有听清；同样的声音可能对应不同规则，未听清不会强行排除。</p>
  </div>;
}
