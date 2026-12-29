import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';
import { useCallbackRef, useSetState } from '@mantine/hooks';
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
  type PointColorMode,
} from '../utils/clusterColors';
import { PUBLISH_TIME_SQL, readDataSummary, readPointPage } from '../utils/pointQueries';
import type { PointListItem } from '../utils/pointQueries';

export const DEFAULT_LABEL_FONT_SIZE = 12;

interface ScatterPlotState {
  /** 初期化が完了したプロットだけを、列情報やラベルと一緒に公開する。 */
  plot: ScatterPlot | null;
  isLoading: boolean;
  error: string | null;
  pointCount: number | null;
  hasHeadlineText: boolean;
  hasClusterColors: boolean;
  colorMode: PointColorMode;
  pointColor: string;
  /** 読み込み済みラベルの表示用スナップショット */
  labels: Label[];
  /** 公開日の範囲（UNIX 秒の min/max） */
  timeRange: { min: number; max: number } | null;
}

function pointColorSql(mode: PointColorMode, color: string): string {
  return mode === 'cluster' ? CLUSTER_COLOR_SQL : buildSingleColorSql(color);
}

interface ScatterPlotContextValue {
  state: ScatterPlotState;
  initializePlot: (canvas: HTMLCanvasElement, signal: AbortSignal) => Promise<void>;
  updatePointColor: (mode: PointColorMode, color: string) => Promise<void>;
  updateSearch: (searchText: string) => Promise<void>;
  updateLabelFilter: (searchText: string) => Promise<void>;
  /** GPU 側で時間範囲フィルターを適用 */
  updateTimeFilter: (min: number | null, max: number | null) => Promise<void>;
  /** グローバル透明度を設定 */
  updatePointAlpha: (alpha: number) => void;
  /** グローバルサイズスケールを設定 */
  updatePointSizeScale: (scale: number) => void;
  /** ラベルのフォントサイズをピクセル単位で設定 */
  updateLabelFontSize: (fontSize: number) => Promise<void>;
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
  // 破棄と再描画の間も、非同期処理が解放済みのプロットを使わないようにする。
  const plotRef = useRef<ScatterPlot | null>(null);
  const initializationRef = useRef<Promise<void>>(Promise.resolve());
  const labelFontSizeRef = useRef(DEFAULT_LABEL_FONT_SIZE);
  const [state, setState] = useSetState<ScatterPlotState>({
    plot: null,
    isLoading: false,
    error: null,
    pointCount: null,
    hasHeadlineText: false,
    hasClusterColors: false,
    colorMode: 'cluster',
    pointColor: DEFAULT_POINT_COLOR,
    labels: [],
    timeRange: null,
  });

  const [hover, setHover] = useSetState<ScatterPlotHover>({
    hoveredPoint: null,
    hoveredLabel: null,
  });

  // 設定が変わってもキャンバスを再初期化せず、次の取り付け時には最新の設定を読む。
  const initializePlot = useCallbackRef((canvas: HTMLCanvasElement, signal: AbortSignal) => {
    const initialize = async () => {
      if (signal.aborted) return;
      setHover({ hoveredPoint: null, hoveredLabel: null });
      setState({ plot: null, isLoading: true, error: null, timeRange: null });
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
            colorSql: buildSingleColorSql(state.pointColor),
          },
          gpu: {
            backgroundColor: { r: 0.85, g: 0.85, b: 0.85, a: 1.0 },
          },
          labels: {
            url: `${import.meta.env.BASE_URL}abcnews-clusters.geojson`,
            fontSize: labelFontSizeRef.current,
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
            wheelZoom: true,
            dragPan: true,
            onPointHover: (data) => {
              if (signal.aborted) return;
              setHover({ hoveredPoint: data });
            },
            onLabelHover: (label) => {
              if (signal.aborted) return;
              setHover({ hoveredLabel: label });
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
          setState({ error: initializationError ?? message });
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
        // 未対応のデータでは単色に戻し、存在しないクラスタ列を SQL に含めない。
        const hasClusterColors = summary.hasClusterId && colors.length > 0;
        const colorMode = hasClusterColors ? state.colorMode : 'single';
        await plot.update({ data: { colorSql: pointColorSql(colorMode, state.pointColor) } });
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
        plotRef.current = plot;
        setState({
          plot,
          pointCount: summary.pointCount,
          timeRange: summary.timeRange,
          hasHeadlineText: summary.hasHeadlineText,
          colorMode,
          hasClusterColors,
          labels: plot.getLabels(),
          isLoading: false,
        });
      } catch (error) {
        if (!signal.aborted) {
          const message = error instanceof Error ? error.message : 'Failed to initialize';
          setState({ isLoading: false, error: message });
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
  });

  const updatePointColor = useCallbackRef(async (colorMode: PointColorMode, pointColor: string) => {
    const plot = plotRef.current;
    if (!plot) return;
    if (colorMode === 'cluster' && !state.hasClusterColors) {
      throw new Error('Cluster coloring requires cluster IDs and RGB label colors.');
    }
    await plot.update({ data: { colorSql: pointColorSql(colorMode, pointColor) } });
    if (plot !== plotRef.current) return;
    plot.clearPointHover();
    setState({ colorMode, pointColor });
  });

  const updateSearch = useCallbackRef(async (searchText: string) => {
    const plot = plotRef.current;
    if (!plot) return;
    if (searchText && !state.hasHeadlineText) {
      throw new Error('Headline search requires the headline_text column.');
    }
    const whereConditions: WhereCondition[] = searchText
      ? [{ type: 'string', column: 'headline_text', operator: 'contains', value: searchText }]
      : [];
    await plot.update({ data: { whereConditions } });
  });

  const updateLabelFilter = useCallbackRef(async (searchText: string) => {
    const plot = plotRef.current;
    if (!plot) return;
    const lowerSearch = searchText.toLowerCase();
    await plot.update({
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
  });

  const updateTimeFilter = useCallbackRef(async (min: number | null, max: number | null) => {
    const plot = plotRef.current;
    if (!plot) return;
    if ((min !== null || max !== null) && !state.timeRange) {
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
  });

  // 色の変更だけで表示中のページを再取得しないよう、問い合わせの参照を保つ。
  const fetchPoints = useCallbackRef(async (page: number, pageSize: number) => {
    const plot = plotRef.current;
    return plot ? readPointPage((sql) => plot.runQuery(sql), page, pageSize) : [];
  });

  // ホバーの変更で、設定や性能表示に同じ値を再配信しない。
  const value = useMemo<ScatterPlotContextValue>(
    () => ({
      state,
      initializePlot,
      updatePointColor,
      updateSearch,
      updateLabelFilter,
      updateTimeFilter,
      updatePointAlpha: (alpha) => plotRef.current?.setPointAlpha(alpha),
      updatePointSizeScale: (scale) => plotRef.current?.setPointSizeScale(scale),
      updateLabelFontSize: async (fontSize) => {
        labelFontSizeRef.current = fontSize;
        await plotRef.current?.update({ labels: { fontSize } });
      },
      updateFilteredPointDisplayMode: (mode) => plotRef.current?.setFilteredPointDisplayMode(mode),
      setPointHover: async (id) => plotRef.current?.setPointHover(id) ?? false,
      setLabelHover: (identifier) => plotRef.current?.setLabelHover(identifier) ?? false,
      clearAllHover: () => plotRef.current?.clearAllHover(),
      fetchPoints,
    }),
    [
      state,
      initializePlot,
      updatePointColor,
      updateSearch,
      updateLabelFilter,
      updateTimeFilter,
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
