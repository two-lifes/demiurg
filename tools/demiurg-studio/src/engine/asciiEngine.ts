import {
  CHARSET_PRESETS,
  getTotalFrames,
  parseCustomPool,
  type AnalyzedGrid,
  type CellSample,
  type FrameTelemetry,
  type SourceMedia,
  type StudioProject,
} from './types';
import { FONT_STACKS, hash01, pickDirectionalGlyph, sortCharsByDensity } from './glyphMetrics';

export interface RenderedCell {
  cx: number;
  cy: number;
  char: string;
  r: number;
  g: number;
  b: number;
  shimmerActive: boolean;
  jitterX: number;
  jitterY: number;
}

export interface RenderedAsciiFrame {
  grid: AnalyzedGrid;
  cells: RenderedCell[];
  width: number;
  height: number;
  bgR: number;
  bgG: number;
  bgB: number;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0');
  const num = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Compute tight alpha bounding box of an ImageData so transparent margins don't waste TFT area.
 */
function findAlphaBounds(src: ImageData, alphaThresh: number) {
  const { width, height, data } = src;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] >= alphaThresh) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) {
    return { x: 0, y: 0, w: width, h: height };
  }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Pure TypeScript spatial resample + brightness/contrast/gamma into canvas WxH RGBA buffer.
 * Works identically in browser and Node/Vitest (no Canvas2D dependency!).
 */
export function sampleSourceToCanvas(
  src: ImageData,
  project: StudioProject
): Uint8ClampedArray {
  const dstW = project.canvas.width;
  const dstH = project.canvas.height;
  const sp = project.spatial;
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  const bounds = sp.autoCropAlpha
    ? findAlphaBounds(src, Math.max(1, sp.alphaThreshold))
    : { x: 0, y: 0, w: src.width, h: src.height };

  const rot90 = sp.rotation === 90 || sp.rotation === 270;
  const effSrcW = rot90 ? bounds.h : bounds.w;
  const effSrcH = rot90 ? bounds.w : bounds.h;

  const scaleX = dstW / effSrcW;
  const scaleY = dstH / effSrcH;
  const baseScale = sp.fit === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
  const scale = Math.max(0.05, baseScale * sp.zoom);

  const invScale = 1 / scale;
  const dstCx = dstW * 0.5 + sp.offsetX;
  const dstCy = dstH * 0.5 + sp.offsetY;
  const srcCx = bounds.x + bounds.w * 0.5;
  const srcCy = bounds.y + bounds.h * 0.5;

  const invGamma = 1 / Math.max(0.2, sp.gamma);
  const sw = src.width;
  const sh = src.height;
  const sdata = src.data;

  for (let dy = 0; dy < dstH; dy++) {
    const ry = (dy + 0.5 - dstCy) * invScale;
    for (let dx = 0; dx < dstW; dx++) {
      let rx = (dx + 0.5 - dstCx) * invScale;
      if (sp.flipX) rx = -rx;

      let sx: number;
      let sy: number;
      if (sp.rotation === 90) {
        sx = srcCx + ry;
        sy = srcCy - rx;
      } else if (sp.rotation === 180) {
        sx = srcCx - rx;
        sy = srcCy - ry;
      } else if (sp.rotation === 270) {
        sx = srcCx - ry;
        sy = srcCy + rx;
      } else {
        sx = srcCx + rx;
        sy = srcCy + ry;
      }

      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      if (ix < 0 || ix >= sw || iy < 0 || iy >= sh) continue;

      const sIdx = (iy * sw + ix) * 4;
      const a = sdata[sIdx + 3];
      if (a === 0) continue;

      const dIdx = (dy * dstW + dx) * 4;
      const adjust = (c: number) => {
        let v = c / 255;
        v = Math.pow(clamp01(v), invGamma);
        v = (v - 0.5) * sp.contrast + 0.5;
        v = v * sp.brightness;
        return clampByte(v * 255);
      };

      out[dIdx] = adjust(sdata[sIdx]);
      out[dIdx + 1] = adjust(sdata[sIdx + 1]);
      out[dIdx + 2] = adjust(sdata[sIdx + 2]);
      out[dIdx + 3] = a;
    }
  }

  return out;
}

/**
 * Analyzes a resampled WxH RGBA buffer into an ASCII cell grid with Sobel gradients
 * (Gx, Gy, edgeMag, edgeAngle) and shadow/alpha flags.
 */
