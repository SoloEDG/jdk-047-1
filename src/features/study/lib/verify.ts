import type { Grid } from '../../../shared/types';
import { regionAt } from '../../../shared/grid';
import type { CellContradiction, FrameConfirmation, ObservationFrame } from '../model/study';

export interface TransitionSounds {
  births: number;
  deaths: number;
  regionBirths: number[];
  regionDeaths: number[];
}

export function countTransition(input: Grid, output: Grid, size: number): TransitionSounds {
  const regionBirths = [0, 0, 0, 0];
  const regionDeaths = [0, 0, 0, 0];
  let births = 0;
  let deaths = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === 0 && output[i] === 1) {
      births++;
      regionBirths[regionAt(i % size, Math.floor(i / size), size)]++;
    } else if (input[i] === 1 && output[i] === 0) {
      deaths++;
      regionDeaths[regionAt(i % size, Math.floor(i / size), size)]++;
    }
  }
  return { births, deaths, regionBirths, regionDeaths };
}

/** 把第 generation → generation+1 代的实际演化与录像观测逐格、逐声音核对 */
export function confirmTransition(
  generation: number,
  output: Grid,
  observation: ObservationFrame,
  size: number,
  sounds: TransitionSounds,
): FrameConfirmation {
  const cellContradictions: CellContradiction[] = [];
  for (let i = 0; i < output.length; i++) {
    const observed = observation.cells[i];
    if (observed === 0) continue;
    const expected = (observed === 1 ? 1 : 0) as 0 | 1;
    if (output[i] !== expected) {
      cellContradictions.push({ index: i, x: i % size, y: Math.floor(i / size), observed, expected });
    }
  }
  const heard = observation.sound;
  const soundBirths = {
    expected: sounds.births,
    heard: heard.births,
    ok: heard.births === null || heard.births === sounds.births,
  };
  const soundDeaths = {
    expected: sounds.deaths,
    heard: heard.deaths,
    ok: heard.deaths === null || heard.deaths === sounds.deaths,
  };
  const regionContradictions = heard.regions.map((region, r) => ({
    region: r,
    expectedBirths: sounds.regionBirths[r],
    expectedDeaths: sounds.regionDeaths[r],
    heardBirths: region.births,
    heardDeaths: region.deaths,
  })).filter(row =>
    (row.heardBirths !== null && row.heardBirths !== row.expectedBirths)
    || (row.heardDeaths !== null && row.heardDeaths !== row.expectedDeaths));
  const matched = cellContradictions.length === 0 && soundBirths.ok && soundDeaths.ok && regionContradictions.length === 0;
  return { generation, matched, cellContradictions, soundBirths, soundDeaths, regionContradictions };
}
