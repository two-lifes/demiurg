import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Cpu,
  Pause,
  Play,
  Repeat,
  Shuffle,
} from 'lucide-react';
import { getTotalFrames, type FrameTelemetry, type StudioProject } from '../engine/types';

interface TransportDockProps {
  project: StudioProject;
  frameIdx: number;
  playing: boolean;
  telemetry: FrameTelemetry;
  onTogglePlay: () => void;
  onSeekFrame: (idx: number) => void;
  onStepFrame: (delta: number) => void;
  onUpdateTiming: (patch: Partial<StudioProject['timing']>) => void;
  onRerollSeed: () => void;
}

export const TransportDock: React.FC<TransportDockProps> = ({
  project,
  frameIdx,
  playing,
  telemetry,
  onTogglePlay,
  onSeekFrame,
  onStepFrame,
  onUpdateTiming,
  onRerollSeed,
}) => {
  const totalFrames = getTotalFrames(project.timing);
  const kb = (telemetry.estimatedFlashBytes / 1024).toFixed(1);
  const flashWarn = telemetry.estimatedFlashBytes > 280 * 1024;

  return (
    <div className="transport-wrap">
      <div className="transport-dock">
        <div className="timeline-row">
          <span className="frame-counter">
            {String(frameIdx + 1).padStart(2, '0')} / {String(totalFrames).padStart(2, '0')}
          </span>
          <input
            type="range"
            className="ag-slider"
            min={0}
            max={Math.max(0, totalFrames - 1)}
            value={frameIdx}
            onChange={(e) => onSeekFrame(Number(e.target.value))}
          />
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              color: 'var(--text-muted)',
              minWidth: 42,
              textAlign: 'right',
            }}
          >
            {project.timing.durationSec.toFixed(1)}s
          </span>
        </div>

        <div className="transport-controls-row">
          <div className="transport-left">
            <button
              type="button"
              className="play-btn"
              onClick={onTogglePlay}
              title={playing ? 'Пауза (Space)' : 'Воспроизвести (Space)'}
            >
              {playing ? <Pause size={14} fill="#fff" /> : <Play size={14} fill="#fff" style={{ marginLeft: 1 }} />}
            </button>

            <button
              type="button"
              className="btn-icon"
              onClick={() => onStepFrame(-1)}
              title="Предыдущий кадр"
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              className="btn-icon"
              onClick={() => onStepFrame(1)}
              title="Следующий кадр"
            >
              <ChevronRight size={15} />
            </button>

            <button
              type="button"
              className={`btn-pill ${project.timing.seamlessLoop ? 'active' : ''}`}
              style={{ height: 26, fontSize: 11 }}
              onClick={() => onUpdateTiming({ seamlessLoop: !project.timing.seamlessLoop })}
              title="Фиксировать целые периоды для бесшовного цикла"
            >
              <Repeat size={11.5} />
              <span>Loop Lock</span>
            </button>

            <button
              type="button"
              className="btn-pill"
              style={{ height: 26, fontSize: 11 }}
              onClick={onRerollSeed}
              title="Сгенерировать новый seed случайных эффектов"
            >
              <Shuffle size={11.5} />
              <span>Seed #{project.timing.seed}</span>
            </button>
          </div>

          <div className="transport-right">
            <span className="telemetry-pill" title="Сетка ASCII символов (столбцы × строки)">
              {telemetry.cols}×{telemetry.rows} grid
            </span>
            <span className="telemetry-pill" title="Активных символов / мерцающих теней">
              {telemetry.activeCells} ch · {telemetry.shimmerCells} sh
            </span>
            <span
              className={`telemetry-pill ${flashWarn ? 'warn' : 'ok'}`}
              title="Примерный размер PackBits-RLE RGB565 в Flash памяти ESP32-C5"
            >
              <Cpu size={11} />
              <span>~{kb} KB Flash</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
