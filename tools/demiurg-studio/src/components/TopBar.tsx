import React from 'react';
import {
  Download,
  PanelLeft,
  Redo2,
  RotateCcw,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { CANVAS_PRESETS, type CanvasPresetId, type StudioProject } from '../engine/types';

interface TopBarProps {
  project: StudioProject;
  sidebarOpen: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onToggleSidebar: () => void;
  onRename: (name: string) => void;
  onSelectCanvasPreset: (preset: CanvasPresetId) => void;
  onUndo: () => void;
  onRedo: () => void;
  onReset: () => void;
  onJumpExport: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  project,
  sidebarOpen,
  canUndo,
  canRedo,
  onToggleSidebar,
  onRename,
  onSelectCanvasPreset,
  onUndo,
  onRedo,
  onReset,
  onJumpExport,
}) => {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className={`btn-icon ${sidebarOpen ? 'active' : ''}`}
          onClick={onToggleSidebar}
          title="Показать / скрыть левую панель"
        >
          <PanelLeft size={15} strokeWidth={1.7} />
        </button>

        <div className="brand-mark">
          <div className="brand-glyph">
            <Sparkles size={13} strokeWidth={1.9} />
          </div>
          <span>Demiurg</span>
        </div>

        <span className="breadcrumb-sep">/</span>
        <span style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>ASCII Studio</span>
        <span className="breadcrumb-sep">/</span>

        <input
          type="text"
          className="project-title-input"
          value={project.name}
          onChange={(e) => onRename(e.target.value)}
          aria-label="Название анимации"
        />
      </div>

      <div className="topbar-center">
        {(Object.keys(CANVAS_PRESETS) as Array<Exclude<CanvasPresetId, 'custom'>>).map((key) => {
          const item = CANVAS_PRESETS[key];
          const active = project.canvas.preset === key;
          return (
            <button
              key={key}
              type="button"
              className={`btn-pill ${active ? 'active' : ''}`}
              onClick={() => onSelectCanvasPreset(key)}
              title={item.description}
            >
              <span>{key === 'demiurg_attack' ? 'Attack' : key === 'demiurg_full' ? 'Full TFT' : 'Compact'}</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, opacity: 0.72 }}>
                {item.badge}
              </span>
            </button>
          );
        })}
      </div>

      <div className="topbar-right">
        <button
          type="button"
          className="btn-icon"
          disabled={!canUndo}
          onClick={onUndo}
          title="Отменить (Ctrl+Z)"
        >
          <Undo2 size={14} strokeWidth={1.7} />
        </button>
        <button
          type="button"
          className="btn-icon"
          disabled={!canRedo}
          onClick={onRedo}
          title="Повторить (Ctrl+Y)"
        >
          <Redo2 size={14} strokeWidth={1.7} />
        </button>
        <button
          type="button"
          className="btn-icon"
          onClick={onReset}
          title="Сбросить настройки"
        >
          <RotateCcw size={14} strokeWidth={1.7} />
        </button>

        <button type="button" className="btn-primary" onClick={onJumpExport}>
          <Download size={13.5} strokeWidth={2} />
          <span>Export</span>
          <span className="kbd-hint">Ctrl+E</span>
        </button>
      </div>
    </header>
  );
};
