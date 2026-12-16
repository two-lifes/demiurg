/**
 * Exact PackBits-RLE RGB565 encoder/decoder matching tools/convert_boot_anim.py
 * and Display::drawBootSplash() in Demiurg ESP32-C5 firmware.
 */

export function rgb888ToRgb565(r: number, g: number, b: number): number {
  return ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
}

/**
 * PackBits-style RLE:
 *  - byte h in 0..127   -> copy next (h + 1) literal bytes
 *  - byte h in 128..255 -> repeat next single byte (h - 128 + 2) times (2..129)
 */
export function rleEncode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const n = data.length;
  while (i < n) {
    let run = 1;
    while (i + run < n && data[i + run] === data[i] && run < 129) {
      run++;
    }
    if (run >= 3) {
      out.push(128 + run - 2);
      out.push(data[i]);
      i += run;
    } else {
      const start = i;
      let lit = 0;
      while (i < n && lit < 128) {
        if (i + 2 < n && data[i] === data[i + 1] && data[i] === data[i + 2]) {
          break;
        }
        i++;
        lit++;
      }
      out.push(lit - 1);
      for (let k = 0; k < lit; k++) {
        out.push(data[start + k]);
      }
    }
  }
  return new Uint8Array(out);
}

export function rleDecode(enc: Uint8Array, expectedLen: number): Uint8Array {
  const out = new Uint8Array(expectedLen);
  let outPos = 0;
  let i = 0;
  const n = enc.length;
  while (i < n) {
    const h = enc[i++];
    if (h < 128) {
      const count = h + 1;
      for (let k = 0; k < count; k++) {
        out[outPos++] = enc[i++];
      }
    } else {
      const count = h - 128 + 2;
      const val = enc[i++];
      out.fill(val, outPos, outPos + count);
      outPos += count;
    }
  }
  if (outPos !== expectedLen) {
    throw new Error(`RLE decode length mismatch: got ${outPos}, expected ${expectedLen}`);
  }
  return out;
}

export interface PaletteQuantizedFrames {
  width: number;
  height: number;
  paletteRgb: Uint8Array; // 3 * nColors
  indexedFrames: Uint8Array[]; // each length width * height
}

/**
 * Builds a single shared <= 256-color palette across all RGBA frames and maps
 * every pixel to its nearest palette index (exact match for <=256 unique colors).
 */
export function buildSharedPalette(
  frames: ImageData[],
  maxColors = 256
): PaletteQuantizedFrames {
  const width = frames[0].width;
  const height = frames[0].height;
  const limit = Math.max(2, Math.min(256, maxColors));

  // Count exact RGB colors across all frames
  const colorCounts = new Map<number, number>();
  for (const frame of frames) {
    const d = frame.data;
    for (let i = 0; i < d.length; i += 4) {
      const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      colorCounts.set(key, (colorCounts.get(key) || 0) + 1);
    }
  }

  let paletteKeys: number[];
  if (colorCounts.size <= limit) {
    // Pure black first if present
    paletteKeys = Array.from(colorCounts.keys()).sort((a, b) => a - b);
  } else {
    // Always preserve pure black + top frequent colors with diversity buckets
    const sorted = Array.from(colorCounts.entries()).sort((a, b) => b[1] - a[1]);
    const picked: number[] = [];
    if (colorCounts.has(0)) picked.push(0);
    for (const [key] of sorted) {
      if (picked.length >= limit) break;
      if (key === 0) continue;
      picked.push(key);
    }
    paletteKeys = picked;
  }

  const nColors = paletteKeys.length;
  const paletteRgb = new Uint8Array(nColors * 3);
  const exactMap = new Map<number, number>();
  for (let i = 0; i < nColors; i++) {
    const k = paletteKeys[i];
    paletteRgb[i * 3] = (k >> 16) & 255;
    paletteRgb[i * 3 + 1] = (k >> 8) & 255;
    paletteRgb[i * 3 + 2] = k & 255;
    exactMap.set(k, i);
  }

  const nearestCache = new Map<number, number>();
  const findNearest = (key: number): number => {
    const exact = exactMap.get(key);
    if (exact !== undefined) return exact;
    const cached = nearestCache.get(key);
    if (cached !== undefined) return cached;

    const r = (key >> 16) & 255;
    const g = (key >> 8) & 255;
    const b = key & 255;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < nColors; i++) {
      const dr = r - paletteRgb[i * 3];
      const dg = g - paletteRgb[i * 3 + 1];
      const db = b - paletteRgb[i * 3 + 2];
      const dist = dr * dr + dg * dg + db * db;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    nearestCache.set(key, bestIdx);
    return bestIdx;
  };

  const indexedFrames = frames.map((frame) => {
    const d = frame.data;
    const out = new Uint8Array(width * height);
    for (let p = 0; p < width * height; p++) {
      const off = p * 4;
      const key = (d[off] << 16) | (d[off + 1] << 8) | d[off + 2];
      out[p] = findNearest(key);
    }
    return out;
  });

  return { width, height, paletteRgb, indexedFrames };
}