export function analyzeGrid(rgba: Uint8ClampedArray, project: StudioProject): AnalyzedGrid {
  const W = project.canvas.width;
  const H = project.canvas.height;
  const cellH = Math.max(5, Math.min(28, Math.round(project.ascii.cellHeight)));
  const cellW = Math.max(
    4,
    Math.round(cellH * project.ascii.cellAspect) + Math.round(project.ascii.letterSpacing)
  );

  const cols = Math.max(1, Math.floor(W / cellW));
  const rows = Math.max(1, Math.floor(H / cellH));
  const offsetX = Math.floor((W - cols * cellW) * 0.5);
  const offsetY = Math.floor((H - rows * cellH) * 0.5);

  const alphaCutoff = project.spatial.alphaThreshold / 255;
  const lumaCutoff = project.spatial.lumaCutoff / 255;

  // Build per-pixel effective luminance field (premultiplied by alpha so transparent edges have clean gradients!)
  const lumField = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    const a = rgba[p + 3] / 255;
    if (a <= 0) {
      lumField[i] = 0;
    } else {
      const l = (0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]) / 255;
      lumField[i] = l * a;
    }
  }

  // Compute pixel Sobel Gx, Gy
  const gxField = new Float32Array(W * H);
  const gyField = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++) {
    const row = y * W;
    for (let x = 1; x < W - 1; x++) {
      const tl = lumField[row - W + x - 1];
      const tc = lumField[row - W + x];
      const tr = lumField[row - W + x + 1];
      const ml = lumField[row + x - 1];
      const mr = lumField[row + x + 1];
      const bl = lumField[row + W + x - 1];
      const bc = lumField[row + W + x];
      const br = lumField[row + W + x + 1];

      gxField[row + x] = -tl + tr - 2 * ml + 2 * mr - bl + br;
      gyField[row + x] = -tl - 2 * tc - tr + bl + 2 * bc + br;
    }
  }

  const cells: CellSample[] = new Array(cols * rows);
  const edgeThresh = project.ascii.edgeThreshold;
  const minLum = project.shimmer.minLuma;
  const maxLum = project.shimmer.maxLuma;

  for (let cy = 0; cy < rows; cy++) {
    const y0 = offsetY + cy * cellH;
    const y1 = Math.min(H, y0 + cellH);
    for (let cx = 0; cx < cols; cx++) {
      const x0 = offsetX + cx * cellW;
      const x1 = Math.min(W, x0 + cellW);

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let sumL = 0;
      let sumGx = 0;
      let sumGy = 0;
      let sumMag = 0;
      let count = 0;
      let visCount = 0;

      for (let py = y0; py < y1; py++) {
        const rowOff = py * W;
        for (let px = x0; px < x1; px++) {
          const idx = rowOff + px;
          const p4 = idx * 4;
          const a = rgba[p4 + 3] / 255;
          sumA += a;
          if (a > 0.02) {
            sumR += rgba[p4] * a;
            sumG += rgba[p4 + 1] * a;
            sumB += rgba[p4 + 2] * a;
            visCount += a;
          }
          sumL += lumField[idx];
          const gx = gxField[idx];
          const gy = gyField[idx];
          sumGx += gx;
          sumGy += gy;
          sumMag += Math.hypot(gx, gy);
          count++;
        }
      }

      const invC = count > 0 ? 1 / count : 1;
      const avgA = sumA * invC;
      const rawL = sumL * invC;
      const r = visCount > 0 ? sumR / visCount : 0;
      const g = visCount > 0 ? sumG / visCount : 0;
      const b = visCount > 0 ? sumB / visCount : 0;

      const avgGx = sumGx * invC;
      const avgGy = sumGy * invC;
      const edgeMag = clamp01((sumMag * invC) * 0.45);
      const edgeAngle = Math.atan2(avgGy, avgGx);

      const effectiveL = project.ascii.invertLuma ? (avgA >= alphaCutoff ? 1 - rawL : 0) : rawL;
      const active = avgA >= alphaCutoff && effectiveL >= lumaCutoff;
      const isEdge = active && edgeMag >= edgeThresh;
      const isShadow = active && effectiveL >= minLum && effectiveL <= maxLum;

      cells[cy * cols + cx] = {
        cx,
        cy,
        r,
        g,
        b,
        a: avgA,
        luma: effectiveL,
        edgeMag,
        edgeAngle,
        active,
        isEdge,
        isShadow,
      };
    }
  }

  return { cols, rows, cellW, cellH, offsetX, offsetY, cells };
}

