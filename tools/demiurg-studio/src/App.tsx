import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createDemoSkullMedia, loadMediaFile } from './engine/mediaLoader';
import { createDefaultProject, HORSE_TEMPLATE, type StudioPreset } from './engine/presets';
import { editTemplate, HORSE_FLASH_BYTES, loadHorseMedia } from './engine/horseTemplate';
import {
  analyzeGrid,
  computeTelemetry,
  usesUnmodifiedPixels,
  sampleSourceToCanvas,
} from './engine/asciiEngine';
import {
  CANVAS_PRESETS,
  getTotalFrames,
  sanitizeAnimationId,
  type CanvasPresetId,
  type SourceMedia,
  type StudioProject,
} from './engine/types';
import { downloadBlob } from './engine/rvganimExporter';
import { TopBar } from './components/TopBar';
import { LeftSidebar } from './components/LeftSidebar';
import { PreviewStage } from './components/PreviewStage';
import { TransportDock } from './components/TransportDock';
import { InspectorPanel, type InspectorTabId } from './components/InspectorPanel';

const MAX_HISTORY = 60;

export const App: React.FC = () => {
  const [userMedia, setUserMedia] = useState<SourceMedia>(() => createDemoSkullMedia(240, 240));
  const [project, setProject] = useState<StudioProject>(() =>
    new URLSearchParams(window.location.search).get('template') === 'horse_attack'
      ? HORSE_TEMPLATE
      : createDefaultProject()
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(
    project.template ? null : 'skull_shadow_shimmer'
  );
  const media = useMemo(
    () => project.template ? loadHorseMedia(project.template.mode) : userMedia,
    [project.template, userMedia]
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>('animate');
  const [playing, setPlaying] = useState<boolean>(true);
  const [frameIdx, setFrameIdx] = useState<number>(0);

  const historyRef = useRef<StudioProject[]>([]);
  const redoRef = useRef<StudioProject[]>([]);
  const [, bumpHistoryTick] = useState(0);

  const updateProject = useCallback((updater: (prev: StudioProject) => StudioProject) => {
    setProject((prev) => {
      const next = updater(prev);
      if (next === prev) return prev;
      historyRef.current = [...historyRef.current.slice(-(MAX_HISTORY - 1)), prev];
      redoRef.current = [];
      bumpHistoryTick((t) => t + 1);
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    const stack = historyRef.current;
    if (!stack.length) return;
    const prev = stack[stack.length - 1];
    historyRef.current = stack.slice(0, -1);
    setProject((cur) => {
      redoRef.current = [...redoRef.current, cur];
      return prev;
    });
    bumpHistoryTick((t) => t + 1);
  }, []);

  const handleRedo = useCallback(() => {
    const stack = redoRef.current;
    if (!stack.length) return;
    const next = stack[stack.length - 1];
    redoRef.current = stack.slice(0, -1);
    setProject((cur) => {
      historyRef.current = [...historyRef.current, cur];
      return next;
    });
    bumpHistoryTick((t) => t + 1);
  }, []);

  // Playback timer synced to project FPS
  const totalFrames = getTotalFrames(project.timing);
  useEffect(() => {
    setFrameIdx((idx) => (idx >= totalFrames ? 0 : idx));
  }, [totalFrames]);

  useEffect(() => {
    if (!playing) return;
    const intervalMs = Math.max(16, Math.round(1000 / Math.max(1, project.timing.fps)));
    const timer = window.setInterval(() => {
      setFrameIdx((idx) => (idx + 1) % totalFrames);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, project.timing.fps, totalFrames]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (!inInput) {
          e.preventDefault();
          handleUndo();
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        if (!inInput) {
          e.preventDefault();
          handleRedo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setInspectorTab('export');
      } else if (e.code === 'Space' && !inInput) {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  // Compute live grid telemetry from frame 0
  const telemetry = useMemo(() => {
    const rgba = sampleSourceToCanvas(media.frames[0], project);
    const grid = analyzeGrid(rgba, project);
    const stats = computeTelemetry(grid, project, media.frames.length);
    if (project.template?.mode === 'original' && stats.totalFrames === media.frames.length &&
        usesUnmodifiedPixels(media, project)) {
      stats.estimatedFlashBytes = HORSE_FLASH_BYTES;
    }
    return stats;
  }, [media, project]);

  const handleLoadMedia = async (file: File) => {
    try {
      const loaded = await loadMediaFile(file);
      setUserMedia(loaded);
      setFrameIdx(0);
      const cleanBase = file.name.replace(/\.[^.]+$/, '');
      updateProject((prev) => ({
        ...prev,
        template: undefined,
        name: cleanBase.slice(0, 40) || prev.name,
        animationId: sanitizeAnimationId(cleanBase),
        spatial: { ...prev.spatial, offsetX: 0, offsetY: 0, zoom: 1.0 },
      }));
    } catch (err) {
      window.alert(`Не удалось загрузить файл: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleApplyPreset = (preset: StudioPreset) => {
    setActivePresetId(preset.id);
    updateProject((prev) => preset.apply(editTemplate(prev)));
  };

  const openProject = (next: StudioProject) => {
    setActivePresetId(null);
    setFrameIdx(0);
    updateProject(() => next);
  };

  const handleSelectCanvasPreset = (preset: CanvasPresetId) => {
    if (preset === 'custom') return;
    const cfg = CANVAS_PRESETS[preset];
    updateProject((prev) => ({
      ...prev,
      canvas: { preset, width: cfg.width, height: cfg.height },
    }));
  };

  const handleSaveProjectJson = () => {
    const base = sanitizeAnimationId(project.animationId || project.name);
    downloadBlob(
      new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }),
      `${base}.dproj.json`
    );
  };

  const handleLoadProjectJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as StudioProject;
      const template = parsed?.template;
      const supportedSource = !template ||
        (template.id === 'horse_attack' && ['original', 'ascii'].includes(template.mode));
      if (parsed?.version === 2 && parsed.ascii && parsed.shimmer && parsed.swap && supportedSource) {
        openProject(parsed);
      } else {
        window.alert('Неподдерживаемый формат файла проекта (.dproj.json)');
      }
    } catch (err) {
      window.alert(`Ошибка чтения проекта: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="studio-shell">
      <TopBar
        project={project}
        sidebarOpen={sidebarOpen}
        canUndo={historyRef.current.length > 0}
        canRedo={redoRef.current.length > 0}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onRename={(name) =>
          updateProject((prev) => ({
            ...prev,
            name,
            animationId: sanitizeAnimationId(name),
          }))
        }
        onSelectCanvasPreset={handleSelectCanvasPreset}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onReset={() => {
          setActivePresetId('skull_shadow_shimmer');
          updateProject(() => createDefaultProject());
        }}
        onJumpExport={() => setInspectorTab('export')}
      />

      <div className={`workbench ${sidebarOpen ? '' : 'sidebar-collapsed'}`}>
        <LeftSidebar
          media={media}
          activePresetId={activePresetId}
          onLoadMediaFile={handleLoadMedia}
          onUseDemoSkull={() => {
            setUserMedia(createDemoSkullMedia(240, 240));
            if (project.template) openProject(createDefaultProject());
            setFrameIdx(0);
          }}
          onOpenHorse={() => openProject(HORSE_TEMPLATE)}
          horseActive={!!project.template}
          onApplyPreset={handleApplyPreset}
          onSaveProjectJson={handleSaveProjectJson}
          onLoadProjectJson={handleLoadProjectJson}
        />

        <main style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <PreviewStage
              media={media}
              project={project}
              frameIdx={frameIdx}
              onPanOffset={(offsetX, offsetY) =>
                setProject((prev) => ({
                  ...prev,
                  spatial: { ...prev.spatial, offsetX, offsetY },
                }))
              }
              onDropFile={handleLoadMedia}
            />
          </div>

          <TransportDock
            project={project}
            frameIdx={frameIdx}
            playing={playing}
            telemetry={telemetry}
            onTogglePlay={() => setPlaying((p) => !p)}
            onSeekFrame={(idx) => {
              setPlaying(false);
              setFrameIdx(idx);
            }}
            onStepFrame={(delta) => {
              setPlaying(false);
              setFrameIdx((idx) => (idx + delta + totalFrames) % totalFrames);
            }}
            onUpdateTiming={(patch) =>
              updateProject((prev) => ({ ...prev, timing: { ...prev.timing, ...patch } }))
            }
            onRerollSeed={() =>
              updateProject((prev) => ({
                ...editTemplate(prev),
                timing: { ...prev.timing, seed: Math.floor(Math.random() * 9999) + 1 },
              }))
            }
          />
        </main>

        <InspectorPanel
          activeTab={inspectorTab}
          onChangeTab={setInspectorTab}
          project={project}
          media={media}
          telemetry={telemetry}
          onUpdateProject={(updater) => {
            setActivePresetId(null);
            updateProject((prev) => {
              const next = updater(prev);
              const changedStyle = next.ascii !== prev.ascii || next.colorFx !== prev.colorFx ||
                next.shimmer !== prev.shimmer || next.swap !== prev.swap;
              return changedStyle ? editTemplate(next) : next;
            });
          }}
        />
      </div>
    </div>
  );
};

export default App;
