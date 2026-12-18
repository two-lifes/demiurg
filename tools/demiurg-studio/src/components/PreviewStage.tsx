import React, { useEffect, useRef, useState } from 'react';
import { Eye, Grid3x3, ShieldAlert, Smartphone, SplitSquareHorizontal, UploadCloud } from 'lucide-react';
import {
  analyzeGrid,
  drawAsciiFrameToCanvas,
  evaluateAsciiFrame,
  getOriginalFrame,
  getSourceFrameForIndex,
  sampleSourceToCanvas,
} from '../engine/asciiEngine';
import { getTotalFrames, type SourceMedia, type StudioProject } from '../engine/types';

interface PreviewStageProps {
  media: SourceMedia;
  project: StudioProject;
  frameIdx: number;
  onPanOffset: (dx: number, dy: number) => void;
  onDropFile: (file: File) => void;
}

export const PreviewStage: React.FC<PreviewStageProps> = ({
  media,
  project,
  frameIdx,
  onPanOffset,
  onDropFile,
}) => {
  const asciiCanvasRef = useRef<HTMLCanvasElement>(null);
  const origCanvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const [zoomMode, setZoomMode] = useState<'fit' | 1 | 2 | 3>('fit');
  const [fitScale, setFitScale] = useState<number>(1.8);
  const [showBezel, setShowBezel] = useState<boolean>(true);
  const [showAttackHud, setShowAttackHud] = useState<boolean>(true);
  const [splitCompare, setSplitCompare] = useState<boolean>(false);
  const [splitPos, setSplitPos] = useState<number>(50);
  const [showShimmerMask, setShowShimmerMask] = useState<boolean>(false);
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [dragOver, setDragOver] = useState<boolean>(false);
  const original = project.template?.mode === 'original';

  const dragPanRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  // Cache resampled & analyzed grid for static images so playback runs at smooth 60 FPS!
  const staticCacheRef = useRef<{
    key: string;
    rgba: Uint8ClampedArray;
    grid: ReturnType<typeof analyzeGrid>;
  } | null>(null);

  useEffect(() => {
    const asciiCanvas = asciiCanvasRef.current;
    if (!asciiCanvas) return;
    const ctx = asciiCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    if (original) {
      ctx.putImageData(getOriginalFrame(media, project, frameIdx), 0, 0);
      return;
    }

    const total = getTotalFrames(project.timing);
    const srcFrame = getSourceFrameForIndex(media, frameIdx, total);

    const staticKey =
      media.frames.length === 1
        ? JSON.stringify([
            media.name,
            media.width,
            media.height,
            project.canvas,
            project.spatial,
            project.ascii.cellHeight,
            project.ascii.cellAspect,
            project.ascii.letterSpacing,
            project.ascii.invertLuma,
            project.ascii.edgeThreshold,
            project.shimmer.minLuma,
            project.shimmer.maxLuma,
          ])
        : '';

    let rgba: Uint8ClampedArray;
    let grid: ReturnType<typeof analyzeGrid>;

    if (staticKey && staticCacheRef.current?.key === staticKey) {
      rgba = staticCacheRef.current.rgba;
      grid = staticCacheRef.current.grid;
    } else {
      rgba = sampleSourceToCanvas(srcFrame, project);
      grid = analyzeGrid(rgba, project);
      if (staticKey) {
        staticCacheRef.current = { key: staticKey, rgba, grid };
      }
    }

    const evaluated = evaluateAsciiFrame(grid, frameIdx, project);
    drawAsciiFrameToCanvas(ctx, evaluated, project, {
      showShimmerMask,
      showGrid,
      frameIdx,
    });

    if (splitCompare && origCanvasRef.current) {
      const octx = origCanvasRef.current.getContext('2d');
      if (octx) {
        octx.fillStyle = project.colorFx.backgroundColor;
        octx.fillRect(0, 0, project.canvas.width, project.canvas.height);
        const tmp = document.createElement('canvas');
        tmp.width = project.canvas.width;
        tmp.height = project.canvas.height;
        const tctx = tmp.getContext('2d');
        if (tctx) {
          tctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), project.canvas.width, project.canvas.height), 0, 0);
          octx.drawImage(tmp, 0, 0);
        }
      }
    }
  }, [media, project, frameIdx, showShimmerMask, showGrid, splitCompare, original, showBezel]);

  const W = project.canvas.width;
  const H = project.canvas.height;
  const isAttackMode = project.canvas.preset === 'demiurg_attack';
  const isFullMode = project.canvas.preset === 'demiurg_full';
  const hudSupported = isAttackMode || isFullMode;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const recalc = () => {
      const padW = showBezel ? 64 : 32;
      const padH = showBezel ? 88 : 36;
      const availW = Math.max(160, el.clientWidth - padW);
      const availH = Math.max(180, el.clientHeight - padH);
      const totalH = isAttackMode && showBezel ? H + 75 : H;
      const scale = Math.min(availW / W, availH / totalH, 2.5);
      setFitScale(Math.max(0.75, Math.round(scale * 20) / 20));
    };
    recalc();
    const ro = new ResizeObserver(recalc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H, isAttackMode, showBezel]);

  const zoomScale = zoomMode === 'fit' ? fitScale : zoomMode;
  const displayW = Math.round(W * zoomScale);
  const displayH = Math.round(H * zoomScale);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    dragPanRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: project.spatial.offsetX,
      origY: project.spatial.offsetY,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragPanRef.current) return;
    const dx = Math.round((e.clientX - dragPanRef.current.startX) / zoomScale);
    const dy = Math.round((e.clientY - dragPanRef.current.startY) / zoomScale);
    onPanOffset(
      Math.max(-120, Math.min(120, dragPanRef.current.origX + dx)),
      Math.max(-160, Math.min(160, dragPanRef.current.origY + dy))
    );
  };

  const handlePointerUp = () => {
    dragPanRef.current = null;
  };

  const canvasBlock = (
    <div
      className="split-container"
      style={{ width: displayW, height: displayH }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      title="Перетаскивайте мышью, чтобы смещать исходник"
    >
      <canvas
        ref={asciiCanvasRef}
        width={W}
        height={H}
        className="pixel-canvas"
        style={{ width: displayW, height: displayH }}
      />

      {!original && splitCompare && (
        <>
          <div className="split-original-layer" style={{ width: `${splitPos}%` }}>
            <canvas
              ref={origCanvasRef}
              width={W}
              height={H}
              className="pixel-canvas"
              style={{ width: displayW, height: displayH }}
            />
          </div>
          <div className="split-divider" style={{ left: `${splitPos}%` }} />
        </>
      )}

      {showAttackHud && hudSupported && (
        <div
          className="attack-hud-overlay"
          style={{
            top: isFullMode ? Math.round(20 * zoomScale) : 0,
            height: Math.round(80 * zoomScale),
          }}
        >
          {/* Blood-red accent stripe */}
          <div
            style={{
              position: 'absolute',
              left: Math.round(6 * zoomScale),
              top: Math.round(6 * zoomScale),
              width: Math.max(2, Math.round(3 * zoomScale)),
              height: Math.round(22 * zoomScale),
              background: '#c80010',
            }}
          />
          {/* Pulsing dot */}
          <div
            style={{
              position: 'absolute',
              left: Math.round(13 * zoomScale),
              top: Math.round(7 * zoomScale),
              width: Math.max(4, Math.round(4 * zoomScale)),
              height: Math.max(4, Math.round(4 * zoomScale)),
              borderRadius: '50%',
              background: '#ec0020',
            }}
          />
          {/* Row 1: ATTACK ACTIVE + timer */}
          <div
            style={{
              position: 'absolute',
              left: Math.round(22 * zoomScale),
              right: Math.round(8 * zoomScale),
              top: Math.round(5 * zoomScale),
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: Math.max(7, Math.round(7.5 * zoomScale)),
              lineHeight: 1,
              letterSpacing: '0.02em',
            }}
          >
            <span style={{ color: '#c80010', fontWeight: 700 }}>ATTACK ACTIVE</span>
            <span style={{ color: '#a80810' }}>00:14</span>
          </div>
          {/* Row 2: Attack Type */}
          <div
            style={{
              position: 'absolute',
              left: Math.round(13 * zoomScale),
              top: Math.round(18 * zoomScale),
              fontSize: Math.max(7.5, Math.round(8 * zoomScale)),
              lineHeight: 1,
              fontWeight: 700,
              color: '#ec0020',
              letterSpacing: '0.02em',
            }}
          >
            DEAUTH FLOOD
          </div>
          {/* Blood hairline */}
          <div
            style={{
              position: 'absolute',
              left: Math.round(6 * zoomScale),
              right: Math.round(6 * zoomScale),
              top: Math.round(32 * zoomScale),
              height: Math.max(1, Math.round(1 * zoomScale)),
              background: '#580008',
            }}
          />
          {/* Row 3: Target Network (white) */}
          <div
            style={{
              position: 'absolute',
              left: Math.round(8 * zoomScale),
              right: Math.round(6 * zoomScale),
              top: Math.round(38 * zoomScale),
              fontSize: Math.max(7, Math.round(7.2 * zoomScale)),
              lineHeight: 1,
              color: '#ffffff',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
            }}
          >
            NET: TP-Link_C207_5G  CH:36
          </div>
          {/* Row 4: Scope (light gray) */}
          <div
            style={{
              position: 'absolute',
              left: Math.round(8 * zoomScale),
              right: Math.round(6 * zoomScale),
              top: Math.round(50 * zoomScale),
              fontSize: Math.max(7, Math.round(7.2 * zoomScale)),
              lineHeight: 1,
              color: '#b4b4b4',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
            }}
          >
            SCOPE: BROADCAST / AS(4) / PS(2)
          </div>
          {/* Row 5: Live TX stats */}
          <div
            style={{
              position: 'absolute',
              left: Math.round(8 * zoomScale),
              right: Math.round(6 * zoomScale),
              top: Math.round(63 * zoomScale),
              fontSize: Math.max(6.5, Math.round(7 * zoomScale)),
              lineHeight: 1,
              color: '#787878',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
            }}
          >
            TX:1420    RATE:185/s   CH:36
          </div>
          {/* Safe-zone boundary line */}
          <div
            className="attack-hud-safe-line"
            style={{ top: Math.round(77 * zoomScale) }}
          >
            <span
              className="attack-hud-safe-tag"
              style={{ fontSize: Math.max(7, Math.round(6.5 * zoomScale)) }}
            >
              ANIM ZONE
            </span>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div
      className="center-stage"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const f = e.dataTransfer.files?.[0];
        if (f) onDropFile(f);
      }}
    >
      <div className="stage-toolbar">
        <div className="stage-toolbar-group">
          {(['fit', 1, 2, 3] as const).map((z) => (
            <button
              key={String(z)}
              type="button"
              className={`btn-pill ${zoomMode === z ? 'active' : ''}`}
              style={{ height: 25, padding: '0 9px', fontSize: 11.5 }}
              onClick={() => setZoomMode(z)}
            >
              {z === 'fit' ? 'Fit' : `${z}×`}
            </button>
          ))}
        </div>

        <div className="stage-toolbar-group">
          <button
            type="button"
            className={`btn-pill ${showBezel ? 'active' : ''}`}
            style={{ height: 25, fontSize: 11.5 }}
            onClick={() => setShowBezel((v) => !v)}
            title="Показать рамку дисплея Demiurg (240×320)"
          >
            <Smartphone size={12.5} />
            <span>Экран Demiurg</span>
          </button>

          {hudSupported && (
            <button
              type="button"
              className={`btn-pill ${showAttackHud ? 'active' : ''}`}
              style={{ height: 25, fontSize: 11.5 }}
              onClick={() => setShowAttackHud((v) => !v)}
              title="Примерить реальный верхний HUD экрана атак (не попадает в экспорт)"
            >
              <ShieldAlert size={12.5} style={{ color: showAttackHud ? '#f87171' : undefined }} />
              <span>HUD атаки</span>
            </button>
          )}

          {!original && (
            <>
              <button
                type="button"
                className={`btn-pill ${showShimmerMask ? 'active' : ''}`}
                style={{ height: 25, fontSize: 11.5 }}
                onClick={() => setShowShimmerMask((v) => !v)}
                title="Подсветить синим ячейки, попадающие под мерцание теней"
              >
                <Eye size={12.5} />
                <span>Маска теней</span>
              </button>

              <button
                type="button"
                className={`btn-pill ${splitCompare ? 'active' : ''}`}
                style={{ height: 25, fontSize: 11.5 }}
                onClick={() => setSplitCompare((v) => !v)}
                title="Сравнить оригинал и ASCII"
              >
                <SplitSquareHorizontal size={12.5} />
                <span>Сравнить</span>
              </button>

              <button
                type="button"
                className={`btn-icon ${showGrid ? 'active' : ''}`}
                style={{ width: 25, height: 25 }}
                onClick={() => setShowGrid((v) => !v)}
                title="Показать сетку символов"
              >
                <Grid3x3 size={13} />
              </button>
            </>
          )}
        </div>
      </div>

      {!original && splitCompare && (
        <div
          style={{
            padding: '6px 18px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            background: 'var(--bg-chrome)',
          }}
        >
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Оригинал</span>
          <input
            type="range"
            className="ag-slider"
            min={0}
            max={100}
            value={splitPos}
            onChange={(e) => setSplitPos(Number(e.target.value))}
          />
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>ASCII</span>
        </div>
      )}

      <div className="stage-viewport" ref={viewportRef}>
        {dragOver && (
          <div className="drop-overlay">
            <UploadCloud size={30} style={{ color: 'var(--accent)' }} />
            <span style={{ fontSize: 14, fontWeight: 500 }}>Отпустите PNG, GIF или MP4</span>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Прозрачный фон PNG сохраняется автоматически
            </span>
          </div>
        )}

        <div className="preview-frame-wrap">
          {showBezel ? (
            <div className="demiurg-bezel">
              <div className="bezel-label">
                <span>DEMIURG · ST7789 240×320</span>
                <span>
                  {W}×{H} {isAttackMode ? '(ATTACK ZONE)' : ''}
                </span>
              </div>
              <div className="tft-screen-shell">
                {isAttackMode && (
                  <div
                    className="tft-fake-statusbar"
                    style={{
                      width: displayW,
                      height: Math.round(20 * zoomScale),
                      fontSize: Math.max(8, Math.round(8.5 * zoomScale)),
                    }}
                  >
                    <span style={{ color: '#e60004', fontWeight: 700 }}>ATK</span>
                    <span>TP-Link_5G</span>
                    <span style={{ color: '#34d399' }}>94%</span>
                  </div>
                )}

                {canvasBlock}

                {isAttackMode && (
                  <div
                    className="tft-fake-dock"
                    style={{
                      width: displayW,
                      height: Math.round(55 * zoomScale),
                      fontSize: Math.max(8, Math.round(8.5 * zoomScale)),
                    }}
                  >
                    <div className="tft-fake-dock-btn">BACK</div>
                    <div className="tft-fake-dock-btn">UP</div>
                    <div className="tft-fake-dock-btn">DOWN</div>
                    <div className="tft-fake-dock-btn">STOP</div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="tft-screen-shell">{canvasBlock}</div>
          )}
        </div>
      </div>
    </div>
  );
};