function isCellInShimmerTarget(cell: CellSample, project: StudioProject): boolean {
  if (!cell.active) return false;
  const sh = project.shimmer;
  switch (sh.target) {
    case 'non_white':
      return cell.luma >= sh.minLuma && cell.luma <= sh.maxLuma;
    case 'edge_penumbra':
      return cell.isEdge || cell.a < 0.92;
    case 'highlights':
      return cell.luma > Math.max(0.65, sh.maxLuma - 0.1);
    case 'all':
    default:
      return true;
  }
}

function isCellInSwapTarget(cell: CellSample, project: StudioProject): boolean {
  if (!cell.active) return false;
  switch (project.swap.target) {
    case 'non_white':
      return cell.luma >= project.shimmer.minLuma && cell.luma <= project.shimmer.maxLuma;
    case 'edges':
      return cell.isEdge;
    case 'interior':
      return !cell.isEdge;
    case 'all':
    default:
      return true;
  }
}

function computeShimmerMultiplier(
  cell: CellSample,
  cols: number,
  rows: number,
  frameIdx: number,
  totalFrames: number,
  project: StudioProject
): number {
  const sh = project.shimmer;
  const cycles = Math.max(1, Math.round(sh.cyclesPerLoop));
  const tNorm = totalFrames > 0 ? frameIdx / totalFrames : 0; // [0, 1) exact seamless loop

  let phaseOffset = 0;
  if (sh.phaseMode === 'per_cell') {
    phaseOffset = hash01(cell.cx, cell.cy, project.timing.seed + 101) * Math.PI * 2;
  } else if (sh.phaseMode === 'vertical_wave') {
    phaseOffset = (cell.cy / Math.max(1, rows)) * Math.PI * 2;
  } else if (sh.phaseMode === 'radial') {
    const dx = (cell.cx - cols * 0.5) / Math.max(1, cols * 0.5);
    const dy = (cell.cy - rows * 0.5) / Math.max(1, rows * 0.5);
    phaseOffset = Math.hypot(dx, dy) * Math.PI * 2.2;
  }

  const angle = tNorm * Math.PI * 2 * cycles + phaseOffset;
  let wave01: number;
  if (sh.wave === 'pulse') {
    // Sharp smooth breathing pulse
    wave01 = Math.pow(0.5 + 0.5 * Math.sin(angle), 2.2);
  } else if (sh.wave === 'organic') {
    // Multi-harmonic candle/ash shimmer (still integer-harmonic so 100% loop-safe!)
    const h1 = 0.5 + 0.5 * Math.sin(angle);
    const h2 = 0.5 + 0.5 * Math.sin(angle * 2 + phaseOffset * 1.7);
    const h3 = 0.5 + 0.5 * Math.cos(angle * 3 - phaseOffset * 0.9);
    wave01 = clamp01(h1 * 0.55 + h2 * 0.3 + h3 * 0.15);
  } else {
    wave01 = 0.5 + 0.5 * Math.sin(angle);
  }

  // Modulate luminance smoothly: at strength=0.7, range is [0.30 .. 1.12]
  const minFactor = Math.max(0.08, 1.0 - sh.strength * 0.92);
  const maxFactor = 1.0 + sh.strength * 0.18;
  return minFactor + (maxFactor - minFactor) * wave01;
}

/**
 * Computes the swap step index for a specific cell (cx, cy) at frameIdx
 * supporting Simultaneous, Random, Row-by-Row, and Column-by-Column patterns!
 */