export interface DemiurgHeaderExport {
  code: string;
  stats: {
    width: number;
    height: number;
    boxX: number;
    boxY: number;
    boxW: number;
    boxH: number;
    fps: number;
    totalFrames: number;
    uniqueFrames: number;
    timelineSteps: number;
    paletteCount: number;
    rleBlobBytes: number;
    totalFlashBytes: number;
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Generates a ready-to-compile Demiurg ESP32-C5 PROGMEM PackBits-RLE RGB565 C++ header.
 */
export function generateDemiurgCppHeader(
  quantized: PaletteQuantizedFrames,
  fps: number,
  animationId: string,
  cppNamespace = 'demiurg_attack_anim'
): DemiurgHeaderExport {
  const { width: w, height: h, paletteRgb, indexedFrames } = quantized;
  const nColors = paletteRgb.length / 3;
  const pal565: number[] = [];
  const blackIndices = new Set<number>();

  for (let i = 0; i < nColors; i++) {
    const c565 = rgb888ToRgb565(paletteRgb[i * 3], paletteRgb[i * 3 + 1], paletteRgb[i * 3 + 2]);
    pal565.push(c565);
    if (c565 === 0) blackIndices.add(i);
  }

  // Merge consecutive identical frames
  const seq: { frame: Uint8Array; hold: number }[] = [];
  for (const f of indexedFrames) {
    if (seq.length > 0 && seq[seq.length - 1].hold < 255 && bytesEqual(seq[seq.length - 1].frame, f)) {
      seq[seq.length - 1].hold++;
    } else {
      seq.push({ frame: f, hold: 1 });
    }
  }

  // Deduplicate non-consecutive identical frames
  const uniqueFrames: Uint8Array[] = [];
  const timeline: { frame: number; hold: number }[] = [];
  for (const item of seq) {
    let idx = uniqueFrames.findIndex((u) => bytesEqual(u, item.frame));
    if (idx === -1) {
      idx = uniqueFrames.length;
      uniqueFrames.push(item.frame);
    }
    timeline.push({ frame: idx, hold: item.hold });
  }

  // Global non-black bounding box
  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;
  for (const f of uniqueFrames) {
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        if (!blackIndices.has(f[rowOff + x])) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }
  if (maxX < minX) {
    minX = 0;
    maxX = w - 1;
    minY = 0;
    maxY = h - 1;
  }

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;

  const blobChunks: Uint8Array[] = [];
  const offsets: number[] = [];
  const lengths: number[] = [];
  let blobLen = 0;

  for (const f of uniqueFrames) {
    const crop = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) {
      const srcRow = (minY + y) * w + minX;
      crop.set(f.subarray(srcRow, srcRow + bw), y * bw);
    }
    const enc = rleEncode(crop);
    // Verify lossless round-trip
    const dec = rleDecode(enc, bw * bh);
    if (!bytesEqual(dec, crop)) {
      throw new Error('PackBits RLE round-trip verification failed');
    }
    offsets.push(blobLen);
    lengths.push(enc.length);
    blobChunks.push(enc);
    blobLen += enc.length;
  }

  const blob = new Uint8Array(blobLen);
  let pos = 0;
  for (const chunk of blobChunks) {
    blob.set(chunk, pos);
    pos += chunk.length;
  }

  const safeNs = cppNamespace.replace(/[^a-zA-Z0-9_]/g, '_') || 'demiurg_attack_anim';
  const lines: string[] = [];
  lines.push('#pragma once');
  lines.push('// Auto-generated by Demiurg ASCII Studio');
  lines.push(`// Source: ${animationId} (${w}x${h}, ${indexedFrames.length} frames @ ${fps} fps)`);
  lines.push('#include <stdint.h>');
  lines.push('#include <pgmspace.h>');
  lines.push('');
  lines.push(`namespace ${safeNs} {`);
  lines.push(`constexpr int16_t kBoxX = ${minX};`);
  lines.push(`constexpr int16_t kBoxY = ${minY};`);
  lines.push(`constexpr int16_t kBoxW = ${bw};`);
  lines.push(`constexpr int16_t kBoxH = ${bh};`);
  lines.push(`constexpr uint16_t kFps = ${fps};`);
  lines.push(`constexpr uint16_t kPaletteCount = ${nColors};`);
  lines.push(`constexpr uint16_t kUniqueFrames = ${uniqueFrames.length};`);
  lines.push(`constexpr uint16_t kTimelineLen = ${timeline.length};`);
  lines.push('');

  lines.push(`static const uint16_t kPalette[${nColors}] PROGMEM = {`);
  for (let i = 0; i < nColors; i += 12) {
    const row = pal565
      .slice(i, i + 12)
      .map((c) => `0x${c.toString(16).toUpperCase().padStart(4, '0')}`)
      .join(', ');
    lines.push(`  ${row},`);
  }
  lines.push('};');
  lines.push('');

  lines.push(`static const uint32_t kFrameOffset[${uniqueFrames.length}] PROGMEM = {`);
  lines.push(`  ${offsets.join(', ')}`);
  lines.push('};');
  lines.push(`static const uint16_t kFrameLength[${uniqueFrames.length}] PROGMEM = {`);
  lines.push(`  ${lengths.join(', ')}`);
  lines.push('};');
  lines.push('');

  lines.push('struct Step { uint8_t frame; uint8_t hold; };');
  lines.push(`static const Step kTimeline[${timeline.length}] PROGMEM = {`);
  for (let i = 0; i < timeline.length; i += 8) {
    const row = timeline
      .slice(i, i + 8)
      .map((s) => `{${s.frame}, ${s.hold}}`)
      .join(', ');
    lines.push(`  ${row},`);
  }
  lines.push('};');
  lines.push('');

  lines.push(`static const uint8_t kRleBlob[${blob.length}] PROGMEM = {`);
  for (let i = 0; i < blob.length; i += 16) {
    const slice = Array.from(blob.subarray(i, i + 16))
      .map((b) => `0x${b.toString(16).toUpperCase().padStart(2, '0')}`)
      .join(', ');
    lines.push(`  ${slice},`);
  }
  lines.push('};');
  lines.push(`} // namespace ${safeNs}`);
  lines.push('');

  const totalFlashBytes =
    blob.length + nColors * 2 + uniqueFrames.length * 6 + timeline.length * 2;

  return {
    code: lines.join('\n'),
    stats: {
      width: w,
      height: h,
      boxX: minX,
      boxY: minY,
      boxW: bw,
      boxH: bh,
      fps,
      totalFrames: indexedFrames.length,
      uniqueFrames: uniqueFrames.length,
      timelineSteps: timeline.length,
      paletteCount: nColors,
      rleBlobBytes: blob.length,
      totalFlashBytes,
    },
  };
}
