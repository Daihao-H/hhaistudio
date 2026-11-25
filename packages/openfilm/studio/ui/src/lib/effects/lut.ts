/**
 * LUT import (`.cube`), and the two things a browser can honestly do with one.
 *
 * CSS and SVG cannot execute a 3D LUT, so a `.cube` is read and reduced to what an SVG filter can carry: a 3×4
 * colour matrix (the best affine fit over every grid point, which captures channel mixing and hue shifts) followed by
 * one tone curve per channel (sampled along the grey axis). `encodeLut` keeps that reduction — about 350 bytes — in a
 * string parameter, instead of the 700 KB a 33³ cube would add to film.html.
 *
 * Pure: no DOM, no React, so node:test runs it.
 */
import { CURVE_SAMPLES, clamp01, round, sampleInput, type RgbTables } from './color-tables.ts';

/** A parsed `.cube`: `size³` RGB triples for a 3D LUT (red varying fastest), `size` triples for a 1D one. */
export type CubeLut = { title: string; size: number; dim: 1 | 3; data: number[] };

/** A data line starts with a number; every other line is a keyword (`LUT_3D_SIZE`, `DOMAIN_MIN`, …) or junk. */
const DATA_LINE = /^[-+.\d]/;

/** Read a `.cube` the exporter wrote. Unknown keywords are skipped; a truncated or malformed table is rejected. */
export function parseCube(text: string): CubeLut | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  let title = '';
  let size = 0;
  let dim: 1 | 3 = 3;
  const data: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const keyword = line.toUpperCase();
    if (keyword.startsWith('TITLE')) {
      const quoted = /"([^"]*)"/.exec(line);
      if (quoted) title = quoted[1]!.trim();
      continue;
    }
    if (keyword.startsWith('LUT_3D_SIZE')) {
      size = Number(line.split(/\s+/)[1]);
      dim = 3;
      continue;
    }
    if (keyword.startsWith('LUT_1D_SIZE')) {
      size = Number(line.split(/\s+/)[1]);
      dim = 1;
      continue;
    }
    if (!DATA_LINE.test(line)) continue;
    const parts = line.split(/\s+/).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some((value) => !Number.isFinite(value))) continue;
    data.push(parts[0]!, parts[1]!, parts[2]!);
  }
  if (!Number.isInteger(size) || size < 2) return null;
  if (data.length !== size ** dim * 3) return null;
  return { title, size, dim, data };
}

/** The grid input of entry `index`, in 0–1, read from the `.cube` ordering (red fastest). */
function gridOf(cube: CubeLut, index: number): [number, number, number] {
  const last = cube.size - 1;
  if (cube.dim === 1) {
    const x = index / last;
    return [x, x, x];
  }
  return [
    (index % cube.size) / last,
    (Math.floor(index / cube.size) % cube.size) / last,
    (Math.floor(index / (cube.size * cube.size)) % cube.size) / last,
  ];
}

/** The index of the grey-axis entry closest to input `x`. */
function grayIndex(cube: CubeLut, x: number): number {
  const i = Math.round(x * (cube.size - 1));
  return cube.dim === 1 ? i : i + i * cube.size + i * cube.size * cube.size;
}

/**
 * The LUT's tone response per channel, sampled along the grey axis: what an imported look does to a neutral ramp.
 * One table per channel, at `CURVE_SAMPLES` inputs.
 */
export function lutTables(cube: CubeLut): RgbTables {
  const channel = (c: 0 | 1 | 2): number[] => Array.from({ length: CURVE_SAMPLES }, (_, i) => {
    const base = grayIndex(cube, sampleInput(i)) * 3;
    return round(clamp01(cube.data[base + c] ?? sampleInput(i)));
  });
  return { r: channel(0), g: channel(1), b: channel(2) };
}