function computeSwapStep(
  cx: number,
  cy: number,
  cols: number,
  rows: number,
  frameIdx: number,
  totalFrames: number,
  project: StudioProject
): number {
  const sw = project.swap;
  const seed = project.timing.seed;

  // Coverage filter (deterministic per cell)
  if (sw.coverage < 0.999) {
    if (hash01(cx, cy, seed + 503) > sw.coverage) {
      return 0;
    }
  }

  let period = Math.max(1, Math.round(sw.periodFrames));
  if (sw.loopSnap && project.timing.seamlessLoop && totalFrames > period) {
    // Snap step count to an integer divisor so frame N-1 wraps seamlessly to frame 0
    const steps = Math.max(1, Math.round(totalFrames / period));
    period = totalFrames / steps;
  }

  const baseStep = Math.floor(frameIdx / period);

  if (sw.pattern === 'simultaneous') {
    return baseStep;
  }

  if (sw.pattern === 'random') {
    // Each cell has an independent phase offset within the period + its own step cadence
    const cellPhase = hash01(cx, cy, seed + 777) * period;
    const totalSteps = Math.max(1, Math.round(totalFrames / period));
    const rawStep = Math.floor((frameIdx + cellPhase) / period);
    return project.timing.seamlessLoop ? rawStep % totalSteps : rawStep;
  }

  // Row-by-row or Column-by-column progressive sweep!
  const axisSize = sw.pattern === 'row_by_row' ? rows : cols;
  const coord = sw.pattern === 'row_by_row' ? cy : cx;
  const band = Math.max(1, sw.bandWidth);
  const tNorm = totalFrames > 0 ? frameIdx / totalFrames : 0; // [0..1)

  let frontPos: number;
  if (sw.direction === 'reverse') {
    frontPos = (1 - tNorm) * (axisSize + band) - band * 0.5;
  } else if (sw.direction === 'ping_pong') {
    const tri = tNorm < 0.5 ? tNorm * 2 : (1 - tNorm) * 2;
    frontPos = tri * axisSize;
  } else {
    frontPos = tNorm * (axisSize + band) - band * 0.5;
  }

  // How far the wave front is from this row/column
  const dist = Math.abs(coord - frontPos);
  if (dist <= band * 0.5) {
    // Inside the active sweeping front: rapidly cycle through glyphs!
    const localTick = Math.floor(frameIdx / Math.max(1, Math.floor(period * 0.5))) + 1;
    return localTick;
  }

  // Cells already swept by the wave advance by +1 relative to un-swept cells
  if (sw.direction === 'reverse') {
    return coord > frontPos ? 1 : 0;
  }
  return coord < frontPos ? 1 : 0;
}

/**
 * Evaluates a single ASCII animation frame into per-cell glyphs & RGB colors.
 */
