import {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import type {
  ScatterPlot,
  WhereCondition,
  Label,
  LabelIdentifier,
  GpuWhereCondition,
} from '@uoa-css-lab/duckscatter';
import {
  DEFAULT_POINT_COLOR,
  CLUSTER_COLOR_SQL,
  buildSingleColorSql,
  readClusterColors,
  replaceClusterColorTable,
  type ClusterColor,
  type PointColorMode,
} from '../utils/clusterColors';
import { PUBLISH_TIME_SQL, readDataSummary, readPointPage } from '../utils/pointQueries';
import type { DataSummary, PointListItem } from '../utils/pointQueries';

export const DEFAULT_LABEL_FONT_SIZE = 12;

interface ScatterPlotState {
  isInitialized: boolean;
  isLoading: boolean;
  error: string | null;
  pointCount: number | null;
  hasHeadlineText: boolean;
  hasClusterColors: boolean;
  colorMode: PointColorMode;
  pointColor: string;
  /** 画面内一致点がこの数以下なら点カードを表示する。0 で無効。 */
  pointCardLimit: number;
  /** 読み込み済みラベルの表示用スナップショット */
  labels: Label[];
  /** 公開日の範囲（UNIX 秒の min/max） */
  timeRange: { min: number; max: number } | null;
}

/** 未対応のデータでは単色に戻し、存在しないクラスタ列を SQL に含めない。 */
function getPointColorSettings(
  requestedMode: PointColorMode,
  pointColor: string,
  hasClusterId: boolean,
  colors: readonly ClusterColor[]
): { colorMode: PointColorMode; colorSql: string; hasClusterColors: boolean } {
  const hasClusterColors = hasClusterId && colors.length > 0;
  const colorMode = requestedMode === 'cluster' && hasClusterColors ? 'cluster' : 'single';
  const colorSql = colorMode === 'cluster' ? CLUSTER_COLOR_SQL : buildSingleColorSql(pointColor);
  return { colorMode, colorSql, hasClusterColors };
}

interface ScatterPlotContextValue {
  plot: ScatterPlot | null;
  state: ScatterPlotState;
  initializePlot: (canvas: HTMLCanvasElement, signal: AbortSignal) => Promise<void>;
  updateColorMode: (mode: PointColorMode) => Promise<void>;
  updatePointColor: (color: string) => Promise<void>;
  updateSearch: (searchText: string) => Promise<void>;
  updateLabelFilter: (searchText: string) => void;
  /** GPU側で時間範囲フィルターを適用 */
  updateTimeFilter: (min: number | null, max: number | null) => Promise<void>;
  /** グローバル透明度を設定 */
  updatePointAlpha: (alpha: number) => void;
  /** グローバルサイズスケールを設定 */
  updatePointSizeScale: (scale: number) => void;
  /** ラベルのフォントサイズをピクセル単位で設定 */
  updateLabelFontSize: (fontSize: number) => Promise<void>;
  /** HTML の点カードを表示する画面内一致点数の上限を設定する。 */
  updatePointCardLimit: (limit: number) => void;
  /** フィルター除外ポイントの表示モードを設定 */
  updateFilteredPointDisplayMode: (mode: 'hidden' | 'grayed') => void;
  // ホバーの操作
  setPointHover: (pointId: number) => Promise<boolean>;
  setLabelHover: (identifier: LabelIdentifier) => boolean;
  clearAllHover: () => void;
  // 一覧のデータ
  fetchPoints: (page: number, pageSize: number) => Promise<PointListItem[]>;
}

const ScatterPlotContext = createContext<ScatterPlotContextValue | null>(null);

interface ScatterPlotHover {
  hoveredPoint: Record<string, unknown> | null;
  hoveredLabel: Label | null;
}

const ScatterPlotHoverContext = createContext<ScatterPlotHover | null>(null);

export function ScatterPlotProvider({ children }: { children: ReactNode }) {
  const plotRef = useRef<ScatterPlot | null>(null);
  const [plot, setPlot] = useState<ScatterPlot | null>(null);
  const initializationRef = useRef<Promise<void>>(Promise.resolve());
  const dataSummaryRef = useRef<DataSummary | null>(null);
  const clusterColorsRef = useRef<ClusterColor[]>([]);
  const [state, setState] = useState<ScatterPlotState>({
    isInitialized: false,
    isLoading: false,
    error: null,
    pointCount: null,
    hasHeadlineText: false,
    hasClusterColors: false,
    colorMode: 'cluster',
    pointColor: DEFAULT_POINT_COLOR,
    pointCardLimit: 100,
    labels: [],
    timeRange: null,
  });

  const [hover, setHover] = useState<ScatterPlotHover>({
    hoveredPoint: null,
    hoveredLabel: null,
  });

  const filtersRef = useRef<{
    colorMode: PointColorMode;
    pointColor: string;
    labelFontSize: number;
  }>({
    colorMode: 'cluster',
    pointColor: DEFAULT_POINT_COLOR,
    labelFontSize: DEFAULT_LABEL_FONT_SIZE,
  });

  const initializePlot = useCallback((canvas: HTMLCanvasElement, signal: AbortSignal) => {
    const initialize = async () => {
      if (signal.aborted) return;
      setPlot(null);
      setHover({ hoveredPoint: null, hoveredLabel: null });
      setState((s) => ({
        ...s,
        isInitialized: false,
        isLoading: true,
        error: null,
        timeRange: null,
      }));
      let pendingPlot: ScatterPlot | undefined;
      try {
        const { ScatterPlot } = await import('@uoa-css-lab/duckscatter');
        if (signal.aborted) return;
        const plot = new ScatterPlot({
          canvas,
          dataUrl: `${import.meta.env.BASE_URL}abcnews-embeddinggemma2-umap.parquet`,
          data: {
            sizeSql: '5::FLOAT',
            // 色テーブルを作る前は、クラスタ色の SQL を参照できない。
            colorSql: buildSingleColorSql(filtersRef.current.pointColor),
          },
          gpu: {
            backgroundColor: { r: 0.85, g: 0.85, b: 0.85, a: 1.0 },
          },
          labels: {
            url: `${import.meta.env.BASE_URL}abcnews-clusters.geojson`,
            fontSize: filtersRef.current.labelFontSize,
            onClick: (label) => {
              console.log('Label clicked:', label);
            },
            hoverOutlineOptions: {
              enabled: true,
              color: '#ffffff',
              width: 2,
            },
          },
          interaction: {
            onPointHover: (data) => {
              if (signal.aborted) return;
              setHover((previous) => ({ ...previous, hoveredPoint: data }));
            },
            onLabelHover: (label) => {
              if (signal.aborted) return;
              setHover((previous) => ({ ...previous, hoveredLabel: label }));
            },
          },
        });

        pendingPlot = plot;
        let initializationError: string | undefined;
        plot.on('error', (error) => {
          if (signal.aborted) return;
          const message = `[${error.code}] ${error.message}`;
          // 初期化失敗後の後続エラーで、原因の詳しい診断を上書きしない。
          if (error.severity === 'fatal') initializationError ??= message;
          setState((s) => ({ ...s, error: initializationError ?? message }));
        });

        await plot.initialize();
        if (signal.aborted) return;
        if (initializationError) throw new Error(initializationError);
        const runQuery: ScatterPlot['runQuery'] = (sql) => plot.runQuery(sql);
        const summary = await readDataSummary(runQuery);
        if (signal.aborted) return;
        await plot.update({
          data: { gpuFilterColumns: summary.timeRange ? [PUBLISH_TIME_SQL] : [] },
        });
        if (signal.aborted) return;
        const colors = readClusterColors(plot.getLabels());
        await replaceClusterColorTable(runQuery, colors);
        if (signal.aborted) return;
        const colorSettings = getPointColorSettings(
          filtersRef.current.colorMode,
          filtersRef.current.pointColor,
          summary.hasClusterId,
          colors
        );
        // スキーマとラベルを確認してから、既存の色更新経路でクラスタ色を適用する。
        await plot.update({ data: { colorSql: colorSettings.colorSql } });
        if (signal.aborted) return;
        signal.addEventListener(
          'abort',
          () => {
            // 初期化済みのリソースはキャンバスを外す時点で破棄する。
            plotRef.current = null;
            initializationRef.current = plot
              .destroy()
              .catch((error: unknown) => console.error('Plot cleanup failed:', error));
          },
          { once: true }
        );
        pendingPlot = undefined;
        clusterColorsRef.current = colors;
        filtersRef.current.colorMode = colorSettings.colorMode;
        dataSummaryRef.current = summary;
        plotRef.current = plot;
        setPlot(plot);

        setState((s) => ({
          ...s,
          pointCount: summary.pointCount,
          timeRange: summary.timeRange,
          hasHeadlineText: summary.hasHeadlineText,
          colorMode: colorSettings.colorMode,
          hasClusterColors: colorSettings.hasClusterColors,
          labels: plot.getLabels(),
          isInitialized: true,
          isLoading: false,
        }));
      } catch (error) {
        if (!signal.aborted) {
          const message = error instanceof Error ? error.message : 'Failed to initialize';
          setState((s) => ({ ...s, isLoading: false, error: message }));
        }
      } finally {
        // 初期化中の取り外しでは、進行中の処理が戻ってから GPU と DuckDB を解放する。
        if (pendingPlot) {
          await pendingPlot.destroy().catch((error: unknown) => {
            console.error('Plot cleanup failed:', error);
          });
        }
      }
    };

    // 同じキャンバスへの再初期化は、前の処理と解放が終わってから始める。
    const pending = initializationRef.current.then(initialize);
    initializationRef.current = pending;
    return pending;
  }, []);

  const applyPointColor = useCallback(async (mode: PointColorMode, pointColor: string) => {
    const plot = plotRef.current;
    const summary = dataSummaryRef.current;
    if (!plot || !summary) return;
    if (mode === 'cluster' && (!summary.hasClusterId || clusterColorsRef.current.length === 0)) {
      throw new Error('Cluster coloring requires cluster IDs and RGB label colors.');
    }
    const settings = getPointColorSettings(
      mode,
      pointColor,
      summary.hasClusterId,
      clusterColorsRef.current
    );
    filtersRef.current.colorMode = settings.colorMode;
    filtersRef.current.pointColor = pointColor;
    await plot.update({ data: { colorSql: settings.colorSql } });
    if (plot !== plotRef.current) return;
    plot.clearPointHover();
    setState((s) => ({ ...s, colorMode: settings.colorMode, pointColor }));
  }, []);

  const updateColorMode = useCallback(
    (mode: PointColorMode) => applyPointColor(mode, filtersRef.current.pointColor),
    [applyPointColor]
  );

  const updatePointColor = useCallback(
    (color: string) => applyPointColor('single', color),
    [applyPointColor]
  );

  const updateSearch = useCallback(async (searchText: string) => {
    const plot = plotRef.current;
    if (!plot) return;
    if (searchText && !dataSummaryRef.current?.hasHeadlineText) {
      throw new Error('Headline search requires the headline_text column.');
    }
    const whereConditions: WhereCondition[] = searchText
      ? [{ type: 'string', column: 'headline_text', operator: 'contains', value: searchText }]
      : [];
    await plot.update({ data: { whereConditions } });
  }, []);

  // ホバーの操作
  const setPointHover = useCallback(async (pointId: number): Promise<boolean> => {
    if (!plotRef.current) return false;
    return await plotRef.current.setPointHover(pointId);
  }, []);

  const setLabelHover = useCallback((identifier: LabelIdentifier): boolean => {
    if (!plotRef.current) return false;
    return plotRef.current.setLabelHover(identifier);
  }, []);

  const clearAllHover = useCallback(() => {
    if (!plotRef.current) return;
    plotRef.current.clearAllHover();
  }, []);

  const updateLabelFilter = useCallback((searchText: string) => {
    const plot = plotRef.current;
    if (!plot) return;
    const lowerSearch = searchText.toLowerCase();
    void plot.update({
      labels: {
        filterLambda:
          searchText.trim() === ''
            ? null
            : (properties) =>
                // ラベル名と説明文を同じ検索対象にする。
                [
                  properties.cluster_label,
                  properties.cluster_label_50,
                  properties.title,
                  properties.cluster_description,
                  properties.summary,
                ].some(
                  (value) => typeof value === 'string' && value.toLowerCase().includes(lowerSearch)
                ),
      },
    });
  }, []);

  const updateTimeFilter = useCallback(async (min: number | null, max: number | null) => {
    const plot = plotRef.current;
    if (!plot) return;
    if ((min !== null || max !== null) && !dataSummaryRef.current?.timeRange) {
      throw new Error('Publish date filtering requires a valid publish_date column.');
    }

    // GPU 側のフィルター条件を構築する。
    const gpuConditions: GpuWhereCondition[] = [];
    if (min !== null || max !== null) {
      gpuConditions.push({
        column: PUBLISH_TIME_SQL,
        min: min ?? undefined,
        max: max ?? undefined,
      });
    }

    await plot.update({ data: { gpuWhereConditions: gpuConditions } });
  }, []);

  const updatePointAlpha = useCallback((alpha: number) => {
    if (!plotRef.current) return;
    plotRef.current.setPointAlpha(alpha);
  }, []);

  const updatePointSizeScale = useCallback((scale: number) => {
    if (!plotRef.current) return;
    plotRef.current.setPointSizeScale(scale);
  }, []);

  const updateLabelFontSize = useCallback(async (fontSize: number) => {
    // 表示の更新と再読み込み時の初期値を同じ設定に保つ。
    filtersRef.current.labelFontSize = fontSize;
    const plot = plotRef.current;
    if (!plot) return;
    await plot.update({ labels: { fontSize } });
  }, []);

  const updateFilteredPointDisplayMode = useCallback((mode: 'hidden' | 'grayed') => {
    if (!plotRef.current) return;
    plotRef.current.setFilteredPointDisplayMode(mode);
  }, []);

  const updatePointCardLimit = useCallback((limit: number) => {
    if (!Number.isSafeInteger(limit) || limit < 0) return;
    setState((previous) =>
      previous.pointCardLimit === limit ? previous : { ...previous, pointCardLimit: limit }
    );
  }, []);

  // 一覧のデータ取得
  const fetchPoints = useCallback(async (page: number, pageSize: number) => {
    const plot = plotRef.current;
    return plot ? readPointPage((sql) => plot.runQuery(sql), page, pageSize) : [];
  }, []);

  // ホバーの変更で、設定や性能表示に同じ値を再配信しない。
  const value = useMemo<ScatterPlotContextValue>(
    () => ({
      plot,
      state,
      initializePlot,
      updateColorMode,
      updatePointColor,
      updateSearch,
      updateLabelFilter,
      updateTimeFilter,
      updatePointAlpha,
      updatePointSizeScale,
      updateLabelFontSize,
      updatePointCardLimit,
      updateFilteredPointDisplayMode,
      setPointHover,
      setLabelHover,
      clearAllHover,
      fetchPoints,
    }),
    [
      plot,
      state,
      initializePlot,
      updateColorMode,
      updatePointColor,
      updateSearch,
      updateLabelFilter,
      updateTimeFilter,
      updatePointAlpha,
      updatePointSizeScale,
      updateLabelFontSize,
      updatePointCardLimit,
      updateFilteredPointDisplayMode,
      setPointHover,
      setLabelHover,
      clearAllHover,
      fetchPoints,
    ]
  );

  return (
    <ScatterPlotContext.Provider value={value}>
      <ScatterPlotHoverContext.Provider value={hover}>{children}</ScatterPlotHoverContext.Provider>
    </ScatterPlotContext.Provider>
  );
}

export function useScatterPlot() {
  const context = useContext(ScatterPlotContext);
  if (!context) {
    throw new Error('useScatterPlot must be used within ScatterPlotProvider');
  }
  return context;
}

export function useScatterPlotHover() {
  const hover = useContext(ScatterPlotHoverContext);
  if (!hover) {
    throw new Error('useScatterPlotHover must be used within ScatterPlotProvider');
  }
  return hover;
}
