import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../presets';
import {
  analyzeGrid,
  evaluateAsciiFrame,
  sampleSourceToCanvas,
} from '../asciiEngine';
import { pickDirectionalGlyph } from '../glyphMetrics';
import { parseCustomPool, type SwapPattern } from '../types';

function makeImageData(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

describe('Directional edge-angle fitting', () => {
  it('picks / and \\ for 45° and 135° contours, and | / - for vertical & horizontal', () => {
    // Up-right contour (/): brightness increases toward bottom-right (+1, +1) -> gradient (1, 1) -> tangent is (-1, 1) -> '/'
    expect(pickDirectionalGlyph(1, 1, 0.5, true)).toBe('/');
    // Down-right contour (\): brightness increases toward top-right (+1, -1) -> gradient (1, -1) -> tangent is (1, 1) -> '\'
    expect(pickDirectionalGlyph(1, -1, 0.5, true)).toBe('\\');
    // Vertical contour (|): horizontal gradient (1, 0)
    expect(['|', ':']).toContain(pickDirectionalGlyph(1, 0, 0.6, true));
    // Horizontal contour (-): vertical gradient (0, 1)
    expect(['_', '-', '=']).toContain(pickDirectionalGlyph(0, 1, 0.5, true));
  });

  it('detects 45-degree diagonal contour on a synthetic alpha image', () => {
    const project = createDefaultProject();
    project.canvas = { preset: 'custom', width: 120, height: 120 };
    project.spatial.autoCropAlpha = false;
    project.ascii.generationMode = 'shape_fitted';
    project.ascii.cellHeight = 10;
    project.ascii.edgeThreshold = 0.12;
    project.swap.enabled = false;

    // Filled triangle below the y = 120 - x diagonal (contour runs bottom-left -> top-right = '/')
    const img = makeImageData(120, 120, (x, y) =>
      x + y >= 120 ? [220, 220, 220, 255] : [0, 0, 0, 0]
    );
    const rgba = sampleSourceToCanvas(img, project);
    const grid = analyzeGrid(rgba, project);
    const frame = evaluateAsciiFrame(grid, 0, project);

    const slashCount = frame.cells.filter((c) => c.char === '/').length;
    expect(slashCount).toBeGreaterThanOrEqual(4);
  });
});

describe('Shadow / Non-White Smooth Shimmer', () => {
  it('modulates gray shadow cells while keeping bright white highlights static', () => {
    const project = createDefaultProject();
    project.canvas = { preset: 'custom', width: 80, height: 80 };
    project.spatial.autoCropAlpha = false;
    project.spatial.brightness = 1.0;
    project.spatial.contrast = 1.0;
    project.ascii.cellHeight = 10;
    project.swap.enabled = false;
    project.colorFx.colorMode = 'grayscale';
    project.shimmer = {
      enabled: true,
      target: 'non_white',
      minLuma: 0.05,
      maxLuma: 0.82,
      wave: 'sine',
      strength: 0.75,
      cyclesPerLoop: 1,
      phaseMode: 'coherent',
    };

    // Left half = bright white (255), right half = gray shadow (115 ~ 0.45 luma)
    const img = makeImageData(80, 80, (x) =>
      x < 40 ? [255, 255, 255, 255] : [115, 115, 115, 255]
    );
    const rgba = sampleSourceToCanvas(img, project);
    const grid = analyzeGrid(rgba, project);

    const f0 = evaluateAsciiFrame(grid, 0, project);
    const fQuarter = evaluateAsciiFrame(grid, 12, project);
    const fThreeQ = evaluateAsciiFrame(grid, 36, project);

    // Pick interior white cell & interior gray cell
    const whiteCell0 = f0.cells.find((c) => c.cx === 2 && c.cy === 4)!;
    const whiteCellQ = fQuarter.cells.find((c) => c.cx === 2 && c.cy === 4)!;
    const whiteCell3Q = fThreeQ.cells.find((c) => c.cx === 2 && c.cy === 4)!;

    expect(whiteCell0.shimmerActive).toBe(false);
    expect(whiteCell0.r).toBe(whiteCellQ.r);
    expect(whiteCell0.r).toBe(whiteCell3Q.r);

    const grayCell0 = f0.cells.find((c) => c.cx === grid.cols - 2 && c.cy === 4)!;
    const grayCellQ = fQuarter.cells.find((c) => c.cx === grid.cols - 2 && c.cy === 4)!;
    const grayCell3Q = fThreeQ.cells.find((c) => c.cx === grid.cols - 2 && c.cy === 4)!;

    expect(grayCell0.shimmerActive).toBe(true);
    expect(Math.abs(grayCellQ.r - grayCell3Q.r)).toBeGreaterThan(35);
  });
});

describe('Strict Custom Pool (A, B, C) & 4 Swap Patterns', () => {
  it('parses comma, space, and packed custom character pools', () => {
    expect(parseCustomPool('A, B, C')).toEqual(['A', 'B', 'C']);
    expect(parseCustomPool('A B C')).toEqual(['A', 'B', 'C']);
    expect(parseCustomPool('ABC')).toEqual(['A', 'B', 'C']);
  });

  const patterns: SwapPattern[] = ['simultaneous', 'random', 'row_by_row', 'col_by_col'];

  for (const pattern of patterns) {
    it(`uses ONLY A, B, C across all frames in ${pattern} swap mode`, () => {
      const project = createDefaultProject();
      project.canvas = { preset: 'custom', width: 100, height: 100 };
      project.spatial.autoCropAlpha = false;
      project.ascii.generationMode = 'custom_pool';
      project.ascii.customPool = 'A, B, C';
      project.ascii.customPoolOrder = 'uniform_cycle';
      project.ascii.cellHeight = 10;
      project.swap = {
        enabled: true,
        alphabetMode: 'custom_pool',
        strictPool: 'A, B, C',
        periodFrames: 2,
        coverage: 1.0,
        target: 'all',
        pattern,
        direction: 'forward',
        bandWidth: 3,
        loopSnap: true,
      };

      const img = makeImageData(100, 100, () => [180, 180, 180, 255]);
      const rgba = sampleSourceToCanvas(img, project);
      const grid = analyzeGrid(rgba, project);

      const allowed = new Set(['A', 'B', 'C']);
      const seenChars = new Set<string>();
      for (let t = 0; t < 24; t++) {
        const frame = evaluateAsciiFrame(grid, t, project);
        for (const c of frame.cells) {
          expect(allowed.has(c.char)).toBe(true);
          seenChars.add(c.char);
        }
      }
      // Verify animation actually transitions between pool glyphs
      expect(seenChars.size).toBeGreaterThanOrEqual(2);
    });
  }

  it('row_by_row sweeps top rows before bottom rows', () => {
    const project = createDefaultProject();
    project.canvas = { preset: 'custom', width: 80, height: 100 };
    project.spatial.autoCropAlpha = false;
    project.ascii.generationMode = 'custom_pool';
    project.ascii.customPool = 'A, B, C';
    project.ascii.customPoolOrder = 'uniform_cycle';
    project.ascii.cellHeight = 10;
    project.swap = {
      enabled: true,
      alphabetMode: 'custom_pool',
      strictPool: 'A, B, C',
      periodFrames: 2,
      coverage: 1.0,
      target: 'all',
      pattern: 'row_by_row',
      direction: 'forward',
      bandWidth: 2,
      loopSnap: true,
    };

    const img = makeImageData(80, 100, () => [200, 200, 200, 255]);
    const grid = analyzeGrid(sampleSourceToCanvas(img, project), project);

    // Early frame: top row (cy=0) has changed from 'A', bottom row (cy=rows-1) is still 'A'
    const early = evaluateAsciiFrame(grid, 6, project);
    const topCell = early.cells.find((c) => c.cy === 0 && c.cx === 2)!;
    const botCell = early.cells.find((c) => c.cy === grid.rows - 1 && c.cx === 2)!;
    expect(topCell.char).not.toBe('A');
    expect(botCell.char).toBe('A');
  });

  it('col_by_col sweeps left columns before right columns', () => {
    const project = createDefaultProject();
    project.canvas = { preset: 'custom', width: 100, height: 80 };
    project.spatial.autoCropAlpha = false;
    project.ascii.generationMode = 'custom_pool';
    project.ascii.customPool = 'A, B, C';
    project.ascii.customPoolOrder = 'uniform_cycle';
    project.ascii.cellHeight = 10;
    project.swap = {
      enabled: true,
      alphabetMode: 'custom_pool',
      strictPool: 'A, B, C',
      periodFrames: 2,
      coverage: 1.0,
      target: 'all',
      pattern: 'col_by_col',
      direction: 'forward',
      bandWidth: 2,
      loopSnap: true,
    };

    const img = makeImageData(100, 80, () => [200, 200, 200, 255]);
    const grid = analyzeGrid(sampleSourceToCanvas(img, project), project);

    const early = evaluateAsciiFrame(grid, 6, project);
    const leftCell = early.cells.find((c) => c.cx === 0 && c.cy === 2)!;
    const rightCell = early.cells.find((c) => c.cx === grid.cols - 1 && c.cy === 2)!;
    expect(leftCell.char).not.toBe('A');
    expect(rightCell.char).toBe('A');
  });
});