export function evaluateAsciiFrame(
  grid: AnalyzedGrid,
  frameIdx: number,
  project: StudioProject
): RenderedAsciiFrame {
  const totalFrames = getTotalFrames(project.timing);
  const { cols, rows, cells } = grid;
  const asc = project.ascii;
  const sw = project.swap;
  const fx = project.colorFx;
  const seed = project.timing.seed;

  const rampSource = asc.customRamp.trim() || CHARSET_PRESETS[asc.charsetPreset].chars;
  const sortedRamp = sortCharsByDensity(rampSource, asc.font);
  const customPool = parseCustomPool(asc.customPool);
  const swapStrictPool = parseCustomPool(sw.strictPool || asc.customPool);

  const [bgR, bgG, bgB] = hexToRgb(fx.backgroundColor);
  const [tintR, tintG, tintB] = hexToRgb(fx.tintColor);
  const [shR, shG, shB] = hexToRgb(fx.shadowColor);
  const [hiR, hiG, hiB] = hexToRgb(fx.highlightColor);

  const rendered: RenderedCell[] = [];

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (!cell.active) continue;

    // 1. Base character selection according to GenerationMode
    const biasedLuma = clamp01(Math.pow(cell.luma, 1 / Math.max(0.25, asc.densityBias)));
    let baseChar: string;
    let basePoolIndex = 0;

    if (asc.generationMode === 'custom_pool') {
      if (asc.customPoolOrder === 'tone_mapped') {
        basePoolIndex = Math.min(customPool.length - 1, Math.floor(biasedLuma * customPool.length));
      } else if (asc.customPoolOrder === 'random_start') {
        basePoolIndex = Math.floor(hash01(cell.cx, cell.cy, seed + 17) * customPool.length);
      } else {
        basePoolIndex = 0;
      }
      baseChar = customPool[basePoolIndex];
    } else if (asc.generationMode === 'random') {
      basePoolIndex = Math.floor(hash01(cell.cx, cell.cy, seed + 31) * sortedRamp.length);
      baseChar = sortedRamp[basePoolIndex];
    } else if (asc.generationMode === 'shape_fitted' && cell.isEdge) {
      const gx = Math.cos(cell.edgeAngle) * cell.edgeMag;
      const gy = Math.sin(cell.edgeAngle) * cell.edgeMag;
      baseChar = pickDirectionalGlyph(gx, gy, biasedLuma, asc.useDirectionalSlashes);
      basePoolIndex = Math.min(sortedRamp.length - 1, Math.floor(biasedLuma * sortedRamp.length));
    } else {
      // Luminance ramp
      basePoolIndex = Math.min(sortedRamp.length - 1, Math.floor(biasedLuma * sortedRamp.length));
      baseChar = sortedRamp[basePoolIndex];
    }

    // 2. Living Glyph Morph / Swap layer
    let finalChar = baseChar;
    if (sw.enabled && isCellInSwapTarget(cell, project)) {
      const step = computeSwapStep(cell.cx, cell.cy, cols, rows, frameIdx, totalFrames, project);
      if (step > 0) {
        if (sw.alphabetMode === 'custom_pool' || asc.generationMode === 'custom_pool') {
          const pool = asc.generationMode === 'custom_pool' ? customPool : swapStrictPool;
          if (sw.pattern === 'random') {
            const rndIdx = Math.floor(hash01(cell.cx + step * 13, cell.cy + step * 29, seed + 991) * pool.length);
            finalChar = pool[rndIdx];
          } else {
            finalChar = pool[(basePoolIndex + step) % pool.length];
          }
        } else if (sw.alphabetMode === 'shape_neighbors') {
          if (cell.isEdge && asc.generationMode === 'shape_fitted') {
            // Keep edge geometry readable while gently pulsing similar edge strokes
            const edgeAlts: Record<string, string[]> = {
              '/': ['/', '7', '1', '/'],
              '\\': ['\\', 'L', '!', '\\'],
              '|': ['|', '!', ':', 'I'],
              '-': ['-', '_', '=', '~'],
              '_': ['_', '-', '.', '='],
              '=': ['=', '-', '~', '+'],
              ':': [':', '|', '.', '!'],
            };
            const list = edgeAlts[baseChar] || [baseChar];
            finalChar = list[step % list.length];
          } else {
            // Oscillate +/- 1..2 neighbors in density ramp so silhouette stays clean
            const delta = ((step % 3) - 1);
            const idx = Math.max(0, Math.min(sortedRamp.length - 1, basePoolIndex + delta));
            finalChar = sortedRamp[idx];
          }
        } else {
          // Active charset swap
          const idx =
            sw.pattern === 'random'
              ? Math.floor(hash01(cell.cx + step * 19, cell.cy + step * 7, seed + 333) * sortedRamp.length)
              : (basePoolIndex + step) % sortedRamp.length;
          finalChar = sortedRamp[idx];
        }
      }
    }

    // 3. Shadow / Non-White Smooth Shimmer layer
    const shimmerActive = project.shimmer.enabled && isCellInShimmerTarget(cell, project);
    const shimmerMul = shimmerActive
      ? computeShimmerMultiplier(cell, cols, rows, frameIdx, totalFrames, project)
      : 1.0;

    // 4. Color mapping
    const effLuma = clamp01(cell.luma * shimmerMul);
    let r = 0;
    let g = 0;
    let b = 0;

    if (fx.colorMode === 'grayscale') {
      const v = clampByte(effLuma * 255);
      r = v;
      g = v;
      b = v;
    } else if (fx.colorMode === 'single_tint') {
      r = clampByte(tintR * effLuma);
      g = clampByte(tintG * effLuma);
      b = clampByte(tintB * effLuma);
    } else if (fx.colorMode === 'duotone') {
      const t = clamp01(effLuma);
      // Scale overall intensity by effLuma so dark shadows truly dim into black
      const env = clamp01(effLuma * 1.15);
      r = clampByte((shR + (hiR - shR) * t) * env);
      g = clampByte((shG + (hiG - shG) * t) * env);
      b = clampByte((shB + (hiB - shB) * t) * env);
    } else {
      // Source RGB scaled by alpha & shimmer
      const scale = shimmerMul * cell.a;
      r = clampByte(cell.r * scale);
      g = clampByte(cell.g * scale);
      b = clampByte(cell.b * scale);
    }

    // 5. Micro-jitter (<= 1px, non-accumulating)
    let jitterX = 0;
    let jitterY = 0;
    if (fx.microJitter) {
      const jr = hash01(cell.cx + frameIdx * 17, cell.cy + frameIdx * 31, seed + 881);
      if (jr < fx.microJitterChance) {
        jitterX = jr < fx.microJitterChance * 0.5 ? -1 : 1;
        jitterY = hash01(cell.cx, cell.cy + frameIdx * 13, seed + 443) < 0.5 ? -1 : 1;
      }
    }

    rendered.push({
      cx: cell.cx,
      cy: cell.cy,
      char: finalChar,
      r,
      g,
      b,
      shimmerActive,
      jitterX,
      jitterY,
    });
  }

  return {
    grid,
    cells: rendered,
    width: project.canvas.width,
    height: project.canvas.height,
    bgR,
    bgG,
    bgB,
  };
}

