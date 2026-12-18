export type CanvasPresetId = 'demiurg_attack' | 'demiurg_full' | 'demiurg_widget' | 'custom';

export type GenerationMode = 'shape_fitted' | 'luminance' | 'custom_pool' | 'random';

export type CharsetPresetId = 'minimal' | 'standard' | 'dense' | 'blocks' | 'tech' | 'binary';

export type AsciiFontId = 'jetbrains' | 'pixel5x7' | 'dejavu' | 'consolas';

export type CustomPoolOrder = 'tone_mapped' | 'uniform_cycle' | 'random_start';

export type ShimmerTarget = 'non_white' | 'edge_penumbra' | 'highlights' | 'all';
export type ShimmerWave = 'sine' | 'pulse' | 'organic';
export type ShimmerPhase = 'coherent' | 'per_cell' | 'vertical_wave' | 'radial';

export type SwapAlphabetMode = 'custom_pool' | 'shape_neighbors' | 'active_charset';
export type SwapPattern = 'simultaneous' | 'random' | 'row_by_row' | 'col_by_col';
export type SweepDirection = 'forward' | 'reverse' | 'ping_pong';
export type SwapTarget = 'all' | 'non_white' | 'edges' | 'interior';

export type ColorMode = 'source' | 'grayscale' | 'single_tint' | 'duotone';

export interface SpatialSettings {
  fit: 'contain' | 'cover';
  zoom: number;         // 0.3 .. 3.0
  offsetX: number;      // -120 .. 120 px
  offsetY: number;      // -160 .. 160 px
  rotation: number;     // 0 | 90 | 180 | 270
  flipX: boolean;
  brightness: number;   // 0.3 .. 2.0
  contrast: number;     // 0.3 .. 2.5
  gamma: number;        // 0.4 .. 2.2
  alphaThreshold: number; // 0 .. 250
  lumaCutoff: number;     // 0 .. 120
  autoCropAlpha: boolean;
}

export interface AsciiSettings {
  generationMode: GenerationMode;
  charsetPreset: CharsetPresetId;
  customRamp: string;          // optional override for luminance/random
  customPool: string;          // strict symbols e.g. "A, B, C" or "ABC"
  customPoolOrder: CustomPoolOrder;
  font: AsciiFontId;
  cellHeight: number;          // 6 .. 20 px
  cellAspect: number;          // 0.55 .. 0.95 (width/height)
  letterSpacing: number;       // 0 .. 3 px
  densityBias: number;         // 0.5 .. 1.8
  invertLuma: boolean;
  edgeThreshold: number;       // 0.08 .. 0.65 (for shape_fitted)
  edgeStrength: number;        // 0.0 .. 1.0
  useDirectionalSlashes: boolean;
}

export interface ShimmerSettings {
  enabled: boolean;
  target: ShimmerTarget;
  minLuma: number;             // 0.02 .. 0.95
  maxLuma: number;             // 0.15 .. 0.98 (non-white default 0.84)
  wave: ShimmerWave;
  strength: number;            // 0.05 .. 1.0
  cyclesPerLoop: number;       // 1 .. 8 (integer for seamless loop)
  phaseMode: ShimmerPhase;
}

export interface SwapSettings {
  enabled: boolean;
  alphabetMode: SwapAlphabetMode;
  strictPool: string;          // e.g. "A, B, C" (syncs or overrides)
  periodFrames: number;        // 1 .. 30 frames per step
  coverage: number;            // 0.1 .. 1.0
  target: SwapTarget;
  pattern: SwapPattern;
  direction: SweepDirection;
  bandWidth: number;           // 1 .. 10 rows or cols
  loopSnap: boolean;
}

export interface ColorFxSettings {
  colorMode: ColorMode;
  tintColor: string;           // hex
  shadowColor: string;         // duotone low
  highlightColor: string;      // duotone high
  backgroundColor: string;     // usually #000000
  paletteLimit: number;        // 2 .. 256 (0 = unlimited preview, exported as <=256)
  scanlines: boolean;
  scanlineStrength: number;    // 0.05 .. 0.6
  microJitter: boolean;
  microJitterChance: number;   // 0.02 .. 0.35
  glitch: boolean;
  glitchStrength: number;      // 0.02 .. 0.4
  rgbShift: number;            // 0 .. 3 px
}

