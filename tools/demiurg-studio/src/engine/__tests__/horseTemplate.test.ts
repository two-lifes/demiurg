import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { editTemplate, HORSE_FLASH_BYTES, loadHorseMedia } from '../horseTemplate';
import { createDefaultProject, HORSE_TEMPLATE, STUDIO_PRESETS } from '../presets';
import { exportDemiurgHeaderFromFrames, renderAllFrames } from '../rvganimExporter';
import { getTotalFrames, type StudioProject } from '../types';

describe('Horse Attack template', () => {
  beforeAll(() => {
    vi.stubGlobal('ImageData', class {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray | number, width: number, height: number) {
        this.width = typeof data === 'number' ? data : width;
        this.height = typeof data === 'number' ? width : height;
        this.data = typeof data === 'number' ? new Uint8ClampedArray(data * width * 4) : data;
      }
    });
  });
  afterAll(() => vi.unstubAllGlobals());

  it('reopens the original frames and reproduces the entire firmware header', async () => {
    const project: StudioProject = JSON.parse(JSON.stringify(HORSE_TEMPLATE));
    expect(project.template).toEqual({ id: 'horse_attack', mode: 'original' });
    const media = loadHorseMedia(project.template!.mode);
    const frames = renderAllFrames(media, project);
    const { code, stats } = exportDemiurgHeaderFromFrames(frames, project);
    expect(stats).toMatchObject({
      width: 240, height: 245, fps: 8, totalFrames: 15, uniqueFrames: 15,
      boxX: 0, boxY: 100, boxW: 228, boxH: 131, paletteCount: 13, rleBlobBytes: 126318,
      totalFlashBytes: HORSE_FLASH_BYTES,
    });
    // Pin the original DemiurgAttackAnim.h even if the firmware animation changes later.
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
    const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    expect(hash).toBe('b865b15117b2fda1822731ba1aeadc25f47913f37d4ba14bf067a76645b5bf87');
  });

  it('can reposition and retime the original without applying the ASCII palette', () => {
    const media = loadHorseMedia('original');
    const project: StudioProject = {
      ...HORSE_TEMPLATE,
      timing: { ...HORSE_TEMPLATE.timing, fps: 16 },
      spatial: { ...HORSE_TEMPLATE.spatial, offsetX: 5, offsetY: -10 },
      colorFx: { ...HORSE_TEMPLATE.colorFx, paletteLimit: 4 },
    };
    const frames = renderAllFrames(media, project);
    const { stats } = exportDemiurgHeaderFromFrames(frames, project);
    expect(stats).toMatchObject({
      fps: 16, totalFrames: 30, uniqueFrames: 15, paletteCount: 13,
      boxX: 5, boxY: 90, boxW: 228, boxH: 131, rleBlobBytes: 126318,
    });
    expect(frames[0].data.slice(0, 4)).toEqual(new Uint8ClampedArray([0, 0, 0, 255]));
  });

  it('keeps the built-in source when editing and applies just the style to other media', () => {
    const edited = editTemplate(HORSE_TEMPLATE);
    expect(edited.template).toEqual({ id: 'horse_attack', mode: 'ascii' });
    expect(HORSE_TEMPLATE.template?.mode).toBe('original');
    const media = loadHorseMedia('ascii');
    expect(media.frames).toHaveLength(15);
    expect(media.frames[0].data.some((v, i) => i % 4 !== 3 && v > 0)).toBe(true);
    const base = createDefaultProject();
    const styled = STUDIO_PRESETS.find((p) => p.id === 'horse_style')!.apply(base);
    expect(styled.template).toBeUndefined();
    expect(styled.name).toBe(base.name);
    expect(styled.ascii).toMatchObject({ generationMode: 'random', customRamp: 'demiurg', cellHeight: 7 });
    expect(getTotalFrames(styled.timing)).toBe(15);
  });
});
