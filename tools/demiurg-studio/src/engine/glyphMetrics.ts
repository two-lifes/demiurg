import type { AsciiFontId } from './types';

/**
 * Crisp 5x7 bitmap font definitions for ultra-sharp Demiurg TFT rendering,
 * plus directional edge-angle glyph mapping & measured density ramps.
 */

export const FONT_STACKS: Record<AsciiFontId, { label: string; cssFamily: string; bold: boolean }> = {
  jetbrains: {
    label: 'JetBrains Mono',
    cssFamily: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
    bold: false,
  },
  pixel5x7: {
    label: 'Pixel 5×7 (TFT Crisp)',
    cssFamily: '"JetBrains Mono", Consolas, monospace',
    bold: true,
  },
  dejavu: {
    label: 'DejaVu Sans Mono',
    cssFamily: '"DejaVu Sans Mono", "JetBrains Mono", monospace',
    bold: false,
  },
  consolas: {
    label: 'Consolas',
    cssFamily: 'Consolas, "Courier New", monospace',
    bold: false,
  },
};

export interface DirectionalGlyphSet {
  horizontal: string[]; // ~0 deg (or 180 deg)
  vertical: string[];   // ~90 deg
  diagSlash: string[];  // ~45 deg edge (contour runs bottom-left to top-right -> '/')
  diagBack: string[];   // ~135 deg edge (contour runs top-left to bottom-right -> '\')
}

export const DIRECTIONAL_GLYPHS: DirectionalGlyphSet = {
  horizontal: ['_', '-', '=', '~'],
  vertical: ['|', '!', 'I', '¦'],
  diagSlash: ['/', '/', '/', '7'],
  diagBack: ['\\', '\\', '\\', 'L'],
};

/**
 * Pick a directional contour glyph based on Sobel gradient orientation (gx, gy).
 * Note: gradient vector (gx, gy) is PERPENDICULAR to the contour tangent!
 * - Gradient mostly vertical (|gy| >> |gx|) => contour is HORIZONTAL => '-' / '_'
 * - Gradient mostly horizontal (|gx| >> |gy|) => contour is VERTICAL => '|'
 * - Gradient at ~135 deg (gx and gy opposite signs) => tangent is at 45 deg (bottom-left to top-right) => '/'
 * - Gradient at ~45 deg (gx and gy same signs) => tangent is at 135 deg (top-left to bottom-right) => '\'
 */
export function pickDirectionalGlyph(
  gx: number,
  gy: number,
  luma: number,
  useSlashes: boolean
): string {
  // Tangent angle = atan2(gy, gx) + pi/2
  // In screen coords (+x right, +y down):
  //   tangent (1, 0) -> horizontal '-'
  //   tangent (0, 1) -> vertical '|'
  //   tangent (1, -1) -> '/' (goes up-right)
  //   tangent (1, 1) -> '\' (goes down-right)
  let tangentDeg = ((Math.atan2(gy, gx) * 180) / Math.PI + 90) % 180;
  if (tangentDeg < 0) tangentDeg += 180;

  // Map luminance [0..1] into subtle glyph weight where helpful
  const tier = luma < 0.35 ? 0 : luma < 0.7 ? 1 : 2;

  if (tangentDeg < 22.5 || tangentDeg >= 157.5) {
    // Horizontal contour
    return tier === 0 ? '_' : tier === 1 ? '-' : '=';
  }
  if (tangentDeg >= 67.5 && tangentDeg < 112.5) {
    // Vertical contour
    return tier === 0 ? ':' : '|';
  }
  if (tangentDeg >= 22.5 && tangentDeg < 67.5) {
    // Down-right diagonal in screen space (+x, +y) => '\'
    return useSlashes ? '\\' : '|';
  }
  // 112.5 .. 157.5 => Up-right diagonal in screen space (+x, -y) => '/'
  return useSlashes ? '/' : '|';
}

const densityCache = new Map<string, string[]>();

/**
 * Sorts a character ramp by real ink coverage when Canvas2D is available,
 * or falls back to a canonical visual-density lookup table in headless tests.
 */
const FALLBACK_DENSITY =
  ' .\'`^",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$░▒▓█';

export function sortCharsByDensity(chars: string, font: AsciiFontId): string[] {
  const unique = Array.from(new Set(Array.from(chars).filter((c) => c !== '\n' && c !== '\r')));
  if (unique.length <= 1) return unique.length ? unique : ['#'];

  const key = `${font}::${unique.join('')}`;
  const cached = densityCache.get(key);
  if (cached) return cached;

  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 24;
      canvas.height = 24;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const stack = FONT_STACKS[font];
        ctx.font = `${stack.bold ? '700' : '400'} 18px ${stack.cssFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const scored = unique.map((ch) => {
          ctx.clearRect(0, 0, 24, 24);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(ch, 12, 12);
          const data = ctx.getImageData(0, 0, 24, 24).data;
          let sum = 0;
          for (let i = 3; i < data.length; i += 4) {
            sum += data[i];
          }
          return { ch, score: sum };
        });

        scored.sort((a, b) => a.score - b.score);
        const sorted = scored.map((s) => s.ch);
        densityCache.set(key, sorted);
        return sorted;
      }
    } catch {
      // Fall through to deterministic fallback
    }
  }

  const sorted = [...unique].sort((a, b) => {
    const ia = FALLBACK_DENSITY.indexOf(a);
    const ib = FALLBACK_DENSITY.indexOf(b);
    return (ia === -1 ? 40 : ia) - (ib === -1 ? 40 : ib);
  });
  densityCache.set(key, sorted);
  return sorted;
}

/**
 * Deterministic fast hash -> [0, 1)
 */
export function hash01(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}