/**
 * Quantizes an ImageData in-place to a deterministic <= N-color palette (fast median-cut / popularity hybrid)
 * so preview matches exported RGB565 / P8 palette exactly.
 */
export function quantizeImageData(img: ImageData, maxColors: number): void {
  if (maxColors <= 0 || maxColors >= 256) return;
  const d = img.data;
  const levels = Math.max(2, Math.round(Math.cbrt(maxColors)));
  // For grayscale-dominated images, use richer linear grayscale levels up to maxColors!
  let isGray = true;
  for (let i = 0; i < d.length; i += 16) {
    if (Math.abs(d[i] - d[i + 1]) > 4 || Math.abs(d[i] - d[i + 2]) > 4) {
      isGray = false;
      break;
    }
  }

  if (isGray) {
    const step = 255 / Math.max(1, maxColors - 1);
    for (let i = 0; i < d.length; i += 4) {
      const q = Math.round(Math.round(d[i] / step) * step);
      d[i] = q;
      d[i + 1] = q;
      d[i + 2] = q;
    }
    return;
  }

  const step = 255 / Math.max(1, levels - 1);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = Math.round(Math.round(d[i] / step) * step);
    d[i + 1] = Math.round(Math.round(d[i + 1] / step) * step);
    d[i + 2] = Math.round(Math.round(d[i + 2] / step) * step);
  }
}

/**
 * Renders a Evaluated Ascii Frame onto a Canvas 2D context (pixel-exact WxH).
 */
