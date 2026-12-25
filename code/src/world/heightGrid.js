// The height of a land, worked out once on a grid. The mesh, the player, the creatures, the camera and every
// object read that same grid, so they always agree.
import { WORLD } from '../config.js';
import { clamp } from '../core/math.js';

const { meshHalf, gridStep } = WORLD;
export const GRID = Math.round((meshHalf * 2) / gridStep); // cells per side
const row = GRID + 1;

/** `sculpt(x, z)`: the height at a point, in the coordinates of the land. */
export function createHeightGrid(sculpt) {
  const heights = new Float32Array(row * row);
  for (let j = 0; j < row; j++) for (let i = 0; i < row; i++) heights[j * row + i] = sculpt(i * gridStep - meshHalf, j * gridStep - meshHalf);
  /** Height of the surface, exactly as drawn: the grid cells are split like the mesh. */
  function at(x, z) {
    const gx = clamp((x + meshHalf) / gridStep, 0, GRID - 1e-4);
    const gz = clamp((z + meshHalf) / gridStep, 0, GRID - 1e-4);
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const u = gx - i;
    const v = gz - j;
    const k = j * row + i;
    const b = heights[k + 1];
    const c = heights[k + row];
    if (u + v <= 1) {
      const a = heights[k];
      return a + (b - a) * u + (c - a) * v;
    }
    const d = heights[k + row + 1];
    return d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }
  return {
    heights, at,
    /** Rise over run. */
    slope(x, z) {
      const e = 0.4;
      return Math.hypot(at(x + e, z) - at(x - e, z), at(x, z + e) - at(x, z - e)) / (2 * e);
    },
  };
}

/** The same surface, worked out only where somebody asks: the ground as it was when the lands were smaller. */
export function createFormerGround(sculpt) {
  const heights = new Map();
  const corner = (i, j) => {
    const k = j * row + i;
    let h = heights.get(k);
    if (h === undefined) heights.set(k, h = Math.fround(sculpt(i * gridStep - meshHalf, j * gridStep - meshHalf)));
    return h;
  };
  function at(x, z) {
    const gx = clamp((x + meshHalf) / gridStep, 0, GRID - 1e-4);
    const gz = clamp((z + meshHalf) / gridStep, 0, GRID - 1e-4);
    const [i, j] = [Math.floor(gx), Math.floor(gz)];
    const [u, v] = [gx - i, gz - j];
    const [b, c] = [corner(i + 1, j), corner(i, j + 1)];
    if (u + v <= 1) {
      const a = corner(i, j);
      return a + (b - a) * u + (c - a) * v;
    }
    const d = corner(i + 1, j + 1);
    return d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }
  const e = 0.4;
  return { at, slope: (x, z) => Math.hypot(at(x + e, z) - at(x - e, z), at(x, z + e) - at(x, z - e)) / (2 * e) };
}

/** Rounded-square radius: equal to WORLD.limit where the outer cliffs begin. */
export function edgeRadius(x, z) {
  return (x ** 4 + z ** 4) ** 0.25;
}
