import { parseGIF, decompressFrames } from 'gifuct-js';
import type { SourceMedia } from './types';

/**
 * Generates a high-contrast shaded skull PNG (transparent background,
 * bright bone highlights, smooth gray penumbra shadows, 45° diagonal jawline
 * & cheekbones) so users can immediately test shadow shimmer & directional / \ edges.
 */
export function createDemoSkullMedia(width = 240, height = 240): SourceMedia {
  const data = new Uint8ClampedArray(width * height * 4);
  const cx = width * 0.5;
  const cy = height * 0.45;
  const rx = width * 0.34;
  const ry = height * 0.36;

  const setPx = (x: number, y: number, v: number, a: number) => {
    const idx = (y * width + x) * 4;
    const c = Math.max(0, Math.min(255, Math.round(v)));
    const al = Math.max(0, Math.min(255, Math.round(a)));
    data[idx] = c;
    data[idx + 1] = c;
    data[idx + 2] = c;
    data[idx + 3] = al;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Normalized coords relative to cranium center
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;

      // Cranium dome (upper rounded ellipsoid)
      const craniumDist = Math.sqrt(nx * nx * 1.02 + Math.pow((ny + 0.14) / 0.92, 2));

      // Tapered diagonal cheekbones & jaw (45° angled sides!)
      const jawTop = ny > 0.12 && ny < 1.12;
      const jawHalfW = Math.max(0.18, 0.94 - Math.max(0, ny - 0.1) * 0.56);
      const jawDist = jawTop
        ? Math.max(Math.abs(nx) / jawHalfW, (ny - 0.12) / 1.02)
        : 2.0;

      // Combine cranium + tapered jaw with smooth union
      const d = Math.min(craniumDist, jawDist);
      if (d > 1.06) continue;

      // Soft outer penumbra alpha & shadow falloff at edges
      const edgeFade = d <= 0.9 ? 1.0 : Math.max(0, 1.0 - (d - 0.9) / 0.16);
      // 3D sphere-like shading: bright white forehead/cheekbones, gray shaded edges
      const lx = nx * 0.72 + 0.12;
      const ly = (ny + 0.15) * 0.65;
      const z2 = Math.max(0, 1.0 - (lx * lx + ly * ly) * 0.95);
      let shade = 0.22 + 0.88 * Math.pow(z2, 0.58);

      // Cheekbone highlights
      const cheekL = Math.hypot((nx + 0.48) * 1.5, (ny - 0.24) * 2.1);
      const cheekR = Math.hypot((nx - 0.48) * 1.5, (ny - 0.24) * 2.1);
      if (cheekL < 0.45) shade += (0.45 - cheekL) * 0.35;
      if (cheekR < 0.45) shade += (0.45 - cheekR) * 0.35;

      // Brow ridge highlight
      const brow = Math.hypot(nx * 0.9, (ny + 0.16) * 4.5);
      if (brow < 0.65) shade += (0.65 - brow) * 0.25;

      // Eye sockets (deep dark voids with soft gray rim shadows)
      const eyeL = Math.hypot((nx + 0.34) * 1.15, (ny - 0.04) * 1.38);
      const eyeR = Math.hypot((nx - 0.34) * 1.15, (ny - 0.04) * 1.38);
      const minEye = Math.min(eyeL, eyeR);
      if (minEye < 0.27) {
        continue; // Transparent hollow socket
      } else if (minEye < 0.42) {
        // Soft shaded orbital shadow ring
        const t = (minEye - 0.27) / 0.15;
        shade *= 0.22 + 0.78 * t;
      }

      // Nasal cavity (inverted heart / triangle with 45° walls)
      const noseY = ny - 0.34;
      const noseHalfW = noseY > -0.14 && noseY < 0.15 ? 0.03 + (noseY + 0.14) * 0.44 : -1;
      if (noseHalfW > 0 && Math.abs(nx) < noseHalfW) {
        continue;
      } else if (noseHalfW > 0 && Math.abs(nx) < noseHalfW + 0.09) {
        shade *= 0.48;
      }

      // Teeth vertical grooves along lower jaw
      if (ny > 0.64 && ny < 1.04 && Math.abs(nx) < 0.46) {
        const toothWave = Math.abs(Math.sin(nx * Math.PI * 5.5));
        if (toothWave < 0.18 && ny > 0.72) {
          shade *= 0.18;
        } else {
          shade *= 0.62 + 0.35 * toothWave;
        }
      }

      // Jawline shadow crease
      if (ny > 0.56 && ny < 0.66 && Math.abs(nx) < 0.55) {
        shade *= 0.55;
      }

      // Outer edge shadow falloff so edge ASCII glyphs are gray (not pure white)
      if (d > 0.72) {
        const rimT = Math.min(1, (d - 0.72) / 0.34);
        shade *= 1.0 - rimT * 0.62;
      }

      const luma = Math.max(0.08, Math.min(1.0, shade)) * 255;
      const alpha = Math.pow(edgeFade, 0.75) * 255;
      setPx(x, y, luma, alpha);
    }
  }

  return {
    name: 'Demo Skull (Alpha PNG)',
    kind: 'builtin_demo',
    width,
    height,
    frames: [new ImageData(data, width, height)],
    frameDurationsMs: [100],
  };
}