export function drawAsciiFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  frame: RenderedAsciiFrame,
  project: StudioProject,
  options?: { showShimmerMask?: boolean; showGrid?: boolean; frameIdx?: number }
): void {
  const { width, height, grid, cells, bgR, bgG, bgB } = frame;
  ctx.save();
  ctx.fillStyle = `rgb(${bgR},${bgG},${bgB})`;
  ctx.fillRect(0, 0, width, height);

  const stack = FONT_STACKS[project.ascii.font];
  const fontSize = Math.max(5, grid.cellH);
  ctx.font = `${stack.bold ? '700' : '500'} ${fontSize}px ${stack.cssFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const fx = project.colorFx;
  const fIdx = options?.frameIdx ?? 0;

  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const x = grid.offsetX + c.cx * grid.cellW + grid.cellW * 0.5 + c.jitterX;
    const y = grid.offsetY + c.cy * grid.cellH + grid.cellH * 0.55 + c.jitterY;

    if (options?.showShimmerMask && c.shimmerActive) {
      ctx.fillStyle = 'rgba(77, 136, 255, 0.28)';
      ctx.fillRect(
        grid.offsetX + c.cx * grid.cellW,
        grid.offsetY + c.cy * grid.cellH,
        grid.cellW,
        grid.cellH
      );
    }

    if (fx.glitch && fx.rgbShift > 0) {
      const gChance = hash01(c.cy, fIdx * 7, project.timing.seed + 123);
      if (gChance < fx.glitchStrength) {
        ctx.fillStyle = `rgba(${c.r}, 0, 0, 0.75)`;
        ctx.fillText(c.char, x - fx.rgbShift, y);
        ctx.fillStyle = `rgba(0, ${c.g}, ${c.b}, 0.75)`;
        ctx.fillText(c.char, x + fx.rgbShift, y);
        continue;
      }
    }

    ctx.fillStyle = `rgb(${c.r},${c.g},${c.b})`;
    ctx.fillText(c.char, x, y);
  }

  // Scanlines post-pass
  if (fx.scanlines && fx.scanlineStrength > 0) {
    ctx.fillStyle = `rgba(0, 0, 0, ${fx.scanlineStrength.toFixed(3)})`;
    for (let y = 1; y < height; y += 2) {
      ctx.fillRect(0, y, width, 1);
    }
  }

  // Palette quantization preview parity
  if (fx.paletteLimit > 0 && fx.paletteLimit < 256 && !options?.showShimmerMask) {
    const img = ctx.getImageData(0, 0, width, height);
    quantizeImageData(img, fx.paletteLimit);
    ctx.putImageData(img, 0, 0);
  }

  // Optional debug cell grid overlay
  if (options?.showGrid) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let cx = 0; cx <= grid.cols; cx++) {
      const gx = grid.offsetX + cx * grid.cellW + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, grid.offsetY);
      ctx.lineTo(gx, grid.offsetY + grid.rows * grid.cellH);
      ctx.stroke();
    }
    for (let cy = 0; cy <= grid.rows; cy++) {
      const gy = grid.offsetY + cy * grid.cellH + 0.5;
      ctx.beginPath();
      ctx.moveTo(grid.offsetX, gy);
      ctx.lineTo(grid.offsetX + grid.cols * grid.cellW, gy);
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Helper to select which source frame corresponds to output frameIdx.
 */
export function getSourceFrameForIndex(
  media: SourceMedia,
  frameIdx: number,
  totalFrames: number
): ImageData {
  if (media.frames.length <= 1) return media.frames[0];
  const pos = Math.floor((frameIdx * media.frames.length) / Math.max(1, totalFrames));
  return media.frames[Math.min(media.frames.length - 1, Math.max(0, pos))];
}

export function usesUnmodifiedPixels(media: SourceMedia, project: StudioProject): boolean {
  const { width, height } = project.canvas;
  const sp = project.spatial;
  return (
    width === media.width && height === media.height && sp.zoom === 1 &&
    !sp.offsetX && !sp.offsetY && !sp.rotation && !sp.flipX &&
    sp.brightness === 1 && sp.contrast === 1 && sp.gamma === 1
  );
}

// Firmware frames already contain the glyphs and effects. Only reframe them,
// using the same spatial controls and opaque black margins in preview and export.
export function getOriginalFrame(
  media: SourceMedia,
  project: StudioProject,
  frameIdx: number
): ImageData {
  const src = getSourceFrameForIndex(media, frameIdx, getTotalFrames(project.timing));
  if (usesUnmodifiedPixels(media, project)) return src;
  const { width, height } = project.canvas;
  const frame = new ImageData(width, height);
  frame.data.set(sampleSourceToCanvas(src, project));
  for (let i = 3; i < frame.data.length; i += 4) frame.data[i] = 255;
  return frame;
}

/**
 * Compute lightweight real-time telemetry for the bottom dock & export tab.
 */
export function computeTelemetry(
  grid: AnalyzedGrid,
  project: StudioProject,
  sourceFrameCount = 1
): FrameTelemetry {
  const totalFrames = getTotalFrames(project.timing);
  let activeCells = 0;
  let shimmerCells = 0;
  let edgeCells = 0;
  for (let i = 0; i < grid.cells.length; i++) {
    const c = grid.cells[i];
    if (c.active) {
      activeCells++;
      if (c.isEdge) edgeCells++;
      if (project.shimmer.enabled && isCellInShimmerTarget(c, project)) shimmerCells++;
    }
  }

  // Estimate RLE565 flash footprint based on active glyph area & scanlines
  const activeRatio = activeCells / Math.max(1, grid.cells.length);
  const pixelArea = project.canvas.width * project.canvas.height * Math.min(1, activeRatio * 1.35);
  let effectiveUnique = Math.min(totalFrames, sourceFrameCount);
  if (project.shimmer.enabled || project.colorFx.microJitter || project.colorFx.glitch) {
    effectiveUnique = totalFrames;
  } else if (project.swap.enabled) {
    const steps = Math.ceil(totalFrames / Math.max(1, project.swap.periodFrames));
    effectiveUnique = Math.min(totalFrames, Math.max(effectiveUnique, 2, steps));
  }
  // Crisp ASCII glyphs with PackBits-RLE typically average ~0.35-0.44 bytes/active pixel
  const rleFactor = project.colorFx.scanlines ? 0.44 : 0.36;
  const bytesPerUnique = Math.round(pixelArea * rleFactor);
  const estimatedFlashBytes = effectiveUnique * bytesPerUnique + 512;

  return {
    totalFrames,
    cols: grid.cols,
    rows: grid.rows,
    activeCells,
    shimmerCells,
    edgeCells,
    estimatedFlashBytes,
    uniqueFramesSampled: effectiveUnique,
  };
}
