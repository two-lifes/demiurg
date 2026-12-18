import pako from 'pako';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import {
  analyzeGrid,
  drawAsciiFrameToCanvas,
  evaluateAsciiFrame,
  getOriginalFrame,
  getSourceFrameForIndex,
  sampleSourceToCanvas,
} from './asciiEngine';
import { buildSharedPalette, generateDemiurgCppHeader, type DemiurgHeaderExport } from './rle565';
import { getTotalFrames, sanitizeAnimationId, type SourceMedia, type StudioProject } from './types';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const hashBuf = await crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function imageDataToPngBytes(img: ImageData): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.putImageData(img, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Renders all animation frames to pixel-exact ImageData[].
 */
export function renderAllFrames(
  media: SourceMedia,
  project: StudioProject,
  onProgress?: (current: number, total: number) => void
): ImageData[] {
  const total = getTotalFrames(project.timing);
  if (project.template?.mode === 'original') {
    return Array.from({ length: total }, (_, i) => {
      const frame = getOriginalFrame(media, project, i);
      onProgress?.(i + 1, total);
      return frame;
    });
  }
  const canvas = document.createElement('canvas');
  canvas.width = project.canvas.width;
  canvas.height = project.canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // Cache grid if source is static single-frame image (huge speed boost!)
  let staticGrid =
    media.frames.length === 1
      ? analyzeGrid(sampleSourceToCanvas(media.frames[0], project), project)
      : null;

  const frames: ImageData[] = [];
  for (let i = 0; i < total; i++) {
    const grid =
      staticGrid ??
      analyzeGrid(sampleSourceToCanvas(getSourceFrameForIndex(media, i, total), project), project);
    const evaluated = evaluateAsciiFrame(grid, i, project);
    drawAsciiFrameToCanvas(ctx, evaluated, project, { frameIdx: i });
    frames.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    onProgress?.(i + 1, total);
  }
  return frames;
}

/**
 * Encodes ImageData[] to an animated GIF Uint8Array via gifenc.
 */
export function encodeGifBytes(frames: ImageData[], fps: number): Uint8Array {
  const gif = GIFEncoder();
  const delayMs = Math.max(20, Math.round(1000 / Math.max(1, fps)));
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const palette = quantize(f.data, 128);
    const index = applyPalette(f.data, palette);
    gif.writeFrame(index, f.width, f.height, {
      palette,
      delay: delayMs,
      repeat: i === 0 ? 0 : undefined,
    });
  }
  gif.finish();
  return gif.bytes();
}

/**
 * Packs YXT atlas matching RVGANIM-FORMAT.txt:
 *   offset = ((y * width + x) * frame_count + t)
 */
export function packYxtAtlas(
  indexedFrames: Uint8Array[],
  width: number,
  height: number
): Uint8Array {
  const tCount = indexedFrames.length;
  const raw = new Uint8Array(width * height * tCount);
  const pixelCount = width * height;
  for (let p = 0; p < pixelCount; p++) {
    const base = p * tCount;
    for (let t = 0; t < tCount; t++) {
      raw[base + t] = indexedFrames[t][p];
    }
  }
  return pako.deflate(raw, { level: 9 });
}

export interface RvganimBuildResult {
  blob: Blob;
  bytes: Uint8Array;
  atlasZlibBytes: number;
  paletteCount: number;
  frameCount: number;
}

function exportPaletteLimit(project: StudioProject, fallback: number): number {
  // An ASCII palette setting must not requantize the original firmware pixels.
  if (project.template?.mode === 'original') return 256;
  const limit = project.colorFx.paletteLimit;
  return limit > 0 ? Math.min(256, limit) : fallback;
}

/**
 * Exports a 100% Revenge Animation Schema 1 .rvganim ZIP archive,
 * compatible with Revenge Pi AND tools/convert_boot_anim.py!
 */