/** The identity 3×4 matrix, row-major: R, G, B, each `[r, g, b, offset]`. */
const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** Gaussian elimination with partial pivoting; `null` when the system is singular. */
function solve(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const a = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(a[pivot]![col]!) < 1e-9) return null;
    if (pivot !== col) [a[pivot], a[col]] = [a[col]!, a[pivot]!];
    const lead = a[col]![col]!;
    for (let k = col; k <= n; k += 1) a[col]![k] = a[col]![k]! / lead;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row]![col]!;
      if (!factor) continue;
      for (let k = col; k <= n; k += 1) a[row]![k] = a[row]![k]! - factor * a[col]![k]!;
    }
  }
  return a.map((row) => row[n]!);
}

/** A coefficient that would blow a picture out is clamped: a LUT is a look, not a licence to divide by zero. */
const clampCoefficient = (v: number): number => round(Math.max(-4, Math.min(4, Number.isFinite(v) ? v : 0)));

/**
 * The best 3×4 affine fit of the whole LUT, row-major `[r, g, b, offset]` per output channel — a least-squares solve
 * over every grid point. An identity cube fits the identity matrix exactly; a singular solve also falls back to it.
 */
export function lutMatrix(cube: CubeLut): number[] {
  const count = cube.data.length / 3;
  const normal: number[][] = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  const rhs: number[][] = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (let index = 0; index < count; index += 1) {
    const [r, g, b] = gridOf(cube, index);
    const input = [r, g, b, 1];
    for (let i = 0; i < 4; i += 1) {
      for (let c = 0; c < 3; c += 1) rhs[c]![i] = rhs[c]![i]! + input[i]! * (cube.data[index * 3 + c] ?? 0);
      for (let j = 0; j < 4; j += 1) normal[i]![j] = normal[i]![j]! + input[i]! * input[j]!;
    }
  }
  /* a ridge term keeps a nearly-degenerate grid solvable without moving an exact fit */
  for (let i = 0; i < 4; i += 1) normal[i]![i] = normal[i]![i]! + 1e-9;
  const rows = rhs.map((b) => solve(normal, b));
  if (rows.some((row) => row === null)) return [...IDENTITY_MATRIX];
  return rows.flatMap((row) => row!.map(clampCoefficient));
}

/** The separator between a LUT's name, its matrix and its numbers inside one string parameter. */
const LUT_SEPARATOR = '\n';

/** A name that cannot break the parameter's own first line, and is short enough to read on a card. */
function cleanName(name: string): string {
  return String(name ?? '').replace(/[\r\n|]/g, ' ').trim().slice(0, 80);
}

/**
 * What an import writes into the `lut` parameter: the display name, the 3×4 matrix, then the three tables as one CSV.
 * Three short lines, so the reduction can be read back without the original cube.
 */
export function encodeLut(name: string, cube: CubeLut): string {
  const matrix = lutMatrix(cube);
  const tables = lutTables(cube);
  const numbers = [...tables.r, ...tables.g, ...tables.b].map((value) => String(round(value)));
  return `${cleanName(name)}${LUT_SEPARATOR}${matrix.map(String).join(',')}${LUT_SEPARATOR}${numbers.join(',')}`;
}

/** Read an encoded LUT back. Null when the string is absent or a line is not a whole matrix / set of tables. */
export function decodeLut(value: string): { name: string; matrix: number[]; tables: RgbTables } | null {
  if (typeof value !== 'string') return null;
  const lines = value.split(LUT_SEPARATOR);
  if (lines.length < 3) return null;
  const matrix = lines[1]!.split(',').map(Number);
  if (matrix.length !== 12 || matrix.some((number) => !Number.isFinite(number))) return null;
  const numbers = lines.slice(2).join(',').split(',').map(Number);
  if (!numbers.length || numbers.length % 3 !== 0 || numbers.length / 3 < 2) return null;
  if (numbers.some((number) => !Number.isFinite(number))) return null;
  const n = numbers.length / 3;
  return {
    name: lines[0]!,
    matrix,
    tables: { r: numbers.slice(0, n), g: numbers.slice(n, n * 2), b: numbers.slice(n * 2) },
  };
}

/** The display name of an encoded LUT ('' when there is none). */
export function lutNameOf(value: string): string {
  if (typeof value !== 'string') return '';
  const cut = value.indexOf(LUT_SEPARATOR);
  return cut < 0 ? '' : value.slice(0, cut);
}
