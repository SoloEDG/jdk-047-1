import type { Boundary } from '../../../shared/types';

export interface NeighborTables {
  /** neighbors[c] = 格子 c 的八个邻居索引（wall 边界下越界邻居被丢弃） */
  neighbors: number[][];
  /** influence[c] = 以 c 为邻居的格子，即 c 的取值变化会牵动哪些中心格的约束 */
  influence: number[][];
}

export function buildNeighborTables(size: number, boundary: Boundary): NeighborTables {
  const neighbors: number[][] = [];
  const influence: number[][] = Array.from({ length: size * size }, () => []);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = y * size + x;
      const list: number[] = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          let nx = x + dx;
          let ny = y + dy;
          if (boundary === 'wrap') {
            nx = (nx + size) % size;
            ny = (ny + size) % size;
            list.push(ny * size + nx);
          } else if (nx >= 0 && nx < size && ny >= 0 && ny < size) {
            list.push(ny * size + nx);
          }
        }
      }
      neighbors.push(list);
      for (const n of list) influence[n].push(c);
    }
  }
  return { neighbors, influence };
}