export async function exportRvganimPackage(
  frames: ImageData[],
  project: StudioProject,
  onProgress?: (label: string, pct: number) => void
): Promise<RvganimBuildResult> {
  const width = project.canvas.width;
  const height = project.canvas.height;
  const fps = project.timing.fps;
  const id = sanitizeAnimationId(project.animationId || project.name);
  const cleanName = (project.name || 'Demiurg Animation').trim().slice(0, 48) || 'Demiurg Animation';

  onProgress?.('Квантование общей палитры...', 15);
  const quantized = buildSharedPalette(frames, exportPaletteLimit(project, 128));

  // Reconstruct lossless PNG frames from quantized palette so PNG and atlas match byte-for-byte!
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const manifestFrames: { file: string; sha256: string }[] = [];
  let posterPng: Uint8Array | null = null;
  const midIdx = Math.floor(frames.length / 2);

  for (let t = 0; t < frames.length; t++) {
    const idxBuf = quantized.indexedFrames[t];
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let p = 0; p < width * height; p++) {
      const ci = idxBuf[p] * 3;
      rgba[p * 4] = quantized.paletteRgb[ci];
      rgba[p * 4 + 1] = quantized.paletteRgb[ci + 1];
      rgba[p * 4 + 2] = quantized.paletteRgb[ci + 2];
      rgba[p * 4 + 3] = 255;
    }
    const pngBytes = await imageDataToPngBytes(new ImageData(rgba, width, height));
    const file = `frames/${String(t).padStart(6, '0')}.png`;
    const sha256 = await sha256Hex(pngBytes);
    zip.file(file, pngBytes);
    manifestFrames.push({ file, sha256 });
    if (t === midIdx) posterPng = pngBytes;

    onProgress?.(`Упаковка PNG (${t + 1}/${frames.length})`, 15 + Math.round(((t + 1) / frames.length) * 50));
  }

  onProgress?.('Сжатие YXT atlas.zlib...', 72);
  const atlasZlib = packYxtAtlas(quantized.indexedFrames, width, height);
  zip.file('atlas.zlib', atlasZlib);
  zip.file('palette.rgb', quantized.paletteRgb);

  if (posterPng) {
    zip.file('poster.png', posterPng);
  }

  onProgress?.('Сборка preview.gif...', 82);
  const previewGif = encodeGifBytes(frames, fps);
  zip.file('preview.gif', previewGif);

  const manifest = {
    format: 'revenge-animation',
    schema: 1,
    name: cleanName,
    id,
    width,
    height,
    fps,
    frame_count: frames.length,
    duration_ms: Number(((frames.length * 1000) / fps).toFixed(2)),
    color_mode: 'RGB24',
    seed: project.timing.seed,
    frames: manifestFrames,
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('project.json', JSON.stringify(project, null, 2));
  zip.file(
    'stats.json',
    JSON.stringify(
      {
        width,
        height,
        fps,
        frame_count: frames.length,
        palette_colors: quantized.paletteRgb.length / 3,
        atlas_zlib_bytes: atlasZlib.length,
        raw_rgb_bytes: width * height * frames.length * 3,
      },
      null,
      2
    )
  );

  onProgress?.('Финализация ZIP...', 95);
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const blobPart = new Uint8Array(bytes.byteLength);
  blobPart.set(bytes);
  const blob = new Blob([blobPart], { type: 'application/zip' });
  onProgress?.('Готово', 100);

  return {
    blob,
    bytes,
    atlasZlibBytes: atlasZlib.length,
    paletteCount: quantized.paletteRgb.length / 3,
    frameCount: frames.length,
  };
}

export function exportDemiurgHeaderFromFrames(
  frames: ImageData[],
  project: StudioProject
): DemiurgHeaderExport {
  const quantized = buildSharedPalette(frames, exportPaletteLimit(project, 64));
  return generateDemiurgCppHeader(
    quantized,
    project.timing.fps,
    sanitizeAnimationId(project.animationId || project.name),
    project.cppNamespace || 'demiurg_attack_anim'
  );
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