export async function loadMediaFile(file: File): Promise<SourceMedia> {
  const lower = file.name.toLowerCase();
  const isGif = file.type === 'image/gif' || lower.endsWith('.gif');
  const isVideo =
    file.type.startsWith('video/') ||
    lower.endsWith('.mp4') ||
    lower.endsWith('.webm') ||
    lower.endsWith('.mov');

  if (isGif) {
    return loadGifFile(file);
  }
  if (isVideo) {
    return loadVideoFile(file);
  }
  return loadImageFile(file);
}

async function loadImageFile(file: File): Promise<SourceMedia> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  bitmap.close();
  return {
    name: file.name,
    kind: 'image',
    width: canvas.width,
    height: canvas.height,
    frames: [imgData],
    frameDurationsMs: [100],
  };
}

async function loadGifFile(file: File): Promise<SourceMedia> {
  const buffer = await file.arrayBuffer();
  const gif = parseGIF(buffer);
  const decoded = decompressFrames(gif, true);
  if (!decoded.length) {
    return loadImageFile(file);
  }

  const width = gif.lsd.width;
  const height = gif.lsd.height;
  const compCanvas = document.createElement('canvas');
  compCanvas.width = width;
  compCanvas.height = height;
  const compCtx = compCanvas.getContext('2d', { willReadFrequently: true });
  if (!compCtx) throw new Error('Canvas 2D context unavailable');

  const patchCanvas = document.createElement('canvas');
  const patchCtx = patchCanvas.getContext('2d');
  if (!patchCtx) throw new Error('Patch canvas unavailable');

  const frames: ImageData[] = [];
  const durations: number[] = [];
  const maxFrames = Math.min(decoded.length, 120);

  for (let i = 0; i < maxFrames; i++) {
    const f = decoded[i];
    const prevSnapshot = f.disposalType === 3 ? compCtx.getImageData(0, 0, width, height) : null;

    patchCanvas.width = f.dims.width;
    patchCanvas.height = f.dims.height;
    const patchData = new ImageData(new Uint8ClampedArray(f.patch), f.dims.width, f.dims.height);
    patchCtx.putImageData(patchData, 0, 0);
    compCtx.drawImage(patchCanvas, f.dims.left, f.dims.top);

    frames.push(compCtx.getImageData(0, 0, width, height));
    durations.push(Math.max(20, (f.delay || 5) * 10));

    if (f.disposalType === 2) {
      compCtx.clearRect(f.dims.left, f.dims.top, f.dims.width, f.dims.height);
    } else if (f.disposalType === 3 && prevSnapshot) {
      compCtx.putImageData(prevSnapshot, 0, 0);
    }
  }

  return {
    name: file.name,
    kind: 'gif',
    width,
    height,
    frames,
    frameDurationsMs: durations,
  };
}

async function loadVideoFile(file: File): Promise<SourceMedia> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;

    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Не удалось декодировать видео'));
    });

    const duration = Math.min(4.0, Math.max(0.5, video.duration || 2.0));
    const sampleFps = 24;
    const count = Math.max(2, Math.min(90, Math.floor(duration * sampleFps)));
    const w = Math.min(480, video.videoWidth || 240);
    const h = Math.round((w / (video.videoWidth || 240)) * (video.videoHeight || 320));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    const frames: ImageData[] = [];
    const durations: number[] = [];

    for (let i = 0; i < count; i++) {
      const t = (i / count) * duration;
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
        video.currentTime = Math.min(duration - 0.01, t);
      });
      ctx.drawImage(video, 0, 0, w, h);
      frames.push(ctx.getImageData(0, 0, w, h));
      durations.push(Math.round(1000 / sampleFps));
    }

    return {
      name: file.name,
      kind: 'video',
      width: w,
      height: h,
      frames,
      frameDurationsMs: durations,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
