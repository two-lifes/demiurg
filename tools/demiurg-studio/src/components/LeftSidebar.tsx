import React, { useRef } from 'react';
import { FolderOpen, ImagePlus, Save, Skull } from 'lucide-react';
import { STUDIO_PRESETS, type StudioPreset } from '../engine/presets';
import { horseGif } from '../engine/horseTemplate';
import type { SourceMedia } from '../engine/types';

interface LeftSidebarProps {
  media: SourceMedia;
  activePresetId: string | null;
  onLoadMediaFile: (file: File) => void;
  onUseDemoSkull: () => void;
  onOpenHorse: () => void;
  horseActive: boolean;
  onApplyPreset: (preset: StudioPreset) => void;
  onSaveProjectJson: () => void;
  onLoadProjectJson: (file: File) => void;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  media,
  activePresetId,
  onLoadMediaFile,
  onUseDemoSkull,
  onOpenHorse,
  horseActive,
  onApplyPreset,
  onSaveProjectJson,
  onLoadProjectJson,
}) => {
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const projInputRef = useRef<HTMLInputElement>(null);

  return (
    <aside className="left-rail">
      <input
        ref={mediaInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp,image/gif,video/mp4,video/webm,video/quicktime"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onLoadMediaFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={projInputRef}
        type="file"
        accept=".json,.dproj.json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onLoadProjectJson(f);
          e.target.value = '';
        }}
      />

      <div className="rail-top">
        <button
          type="button"
          className="load-media-btn"
          onClick={() => mediaInputRef.current?.click()}
        >
          <ImagePlus size={15} strokeWidth={1.7} style={{ color: 'var(--accent)' }} />
          <span>Загрузить PNG / GIF / MP4</span>
        </button>

        <div className="rail-action-row">
          <button type="button" className="rail-mini-btn" onClick={onSaveProjectJson}>
            <Save size={13} strokeWidth={1.7} />
            <span>Сохранить</span>
          </button>
          <button
            type="button"
            className="rail-mini-btn"
            onClick={() => projInputRef.current?.click()}
          >
            <FolderOpen size={13} strokeWidth={1.7} />
            <span>Открыть</span>
          </button>
        </div>
      </div>

      <div className="rail-scroll">
        <div>
          <div className="rail-section-title">
            <span>Исходник</span>
            {media.kind !== 'builtin_demo' && (
              <button
                type="button"
                className="rail-mini-btn"
                style={{ height: 20, padding: '0 6px', fontSize: 10.5 }}
                onClick={onUseDemoSkull}
                title="Вернуть демо-череп с альфа-тенями"
              >
                <Skull size={11} />
                <span>Демо</span>
              </button>
            )}
          </div>
          <div className="source-chip">
            <span className="source-chip-name" title={media.name}>
              {media.name}
            </span>
            <span className="source-chip-meta">
              {media.width}×{media.height} ·{' '}
              {media.frames.length > 1 ? `${media.frames.length} кадров` : 'статика (alpha)'}
            </span>
          </div>
        </div>

        <div>
          <div className="rail-section-title">Шаблоны</div>
          <button
            type="button"
            className={`preset-item horse-template ${horseActive ? 'active' : ''}`}
            onClick={onOpenHorse}
            title="Открыть исходные кадры Horse Attack из DemiurgAttackAnim.h"
          >
            <img src={horseGif} alt="" />
            <span>
              <span className="preset-item-name">Horse Attack</span>
              <span className="preset-item-sub">15 кадров · 8 FPS</span>
            </span>
          </button>
        </div>

        <div>
          <div className="rail-section-title">
            <span>Пресеты живого ASCII</span>
          </div>
          <div className="preset-list">
            {STUDIO_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`preset-item ${activePresetId === preset.id ? 'active' : ''}`}
                onClick={() => onApplyPreset(preset)}
              >
                <div className="preset-item-head">
                  <span className="preset-item-name">{preset.name}</span>
                  <span className="preset-badge">{preset.badge}</span>
                </div>
                <span className="preset-item-sub">{preset.subtitle}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rail-footer">
        <span>Demiurg ESP32-C5</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>v2.0</span>
      </div>
    </aside>
  );
};
