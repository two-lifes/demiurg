import { describe, expect, it } from 'vitest';
import pako from 'pako';
import {
  buildSharedPalette,
  generateDemiurgCppHeader,
  rgb888ToRgb565,
  rleDecode,
  rleEncode,
} from '../rle565';
import { packYxtAtlas } from '../rvganimExporter';

function makeFrame(w: number, h: number, fn: (x: number, y: number) => [number, number, number]): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data, colorSpace: 'srgb' } as ImageData;
}

describe('PackBits-RLE RGB565 & Demiurg C++ Header Exporter', () => {
  it('encodes and decodes PackBits RLE losslessly across runs and literals', () => {
    const sample = new Uint8Array([
      0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 5, 5, 5, 6, 7, 7, 8, 8, 8, 8, 8, 8,
    ]);
    const enc = rleEncode(sample);
    const dec = rleDecode(enc, sample.length);
    expect(Array.from(dec)).toEqual(Array.from(sample));
  });

  it('converts RGB888 to RGB565 identically to convert_boot_anim.py', () => {
    expect(rgb888ToRgb565(255, 255, 255)).toBe(0xffff);
    expect(rgb888ToRgb565(0, 0, 0)).toBe(0x0000);
    expect(rgb888ToRgb565(255, 0, 0)).toBe(0xf800);
    expect(rgb888ToRgb565(0, 255, 0)).toBe(0x07e0);
    expect(rgb888ToRgb565(0, 0, 255)).toBe(0x001f);
  });

  it('generates compact PROGMEM header with tight bounding box and deduplication', () => {
    const f0 = makeFrame(32, 32, (x, y) =>
      x >= 10 && x <= 20 && y >= 8 && y <= 18 ? [240, 240, 240] : [0, 0, 0]
    );
    const f1 = makeFrame(32, 32, (x, y) =>
      x >= 10 && x <= 20 && y >= 8 && y <= 18 ? [120, 120, 120] : [0, 0, 0]
    );
    // Duplicate f0 twice to verify timeline hold compression
    const quantized = buildSharedPalette([f0, f0, f1, f0], 32);
    const res = generateDemiurgCppHeader(quantized, 24, 'test_skull', 'demiurg_attack_anim');

    expect(res.stats.boxX).toBe(10);
    expect(res.stats.boxY).toBe(8);
    expect(res.stats.boxW).toBe(11);
    expect(res.stats.boxH).toBe(11);
    expect(res.stats.uniqueFrames).toBe(2);
    expect(res.stats.timelineSteps).toBe(3); // {0,2}, {1,1}, {0,1}
    expect(res.code).toContain('namespace demiurg_attack_anim');
    expect(res.code).toContain('kRleBlob');
    expect(res.code).toContain('{0, 2}, {1, 1}, {0, 1}');
  });

  it('packs YXT atlas.zlib matching RVGANIM-FORMAT offset=((y*W+x)*T+t)', () => {
    const w = 4;
    const h = 3;
    const f0 = new Uint8Array(w * h).fill(1);
    const f1 = new Uint8Array(w * h).fill(2);
    const f2 = new Uint8Array(w * h).fill(3);
    f1[1 * w + 2] = 9;

    const compressed = packYxtAtlas([f0, f1, f2], w, h);
    const raw = pako.inflate(compressed);
    expect(raw.length).toBe(w * h * 3);
    // Check pixel (x=2, y=1) across t=0,1,2
    const base = (1 * w + 2) * 3;
    expect(raw[base + 0]).toBe(1);
    expect(raw[base + 1]).toBe(9);
    expect(raw[base + 2]).toBe(3);
  });
});
