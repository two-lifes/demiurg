import React, { useState } from 'react';
import { CheckCircle2, Cpu, Download, FileCode2, Film, Package } from 'lucide-react';
import {
  CHARSET_PRESETS,
  getTotalFrames,
  parseCustomPool,
  sanitizeAnimationId,
  type AsciiFontId,
  type CharsetPresetId,
  type ColorMode,
  type CustomPoolOrder,
  type FrameTelemetry,
  type GenerationMode,
  type ShimmerPhase,
  type ShimmerTarget,
  type ShimmerWave,
  type SourceMedia,
  type StudioProject,
  type SwapAlphabetMode,
  type SwapPattern,
  type SwapTarget,
  type SweepDirection,
} from '../engine/types';
import { FONT_STACKS } from '../engine/glyphMetrics';
import {
  downloadBlob,
  encodeGifBytes,
  exportDemiurgHeaderFromFrames,
  exportRvganimPackage,
  renderAllFrames,
} from '../engine/rvganimExporter';
import { ColorField, SegmentedControl, SliderField, ToggleRow } from './Controls';

export type InspectorTabId = 'ascii' | 'animate' | 'color' | 'export';

interface InspectorPanelProps {
  activeTab: InspectorTabId;
  onChangeTab: (tab: InspectorTabId) => void;
  project: StudioProject;
  media: SourceMedia;
  telemetry: FrameTelemetry;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  activeTab,
  onChangeTab,
  project,
  media,
  telemetry,
  onUpdateProject,
}) => {
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [busyPct, setBusyPct] = useState<number>(0);
  const [lastExportReport, setLastExportReport] = useState<string | null>(null);

  const patchAscii = (p: Partial<StudioProject['ascii']>) =>
    onUpdateProject((prev) => ({ ...prev, ascii: { ...prev.ascii, ...p } }));

  const patchSpatial = (p: Partial<StudioProject['spatial']>) =>
    onUpdateProject((prev) => ({ ...prev, spatial: { ...prev.spatial, ...p } }));

  const patchShimmer = (p: Partial<StudioProject['shimmer']>) =>
    onUpdateProject((prev) => ({ ...prev, shimmer: { ...prev.shimmer, ...p } }));

  const patchSwap = (p: Partial<StudioProject['swap']>) =>
    onUpdateProject((prev) => ({ ...prev, swap: { ...prev.swap, ...p } }));

  const patchColorFx = (p: Partial<StudioProject['colorFx']>) =>
    onUpdateProject((prev) => ({ ...prev, colorFx: { ...prev.colorFx, ...p } }));

  const patchTiming = (p: Partial<StudioProject['timing']>) =>
    onUpdateProject((prev) => ({ ...prev, timing: { ...prev.timing, ...p } }));

  const runExport = async (kind: 'header' | 'rvganim' | 'gif') => {
    try {
      setLastExportReport(null);
      setBusyLabel('Рендер кадров...');
      setBusyPct(5);
      // Let UI paint progress state
      await new Promise((r) => setTimeout(r, 20));

      const frames = renderAllFrames(media, project, (cur, tot) => {
        setBusyLabel(`Рендер кадров (${cur}/${tot})...`);
        setBusyPct(Math.round((cur / tot) * 50));
      });

      const baseName = sanitizeAnimationId(project.animationId || project.name);

      if (kind === 'header') {
        setBusyLabel('Упаковка PackBits-RLE RGB565...');
        setBusyPct(75);
        await new Promise((r) => setTimeout(r, 15));
        const res = exportDemiurgHeaderFromFrames(frames, project);
        downloadBlob(new Blob([res.code], { type: 'text/plain;charset=utf-8' }), `${baseName}.h`);
        setLastExportReport(
          `Готово: ${baseName}.h · ${(res.stats.totalFlashBytes / 1024).toFixed(1)} KB Flash · ` +
            `${res.stats.uniqueFrames} уник. кадров · бокс ${res.stats.boxW}×${res.stats.boxH} · палитра ${res.stats.paletteCount}`
        );
      } else if (kind === 'rvganim') {
        const res = await exportRvganimPackage(frames, project, (lbl, pct) => {
          setBusyLabel(lbl);
          setBusyPct(50 + Math.round(pct * 0.5));
        });
        downloadBlob(res.blob, `${baseName}.rvganim`);
        setLastExportReport(
          `Готово: ${baseName}.rvganim · ${(res.bytes.length / 1024).toFixed(1)} KB ZIP · ` +
            `atlas.zlib ${(res.atlasZlibBytes / 1024).toFixed(1)} KB · ${res.paletteCount} цветов`
        );
      } else {
        setBusyLabel('Кодирование GIF...');
        setBusyPct(80);
        await new Promise((r) => setTimeout(r, 15));
        const gifBytes = encodeGifBytes(frames, project.timing.fps);
        const gifCopy = new Uint8Array(gifBytes.byteLength);
        gifCopy.set(gifBytes);
        downloadBlob(new Blob([gifCopy], { type: 'image/gif' }), `${baseName}.gif`);
        setLastExportReport(`Готово: ${baseName}.gif · ${(gifBytes.length / 1024).toFixed(1)} KB`);
      }
    } catch (err) {
      setLastExportReport(`Ошибка экспорта: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyLabel(null);
      setBusyPct(0);
    }
  };

  const parsedMainPool = parseCustomPool(project.ascii.customPool);
  const parsedSwapPool = parseCustomPool(
    project.ascii.generationMode === 'custom_pool'
      ? project.ascii.customPool
      : project.swap.strictPool || project.ascii.customPool
  );

  const periodMs = Math.round((project.swap.periodFrames / Math.max(1, project.timing.fps)) * 1000);
  const periodHz = (project.timing.fps / Math.max(1, project.swap.periodFrames)).toFixed(1);

  return (
    <aside className="inspector-pane">
      <div className="inspector-tabs">
        {(
          [
            ['ascii', 'ASCII'],
            ['animate', 'Оживление'],
            ['color', 'Цвет & FX'],
            ['export', 'Экспорт'],
          ] as [InspectorTabId, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`inspector-tab ${activeTab === id ? 'active' : ''}`}
            onClick={() => onChangeTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="inspector-scroll">
        {project.template && (
          <div className="section-card">
            <SegmentedControl<'original' | 'ascii'>
              label="Horse Attack"
              value={project.template.mode}
              options={[
                { value: 'original', label: 'Кадры из .h' },
                { value: 'ascii', label: 'Живой ASCII' },
              ]}
              onChange={(mode) => onUpdateProject((prev) =>
                prev.template && prev.template.mode !== mode
                  ? { ...prev, template: { ...prev.template, mode } }
                  : prev
              )}
            />
            <span className="section-card-hint">
              {project.template.mode === 'original'
                ? 'Символы уже отрисованы. Изменение стиля включит «Живой ASCII».'
                : 'Стиль подобран по изображению. Чтобы вернуть исходные пиксели, выберите «Кадры из .h».'}
            </span>
          </div>
        )}
        {activeTab === 'ascii' && (
          <>
            <div className="section-card">
              <div className="section-card-header">
                <span className="section-card-title">Генерация ASCII</span>
                <span className="field-value">
                  {telemetry.cols}×{telemetry.rows}
                </span>
              </div>

              <SegmentedControl<GenerationMode>
                label="Режим подбора символов"
                value={project.ascii.generationMode}
                columns={2}
                options={[
                  { value: 'shape_fitted', label: 'По форме (/ \\ | -)' },
                  { value: 'luminance', label: 'По яркости' },
                  { value: 'custom_pool', label: 'Только набор (A,B,C)' },
                  { value: 'random', label: 'Рандомные' },
                ]}
                onChange={(generationMode) => patchAscii({ generationMode })}
              />

              {project.ascii.generationMode === 'shape_fitted' && (
                <>
                  <SliderField
                    label="Чувствительность краёв (Sobel)"
                    value={project.ascii.edgeThreshold}
                    min={0.08}
                    max={0.55}
                    step={0.01}
                    displayValue={`${Math.round((1 - project.ascii.edgeThreshold) * 100)}%`}
                    onChange={(edgeThreshold) => patchAscii({ edgeThreshold })}
                  />
                  <ToggleRow
                    label="Диагонали / и \ по углам 45°"
                    hint="Автоподбор / \ | - _ вдоль контуров фигуры"
                    checked={project.ascii.useDirectionalSlashes}
                    onChange={(useDirectionalSlashes) => patchAscii({ useDirectionalSlashes })}
                  />
                </>
              )}

              {project.ascii.generationMode === 'custom_pool' ? (
                <>
                  <div className="field-block">
                    <span className="field-label">Только эти символы (через запятую или слитно)</span>
                    <input
                      type="text"
                      className="ag-input mono"
                      value={project.ascii.customPool}
                      placeholder="A, B, C"
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          ascii: { ...prev.ascii, customPool: e.target.value },
                          swap: { ...prev.swap, strictPool: e.target.value },
                        }))
                      }
                    />
                    <div className="pool-chips">
                      {parsedMainPool.map((ch, idx) => (
                        <span key={`${ch}-${idx}`} className="pool-chip">
                          {ch === ' ' ? '␣' : ch}
                        </span>
                      ))}
                    </div>
                  </div>
                  <SegmentedControl<CustomPoolOrder>
                    label="Начальное распределение"
                    value={project.ascii.customPoolOrder}
                    options={[
                      { value: 'tone_mapped', label: 'По тону' },
                      { value: 'uniform_cycle', label: 'Единый' },
                      { value: 'random_start', label: 'Рандом' },
                    ]}
                    onChange={(customPoolOrder) => patchAscii({ customPoolOrder })}
                  />
                </>
              ) : (
                <>
                  <div className="field-block">
                    <span className="field-label">Палитра символов</span>
                    <select
                      className="ag-select"
                      value={project.ascii.charsetPreset}
                      onChange={(e) =>
                        patchAscii({ charsetPreset: e.target.value as CharsetPresetId })
                      }
                    >
                      {(Object.keys(CHARSET_PRESETS) as CharsetPresetId[]).map((k) => (
                        <option key={k} value={k}>
                          {CHARSET_PRESETS[k].label} ({CHARSET_PRESETS[k].chars.slice(0, 12)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-block">
                    <span className="field-label">Свой набор (перекрывает пресет)</span>
                    <input
                      type="text"
                      className="ag-input mono"
                      value={project.ascii.customRamp}
                      placeholder="пусто = пресет выше"
                      onChange={(e) => patchAscii({ customRamp: e.target.value })}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="section-card">
              <span className="section-card-title">Сетка и шрифт</span>
              <div className="field-block">
                <span className="field-label">Шрифт рендера</span>
                <select
                  className="ag-select"
                  value={project.ascii.font}
                  onChange={(e) => patchAscii({ font: e.target.value as AsciiFontId })}
                >
                  {(Object.keys(FONT_STACKS) as AsciiFontId[]).map((k) => (
                    <option key={k} value={k}>
                      {FONT_STACKS[k].label}
                    </option>
                  ))}
                </select>
              </div>
              <SliderField
                label="Размер символа (высота)"
                value={project.ascii.cellHeight}
                min={6}
                max={20}
                step={1}
                displayValue={`${project.ascii.cellHeight} px`}
                onChange={(cellHeight) => patchAscii({ cellHeight })}
              />
              <SliderField
                label="Плотность глифов"
                value={project.ascii.densityBias}
                min={0.5}
                max={1.8}
                step={0.05}
                displayValue={`${project.ascii.densityBias.toFixed(2)}×`}
                onChange={(densityBias) => patchAscii({ densityBias })}
              />
              <SliderField
                label="Межсимвольный интервал"
                value={project.ascii.letterSpacing}
                min={0}
                max={3}
                step={1}
                displayValue={`${project.ascii.letterSpacing} px`}
                onChange={(letterSpacing) => patchAscii({ letterSpacing })}
              />
              <ToggleRow
                label="Инвертировать яркость"
                checked={project.ascii.invertLuma}
                onChange={(invertLuma) => patchAscii({ invertLuma })}
              />
            </div>

            <div className="section-card">
              <span className="section-card-title">Кадрирование и Альфа-маска</span>
              <SegmentedControl<'contain' | 'cover'>
                value={project.spatial.fit}
                options={[
                  { value: 'contain', label: 'Вписать (Contain)' },
                  { value: 'cover', label: 'Заполнить (Cover)' },
                ]}
                onChange={(fit) => patchSpatial({ fit })}
              />
              <ToggleRow
                label="Автообрезка прозрачных полей PNG"
                checked={project.spatial.autoCropAlpha}
                onChange={(autoCropAlpha) => patchSpatial({ autoCropAlpha })}
              />
              <SliderField
                label="Масштаб"
                value={project.spatial.zoom}
                min={0.4}
                max={2.6}
                step={0.05}
                displayValue={`${Math.round(project.spatial.zoom * 100)}%`}
                onChange={(zoom) => patchSpatial({ zoom })}
              />
              <div className="grid-2">
                <SliderField
                  label="Порог альфы"
                  value={project.spatial.alphaThreshold}
                  min={1}
                  max={220}
                  step={1}
                  onChange={(alphaThreshold) => patchSpatial({ alphaThreshold })}
                />
                <SliderField
                  label="Отсечка чёрного"
                  value={project.spatial.lumaCutoff}
                  min={0}
                  max={100}
                  step={1}
                  onChange={(lumaCutoff) => patchSpatial({ lumaCutoff })}
                />
              </div>
              <div className="grid-2">
                <SliderField
                  label="Яркость"
                  value={project.spatial.brightness}
                  min={0.4}
                  max={1.8}
                  step={0.05}
                  displayValue={project.spatial.brightness.toFixed(2)}
                  onChange={(brightness) => patchSpatial({ brightness })}
                />
                <SliderField
                  label="Контраст"
                  value={project.spatial.contrast}
                  min={0.5}
                  max={2.2}
                  step={0.05}
                  displayValue={project.spatial.contrast.toFixed(2)}
                  onChange={(contrast) => patchSpatial({ contrast })}
                />
              </div>
            </div>
          </>
        )}

        {activeTab === 'animate' && (
          <>
            <div className="section-card">
              <div className="section-card-header">
                <span className="section-card-title">1. Мерцание теней (Shimmer)</span>
                <span className="field-value" style={{ color: 'var(--accent)' }}>
                  {telemetry.shimmerCells} яч.
                </span>
              </div>
              <ToggleRow
                label="Включить плавное мерцание"
                hint="Оживляет серые / небелые символы в тенях, не трогая яркий белый"
                checked={project.shimmer.enabled}
                onChange={(enabled) => patchShimmer({ enabled })}
              />

              {project.shimmer.enabled && (
                <>
                  <SegmentedControl<ShimmerTarget>
                    label="Какие символы мерцают"
                    value={project.shimmer.target}
                    columns={2}
                    options={[
                      { value: 'non_white', label: 'Небелые тени' },
                      { value: 'edge_penumbra', label: 'Края / полутень' },
                      { value: 'highlights', label: 'Только блики' },
                      { value: 'all', label: 'Вся фигура' },
                    ]}
                    onChange={(target) => patchShimmer({ target })}
                  />

                  {project.shimmer.target === 'non_white' && (
                    <div className="grid-2">
                      <SliderField
                        label="От яркости"
                        value={project.shimmer.minLuma}
                        min={0.01}
                        max={0.6}
                        step={0.01}
                        displayValue={`${Math.round(project.shimmer.minLuma * 100)}%`}
                        onChange={(minLuma) =>
                          patchShimmer({ minLuma: Math.min(minLuma, project.shimmer.maxLuma - 0.05) })
                        }
                      />
                      <SliderField
                        label="Порог белого"
                        value={project.shimmer.maxLuma}
                        min={0.2}
                        max={0.98}
                        step={0.01}
                        displayValue={`${Math.round(project.shimmer.maxLuma * 100)}%`}
                        onChange={(maxLuma) =>
                          patchShimmer({ maxLuma: Math.max(maxLuma, project.shimmer.minLuma + 0.05) })
                        }
                      />
                    </div>
                  )}

                  <SegmentedControl<ShimmerWave>
                    label="Характер волны"
                    value={project.shimmer.wave}
                    options={[
                      { value: 'sine', label: 'Синус' },
                      { value: 'pulse', label: 'Пульс' },
                      { value: 'organic', label: 'Органика' },
                    ]}
                    onChange={(wave) => patchShimmer({ wave })}
                  />

                  <SegmentedControl<ShimmerPhase>
                    label="Фаза по фигуре"
                    value={project.shimmer.phaseMode}
                    columns={2}
                    options={[
                      { value: 'per_cell', label: 'По ячейкам' },
                      { value: 'coherent', label: 'Синхронно' },
                      { value: 'vertical_wave', label: 'Волна ↓' },
                      { value: 'radial', label: 'От центра' },
                    ]}
                    onChange={(phaseMode) => patchShimmer({ phaseMode })}
                  />

                  <SliderField
                    label="Глубина мерцания"
                    value={project.shimmer.strength}
                    min={0.08}
                    max={1.0}
                    step={0.02}
                    displayValue={`${Math.round(project.shimmer.strength * 100)}%`}
                    onChange={(strength) => patchShimmer({ strength })}
                  />

                  <SliderField
                    label="Циклов за петлю (бесшовно)"
                    value={project.shimmer.cyclesPerLoop}
                    min={1}
                    max={8}
                    step={1}
                    displayValue={`${project.shimmer.cyclesPerLoop}×`}
                    onChange={(cyclesPerLoop) => patchShimmer({ cyclesPerLoop })}
                  />
                </>
              )}
            </div>

            <div className="section-card">
              <div className="section-card-header">
                <span className="section-card-title">2. Живая смена символов</span>
                <span className="field-value">{periodHz} Hz</span>
              </div>

              <ToggleRow
                label="Включить смену символов"
                hint="Символы динамически меняются по заданному правилу"
                checked={project.swap.enabled}
                onChange={(enabled) => patchSwap({ enabled })}
              />

              {project.swap.enabled && (
                <>
                  <SegmentedControl<SwapPattern>
                    label="Порядок смены символов"
                    value={project.swap.pattern}
                    columns={2}
                    options={[
                      { value: 'simultaneous', label: 'Все одновременно' },
                      { value: 'random', label: 'На рандом' },
                      { value: 'row_by_row', label: 'Построчно' },
                      { value: 'col_by_col', label: 'Постолбцово' },
                    ]}
                    onChange={(pattern) => patchSwap({ pattern })}
                  />

                  {(project.swap.pattern === 'row_by_row' || project.swap.pattern === 'col_by_col') && (
                    <>
                      <SegmentedControl<SweepDirection>
                        label="Направление прохода"
                        value={project.swap.direction}
                        options={[
                          { value: 'forward', label: project.swap.pattern === 'row_by_row' ? 'Сверху ↓' : 'Слева →' },
                          { value: 'reverse', label: project.swap.pattern === 'row_by_row' ? 'Снизу ↑' : 'Справа ←' },
                          { value: 'ping_pong', label: 'Туда-обратно' },
                        ]}
                        onChange={(direction) => patchSwap({ direction })}
                      />
                      <SliderField
                        label="Ширина активной волны"
                        value={project.swap.bandWidth}
                        min={1}
                        max={10}
                        step={1}
                        displayValue={`${project.swap.bandWidth} ${project.swap.pattern === 'row_by_row' ? 'стр.' : 'стлб.'}`}
                        onChange={(bandWidth) => patchSwap({ bandWidth })}
                      />
                    </>
                  )}

                  <SegmentedControl<SwapAlphabetMode>
                    label="Какими символами менять"
                    value={
                      project.ascii.generationMode === 'custom_pool'
                        ? 'custom_pool'
                        : project.swap.alphabetMode
                    }
                    options={[
                      { value: 'custom_pool', label: 'Свой пул' },
                      { value: 'shape_neighbors', label: 'По форме' },
                      { value: 'active_charset', label: 'Весь набор' },
                    ]}
                    onChange={(alphabetMode) => patchSwap({ alphabetMode })}
                  />

                  {(project.swap.alphabetMode === 'custom_pool' ||
                    project.ascii.generationMode === 'custom_pool') && (
                    <div className="field-block">
                      <span className="field-label">Разрешённые символы анимации (напр. A, B, C)</span>
                      <input
                        type="text"
                        className="ag-input mono"
                        value={
                          project.ascii.generationMode === 'custom_pool'
                            ? project.ascii.customPool
                            : project.swap.strictPool
                        }
                        placeholder="A, B, C"
                        onChange={(e) => {
                          const v = e.target.value;
                          onUpdateProject((prev) => ({
                            ...prev,
                            swap: { ...prev.swap, strictPool: v },
                            ascii:
                              prev.ascii.generationMode === 'custom_pool'
                                ? { ...prev.ascii, customPool: v }
                                : prev.ascii,
                          }));
                        }}
                      />
                      <div className="pool-chips">
                        {parsedSwapPool.map((ch, idx) => (
                          <span key={`${ch}-${idx}`} className="pool-chip">
                            {ch === ' ' ? '␣' : ch}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <SliderField
                    label="Периодичность смены"
                    value={project.swap.periodFrames}
                    min={1}
                    max={24}
                    step={1}
                    displayValue={`каждые ${project.swap.periodFrames} к. (${periodMs} мс)`}
                    onChange={(periodFrames) => patchSwap({ periodFrames })}
                  />

                  <SliderField
                    label="Доля участвующих ячеек"
                    value={project.swap.coverage}
                    min={0.1}
                    max={1.0}
                    step={0.05}
                    displayValue={`${Math.round(project.swap.coverage * 100)}%`}
                    onChange={(coverage) => patchSwap({ coverage })}
                  />

                  <SegmentedControl<SwapTarget>
                    label="Область смены"
                    value={project.swap.target}
                    columns={2}
                    options={[
                      { value: 'all', label: 'Вся фигура' },
                      { value: 'non_white', label: 'Только тени' },
                      { value: 'edges', label: 'Только контур' },
                      { value: 'interior', label: 'Только внутри' },
                    ]}
                    onChange={(target) => patchSwap({ target })}
                  />
                </>
              )}
            </div>

            <div className="section-card">
              <span className="section-card-title">3. Длительность и FPS</span>
              <SliderField
                label="Частота кадров (FPS)"
                value={project.timing.fps}
                min={8}
                max={30}
                step={1}
                displayValue={`${project.timing.fps} FPS`}
                onChange={(fps) => patchTiming({ fps })}
              />
              <SliderField
                label="Длительность цикла"
                value={project.timing.durationSec}
                min={0.5}
                max={4.0}
                step={project.template ? 0.025 : 0.1}
                displayValue={`${project.timing.durationSec} с (${getTotalFrames(project.timing)} к.)`}
                onChange={(durationSec) => patchTiming({ durationSec })}
              />
            </div>
          </>
        )}

        {activeTab === 'color' && (
          <>
            <div className="section-card">
              <span className="section-card-title">Цветовая схема</span>
              <SegmentedControl<ColorMode>
                value={project.colorFx.colorMode}
                columns={2}
                options={[
                  { value: 'grayscale', label: 'Оттенки серого' },
                  { value: 'single_tint', label: 'Один цвет' },
                  { value: 'duotone', label: 'Дуотон (тень→свет)' },
                  { value: 'source', label: 'Цвет исходника' },
                ]}
                onChange={(colorMode) => patchColorFx({ colorMode })}
              />

              {project.colorFx.colorMode === 'single_tint' && (
                <ColorField
                  label="Основной цвет символов"
                  value={project.colorFx.tintColor}
                  onChange={(tintColor) => patchColorFx({ tintColor })}
                />
              )}

              {project.colorFx.colorMode === 'duotone' && (
                <div className="grid-2">
                  <ColorField
                    label="Цвет теней"
                    value={project.colorFx.shadowColor}
                    onChange={(shadowColor) => patchColorFx({ shadowColor })}
                  />
                  <ColorField
                    label="Цвет света"
                    value={project.colorFx.highlightColor}
                    onChange={(highlightColor) => patchColorFx({ highlightColor })}
                  />
                </div>
              )}

              <ColorField
                label="Цвет фона"
                value={project.colorFx.backgroundColor}
                onChange={(backgroundColor) => patchColorFx({ backgroundColor })}
              />

              <SliderField
                label="Лимит палитры (TFT / RLE сжатие)"
                value={project.colorFx.paletteLimit}
                min={4}
                max={128}
                step={4}
                displayValue={`${project.colorFx.paletteLimit} цв.`}
                onChange={(paletteLimit) => patchColorFx({ paletteLimit })}
              />
            </div>

            <div className="section-card">
              <span className="section-card-title">Микро-эффекты</span>

              <ToggleRow
                label="CRT Scanlines"
                hint="Лёгкое чересстрочное затемнение"
                checked={project.colorFx.scanlines}
                onChange={(scanlines) => patchColorFx({ scanlines })}
              />
              {project.colorFx.scanlines && (
                <SliderField
                  label="Сила scanlines"
                  value={project.colorFx.scanlineStrength}
                  min={0.05}
                  max={0.5}
                  step={0.02}
                  displayValue={`${Math.round(project.colorFx.scanlineStrength * 100)}%`}
                  onChange={(scanlineStrength) => patchColorFx({ scanlineStrength })}
                />
              )}

              <ToggleRow
                label="Микродрожь (≤ 1 px)"
                hint="Тонкий живой джиттер отдельных символов"
                checked={project.colorFx.microJitter}
                onChange={(microJitter) => patchColorFx({ microJitter })}
              />
              {project.colorFx.microJitter && (
                <SliderField
                  label="Вероятность джиттера"
                  value={project.colorFx.microJitterChance}
                  min={0.02}
                  max={0.3}
                  step={0.02}
                  displayValue={`${Math.round(project.colorFx.microJitterChance * 100)}%`}
                  onChange={(microJitterChance) => patchColorFx({ microJitterChance })}
                />
              )}

              <ToggleRow
                label="RGB Glitch сдвиг"
                hint="Хроматическое смещение на отдельных строках"
                checked={project.colorFx.glitch}
                onChange={(glitch) => patchColorFx({ glitch })}
              />
              {project.colorFx.glitch && (
                <div className="grid-2">
                  <SliderField
                    label="Частота"
                    value={project.colorFx.glitchStrength}
                    min={0.02}
                    max={0.35}
                    step={0.01}
                    displayValue={`${Math.round(project.colorFx.glitchStrength * 100)}%`}
                    onChange={(glitchStrength) => patchColorFx({ glitchStrength })}
                  />
                  <SliderField
                    label="Сдвиг px"
                    value={project.colorFx.rgbShift}
                    min={1}
                    max={3}
                    step={1}
                    displayValue={`${project.colorFx.rgbShift} px`}
                    onChange={(rgbShift) => patchColorFx({ rgbShift })}
                  />
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'export' && (
          <>
            <div className="section-card">
              <span className="section-card-title">Параметры экспорта</span>
              <div className="field-block">
                <span className="field-label">Animation ID (.rvganim)</span>
                <input
                  type="text"
                  className="ag-input mono"
                  value={project.animationId}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({ ...prev, animationId: e.target.value }))
                  }
                />
              </div>
              <div className="field-block">
                <span className="field-label">C++ Namespace (Demiurg .h)</span>
                <input
                  type="text"
                  className="ag-input mono"
                  value={project.cppNamespace}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({ ...prev, cppNamespace: e.target.value }))
                  }
                />
              </div>

              <div className="stat-grid">
                <div className="stat-box">
                  <span className="stat-box-label">Холст</span>
                  <span className="stat-box-val">
                    {project.canvas.width}×{project.canvas.height}
                  </span>
                </div>
                <div className="stat-box">
                  <span className="stat-box-label">Кадры / FPS</span>
                  <span className="stat-box-val">
                    {telemetry.totalFrames} @ {project.timing.fps}
                  </span>
                </div>
                <div className="stat-box">
                  <span className="stat-box-label">Сетка ASCII</span>
                  <span className="stat-box-val">
                    {telemetry.cols}×{telemetry.rows}
                  </span>
                </div>
                <div className="stat-box">
                  <span className="stat-box-label">Оценка Flash</span>
                  <span className="stat-box-val" style={{ color: 'var(--emerald)' }}>
                    ~{(telemetry.estimatedFlashBytes / 1024).toFixed(1)} KB
                  </span>
                </div>
              </div>
            </div>

            <div className="section-card">
              <span className="section-card-title">Экспортировать результат</span>

              {busyLabel && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="field-label-row">
                    <span className="field-label">{busyLabel}</span>
                    <span className="field-value">{busyPct}%</span>
                  </div>
                  <div className="export-progress-bar">
                    <div className="export-progress-fill" style={{ width: `${busyPct}%` }} />
                  </div>
                </div>
              )}

              <button
                type="button"
                className="export-action-card featured"
                disabled={Boolean(busyLabel)}
                onClick={() => runExport('header')}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <FileCode2 size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>Demiurg C++ Header (.h)</span>
                    <span className="section-card-hint">
                      PackBits-RLE RGB565 PROGMEM для ESP32-C5
                    </span>
                  </div>
                </div>
                <Cpu size={14} style={{ color: 'var(--accent)' }} />
              </button>

              <button
                type="button"
                className="export-action-card"
                disabled={Boolean(busyLabel)}
                onClick={() => runExport('rvganim')}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Package size={18} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>Revenge Package (.rvganim)</span>
                    <span className="section-card-hint">
                      Schema 1 ZIP · PNG + YXT atlas.zlib + palette.rgb
                    </span>
                  </div>
                </div>
                <Download size={14} style={{ color: 'var(--text-muted)' }} />
              </button>

              <button
                type="button"
                className="export-action-card"
                disabled={Boolean(busyLabel)}
                onClick={() => runExport('gif')}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Film size={18} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>Animated Preview (.gif)</span>
                    <span className="section-card-hint">
                      Чёткий пиксельный GIF без сглаживания
                    </span>
                  </div>
                </div>
                <Download size={14} style={{ color: 'var(--text-muted)' }} />
              </button>

              {lastExportReport && (
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: lastExportReport.startsWith('Ошибка')
                      ? 'var(--crimson-soft)'
                      : 'var(--emerald-soft)',
                    border: `1px solid ${
                      lastExportReport.startsWith('Ошибка')
                        ? 'rgba(248,113,113,0.3)'
                        : 'rgba(52,211,153,0.3)'
                    }`,
                    fontSize: 11.5,
                    color: lastExportReport.startsWith('Ошибка')
                      ? 'var(--crimson)'
                      : 'var(--emerald)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 6,
                    lineHeight: 1.4,
                  }}
                >
                  <CheckCircle2 size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{lastExportReport}</span>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