export interface TimingSettings {
  fps: number;                 // 8 .. 30
  durationSec: number;         // 0.5 .. 4.0
  seamlessLoop: boolean;
  seed: number;
}

export interface CanvasSettings {
  preset: CanvasPresetId;
  width: number;
  height: number;
}

export interface StudioProject {
  version: 2;
  name: string;
  animationId: string;
  cppNamespace: string;
  template?: { id: 'horse_attack'; mode: 'original' | 'ascii' };
  canvas: CanvasSettings;
  timing: TimingSettings;
  spatial: SpatialSettings;
  ascii: AsciiSettings;
  shimmer: ShimmerSettings;
  swap: SwapSettings;
  colorFx: ColorFxSettings;
}

export interface SourceMedia {
  name: string;
  kind: 'image' | 'gif' | 'video' | 'builtin_demo';
  width: number;
  height: number;
  frames: ImageData[];
  frameDurationsMs: number[];
}

export interface CellSample {
  cx: number;
  cy: number;
  r: number;
  g: number;
  b: number;
  a: number;           // 0..1
  luma: number;        // 0..1
  edgeMag: number;     // 0..1
  edgeAngle: number;   // radians 0..PI
  active: boolean;
  isEdge: boolean;
  isShadow: boolean;
}

export interface AnalyzedGrid {
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  offsetX: number;
  offsetY: number;
  cells: CellSample[];
}

export interface FrameTelemetry {
  totalFrames: number;
  cols: number;
  rows: number;
  activeCells: number;
  shimmerCells: number;
  edgeCells: number;
  estimatedFlashBytes: number;
  uniqueFramesSampled: number;
}

export const CANVAS_PRESETS: Record<
  Exclude<CanvasPresetId, 'custom'>,
  { label: string; badge: string; width: number; height: number; description: string }
> = {
  demiurg_attack: {
    label: 'Demiurg Attack Zone',
    badge: '240×245',
    width: 240,
    height: 245,
    description: 'Рабочая область Demiurg (y = 20..265) между статус-баром и доком',
  },
  demiurg_full: {
    label: 'Demiurg / Revenge Full',
    badge: '240×320',
    width: 240,
    height: 320,
    description: 'Полный экран 240×320 (Boot Splash и Revenge Pi .rvganim)',
  },
  demiurg_widget: {
    label: 'Demiurg Compact',
    badge: '180×160',
    width: 180,
    height: 160,
    description: 'Компактная анимация для встраивания рядом со статистикой атаки',
  },
};

export const CHARSET_PRESETS: Record<CharsetPresetId, { label: string; chars: string }> = {
  minimal: { label: 'Минимальный', chars: '.:-=+*#%@' },
  standard: { label: 'Классический', chars: '.,:;i1tfLCG08@' },
  dense: { label: 'Детальный', chars: ' .\'`^",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$' },
  blocks: { label: 'Блоки', chars: '░▒▓█' },
  tech: { label: 'Терминал / Кибер', chars: '.:/+xX#01' },
  binary: { label: 'Бинарный 0/1', chars: '01' },
};

export function parseCustomPool(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return ['A', 'B', 'C'];
  // Support comma-separated ("A, B, C") or space-separated ("A B C") or packed ("ABC")
  if (trimmed.includes(',')) {
    const items = trimmed
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map((s) => Array.from(s)[0]);
    return items.length > 0 ? Array.from(new Set(items)) : ['A', 'B', 'C'];
  }
  if (trimmed.includes(' ') && trimmed.split(/\s+/).every((tok) => Array.from(tok).length === 1)) {
    const items = trimmed.split(/\s+/).filter(Boolean);
    return items.length > 0 ? Array.from(new Set(items)) : ['A', 'B', 'C'];
  }
  const chars = Array.from(trimmed).filter((c) => c !== '\n' && c !== '\r');
  return chars.length > 0 ? Array.from(new Set(chars)) : ['A', 'B', 'C'];
}

export function sanitizeAnimationId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40);
  if (!base || ['ascii_reveal', 'lookback', 'acid_bios', 'off'].includes(base)) {
    return 'demiurg_anim';
  }
  return base;
}

export function getTotalFrames(timing: TimingSettings): number {
  return Math.max(2, Math.min(120, Math.floor(timing.durationSec * timing.fps)));
}
