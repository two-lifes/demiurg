import { decompressFrames, parseGIF } from 'gifuct-js';
import horseGif from '../../templates/horse_attack.gif?inline';
import { HORSE_TEMPLATE } from './presets';
import type { SourceMedia, StudioProject } from './types';

export { horseGif };

// Size of the original RGB565 data and tables, checked by the round-trip test.
export const HORSE_FLASH_BYTES = 126464;

// The bright glyphs in this export contain about nine solid pixels' worth
// of ink per 4×7 cell. A lone dim red pixel is the quantized edge of a
// darker glyph, so keep its source just above the project's luma cutoff.
function estimateInk(sum: number): number {
  return sum === 0 ? 0 : Math.max(57, Math.round(sum / 9));
}

function estimateSource(frame: ImageData): ImageData {
  const { width, height, data } = frame;
  const source = new ImageData(width, height);
  for (let y = 0; y < height; y += 7) {
    for (let x = 0; x < width; x += 4) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < 7; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const i = ((y + dy) * width + x + dx) * 4;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
        }
      }
      const ink = [estimateInk(r), estimateInk(g), estimateInk(b), 255];
      for (let dy = 0; dy < 7; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          source.data.set(ink, ((y + dy) * width + x + dx) * 4);
        }
      }
    }
  }
  return source;
}

// The bundled GIF stores one full, opaque image per firmware frame.
// Timing comes from the project because GIF delays only resolve to 10 ms.
export function loadHorseMedia(mode: 'original' | 'ascii'): SourceMedia {
  const bytes = Uint8Array.from(atob(horseGif.split(',')[1]), (c) => c.charCodeAt(0));
  const gif = parseGIF(bytes.buffer);
  const { width, height } = gif.lsd;
  const frames = decompressFrames(gif, true).map(({ patch }) => {
    const frame = new ImageData(new Uint8ClampedArray(patch), width, height);
    return mode === 'original' ? frame : estimateSource(frame);
  });
  return {
    name: 'horse_attack.gif',
    kind: 'gif',
    width,
    height,
    frames,
    frameDurationsMs: frames.map(() => 1000 / HORSE_TEMPLATE.timing.fps),
  };
}

export function editTemplate(project: StudioProject): StudioProject {
  if (project.template?.mode !== 'original') return project;
  return { ...project, template: { ...project.template, mode: 'ascii' } };
}
