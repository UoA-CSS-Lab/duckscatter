import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type {
  Label,
  ScatterPlotOptions,
  ScatterPlotEventMap,
  ScatterPlotError,
  LabelIdentifier,
  GpuWhereCondition,
  FilteredPointDisplayMode,
  SelectionStyle,
  BrushBounds,
  ScreenBrushRect,
  BrushOptions,
  ScatterPlotUpdatePath,
  ScatterPlotUpdatePlan,
  FrameStats,
  ScatterPlotView,
  FlyToOptions,
  ScatterPlotScale,
  ViewportPointQueryResult,
  PointAttributes,
} from './types.js';
import { DataLayer, type ParquetData } from './data/index.js';
import { GpuLayer } from './renderer/index.js';
import { LabelLayer } from './ui/index.js';
import { EventEmitter } from './event-emitter.js';
import { createError } from './errors.js';
import { WebGPUInitializationError } from './renderer/gpu-errors.js';
import {
  clampZoom,
  isValidView,
  projectPoint,
  scatterScale,
  unprojectPoint,
  wheelZoom,
  worldBounds,
} from './util/view-transform.js';

type ScatterPlotUpdateOptions = Partial<Omit<ScatterPlotOptions, 'enableWebGPU'>>;

/**
 * WebGPUを使用して散布図を描画するメインクラス
 *
 * このクラスは3つの異なるレイヤーのファサード/コーディネーターとして機能する:
 * - DataLayer: データ取得とクエリ管理を担当
 * - GpuLayer: WebGPUレンダリングと変換を管理（LODと境界計算もGPU側で実行）
 * - LabelLayer: ラベル用の2Dキャンバスオーバーレイを担当
 */
export class ScatterPlot extends EventEmitter<ScatterPlotEventMap> {
  private readonly dataLayer: DataLayer;
  private gpuLayer: GpuLayer;
  private labelLayer: LabelLayer;
  private readonly canvas: HTMLCanvasElement;
  private readonly webGPUEnabled: boolean;
  /** 初期化と更新の途中に、古いフィルターで候補を公開しないための状態。 */
  private pointDataReady = false;
  private pointDataPending = 0;
  private destroyed = false;
  private lastView: ScatterPlotView | null = null;
  private flight: { frame: number; resolve: (arrived: boolean) => void } | null = null;

  private readonly dataSource: string | File | ArrayBuffer;
  private readonly labelSource?: string | File | ArrayBuffer;
  private readonly onDatabaseReady?: (conn: AsyncDuckDBConnection) => Promise<void>;
  /** 直近に指定された gpuWhereConditions（gpuFilterColumns 変更時に新 mapping で再解決するため保持） */
  private currentGpuWhereConditions: GpuWhereCondition[] = [];
  /** 直近に CONFIG_WARNING を出した「未登録 column 集合」のキー（hot path での重複 emit 抑制） */
  private lastIgnoredGpuWhereColumnsKey = '';
  /** 直近の update() が通った更新経路（getLastUpdatePlan 用） */
  private lastUpdatePlan: ScatterPlotUpdatePlan | null = null;
  private readonly initialFilteredPointDisplayMode?: FilteredPointDisplayMode;

  /** GPUフィルターカラム名→インデックスのマッピング */
  private gpuFilterColumnMapping: Map<string, number> = new Map();

  /**
   * ScatterPlotインスタンスを作成する
   * @param options 散布図の設定オプション
   */
  constructor(options: ScatterPlotOptions) {
    super();
    this.canvas = options.canvas;
    this.webGPUEnabled = options.enableWebGPU !== false;

    this.dataLayer = new DataLayer({
      sizeSql: options.data.sizeSql,
      colorSql: options.data.colorSql,
      whereConditions: options.data.whereConditions,
      gpuFilterColumns: options.data.gpuFilterColumns,
      onError: (error) => this.emitError(error),
      onDataChanged: () => this.handleDataChanged(),
      onVisibilityChanged: () => this.handleVisibilityChanged(),
    });

    this.gpuLayer = new GpuLayer({
      canvas: options.canvas,
      backgroundColor: options.gpu?.backgroundColor,
      grayedPointColor: options.gpu?.grayedPointColor,
      lodEnabled: options.gpu?.lodEnabled,
      targetRenderTimeMs: options.gpu?.targetRenderTimeMs,
      pointAlpha: options.gpu?.pointAlpha,
      pointSizeScale: options.gpu?.pointSizeScale,
      selectionStyle: options.gpu?.selection,
      recededClamp: options.gpu?.recededClamp,
      onError: (error) => this.emitError(error),
    });

    this.labelLayer = new LabelLayer({
      canvas: options.canvas,
      labelFontSize: options.labels?.fontSize,
      filterLambda: options.labels?.filterLambda,
      unmatchedLabelOpacity: options.labels?.unmatchedLabelOpacity,
      maxRenderedLabels: options.labels?.maxRendered,
      onLabelClick: options.labels?.onClick,
      pickPoint: (x, y) => this.pickPoint(x, y),
      onPointClick: (pointId, event) => this.emit('pointclick', { pointId, event }),
      onPan: (dx, dy, start) => {
        if (start) {
          this.cancelFlyTo();
          this.emit('interactionstart', { type: 'dragPan', event: start });
        }
        if (!this.destroyed) this.pan(dx, dy);
      },
      onPointHover: options.interaction?.onPointHover,
      onLabelHover: options.interaction?.onLabelHover,
      hoverOutlineOptions: options.labels?.hoverOutlineOptions,
      pointSizeScale: this.gpuLayer.getPointSizeScale(),
      mutedLambda: options.labels?.mutedLambda,
      mutedLabelColor: options.labels?.mutedLabelColor,
      mutedLabelOpacity: options.labels?.mutedLabelOpacity,
      mutedLabelStyle: options.labels?.mutedLabelStyle,
      dataLayer: this.dataLayer,
    });

    const dataSource = options.dataFile ?? options.dataUrl;
    if (!dataSource) {
      throw new Error('Either dataUrl or dataFile must be provided.');
    }
    this.dataSource = dataSource;
    this.labelSource = options.labels?.file ?? options.labels?.url;
    this.onDatabaseReady = options.onDatabaseReady;
    this.currentGpuWhereConditions = options.data.gpuWhereConditions ?? [];
    this.initialFilteredPointDisplayMode = options.data.filteredPointDisplayMode;
    if (options.interaction?.wheelZoom) this.setWheelZoom(true);
    if (options.interaction?.dragPan) this.labelLayer.gesture.setDragPan(true);
  }

  /**
   * 点データを読み込み、WebGPU が有効なら描画リソースも作成する。
   */
  async initialize(): Promise<void> {
    try {
      const allPointsData = await this.dataLayer.initialize(this.dataSource, this.onDatabaseReady);
      // WebGPU なしでも同じ DuckDB のクエリを検証できるよう、データ準備は省かない。
      if (this.webGPUEnabled) await this.gpuLayer.initialize(allPointsData);

      const gpuFilterData = await this.dataLayer.loadGpuFilterColumns();
      if (gpuFilterData) {
        this.gpuLayer.uploadFilterColumns(gpuFilterData.data);
        this.gpuFilterColumnMapping = gpuFilterData.columnMapping;
      }

      if (this.currentGpuWhereConditions.length > 0) {
        const conditions = this.convertGpuWhereConditions(this.currentGpuWhereConditions);
        this.gpuLayer.setGpuFilterConditions(conditions);
        this.dataLayer.setGpuFilterRanges(conditions);
      }

      if (this.initialFilteredPointDisplayMode !== undefined) {
        this.gpuLayer.setFilteredPointDisplayMode(this.initialFilteredPointDisplayMode);
      }

      // 初期WHERE条件がある場合はビットフラグを設定
      const visibilityData = await this.dataLayer.loadVisibilityFlags();
      if (visibilityData) {
        const hasWhereConditions = visibilityData.flags.some((word) => word !== 0xffffffff);
        if (hasWhereConditions) {
          this.gpuLayer.uploadVisibilityFlags(visibilityData.flags, true);
        }
      }
      this.pointDataReady = !this.destroyed;
      this.emit('pointdatachange', { pending: false, attributesChanged: true });
    } catch (e) {
      const error = this.categorizeInitError(e);
      this.emitError(error);
      return;
    }

    if (this.labelSource) {
      await this.loadLabelSource(this.labelSource);
    }
  }

  /**
   * データ変更時のハンドラ（sizeSql, colorSql変更時）
   */
  private async handleDataChanged(): Promise<void> {
    try {
      const allPointsData = await this.dataLayer.loadAllPoints();
      this.gpuLayer.uploadAllPoints(allPointsData);
      // WHERE条件があればビットフラグを再設定、なければクリア
      const visibilityData = await this.dataLayer.loadVisibilityFlags();
      if (visibilityData) {
        const hasWhereConditions = visibilityData.flags.some((word) => word !== 0xffffffff);
        if (hasWhereConditions) {
          this.gpuLayer.uploadVisibilityFlags(visibilityData.flags, true);
        } else {
          this.gpuLayer.clearVisibilityFlags();
        }
      } else {
        this.gpuLayer.clearVisibilityFlags();
      }
      this.render();
    } catch (e) {
      this.emitError(
        createError('QUERY_FAILED', 'Failed to reload data after options change', {
          cause: e instanceof Error ? e : undefined,
        })
      );
    }
  }

  /**
   * WHERE条件変更時のハンドラ（ビジビリティフラグのみ更新）
   */
  private async handleVisibilityChanged(): Promise<void> {
    try {
      const visibilityData = await this.dataLayer.loadVisibilityFlags();
      if (visibilityData) {
        this.gpuLayer.uploadVisibilityFlags(visibilityData.flags, true);
      } else {
        this.gpuLayer.clearVisibilityFlags();
      }
      this.render();
    } catch (e) {
      this.emitError(
        createError('QUERY_FAILED', 'Failed to update visibility flags', {
          cause: e instanceof Error ? e : undefined,
        })
      );
    }
  }

  /**
   * ラベルデータをURL、File、またはArrayBufferから読み込む
   * @param source ラベルデータのソース
   */
  private async loadLabelSource(source: string | File | ArrayBuffer): Promise<void> {
    if (typeof source === 'string') {
      await this.loadLabelsFromUrl(source);
    } else {
      await this.loadLabelsFromBuffer(source);
    }
  }

  /**
   * File/ArrayBufferからラベルデータを読み込む
   * @param source GeoJSONファイルのバイナリデータ
   */
  private async loadLabelsFromBuffer(source: File | ArrayBuffer): Promise<void> {
    try {
      const buffer = source instanceof File ? await source.arrayBuffer() : source;
      const text = new TextDecoder().decode(buffer);
      const labelData = JSON.parse(text);
      this.loadLabels(labelData);
      await this.dataLayer.loadLabelData(labelData);
    } catch (e) {
      this.emitError(
        createError('LABEL_FETCH_FAILED', 'Failed to parse label file', {
          cause: e instanceof Error ? e : undefined,
        })
      );
    }
  }

  /**
   * URLからラベルデータを読み込み、エラーハンドリングを行う
   * @param url ラベルデータのURL
   */
  private async loadLabelsFromUrl(url: string): Promise<void> {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        this.emitError(
          createError(
            'LABEL_FETCH_FAILED',
            `Failed to fetch labels: ${response.status} ${response.statusText}`,
            {
              context: { url, status: response.status },
            }
          )
        );
        return;
      }
      const labelData = await response.json();
      this.loadLabels(labelData);
      await this.dataLayer.loadLabelData(labelData);
    } catch (e) {
      this.emitError(
        createError('LABEL_FETCH_FAILED', 'Network error while fetching labels', {
          cause: e instanceof Error ? e : undefined,
          context: { url },
        })
      );
    }
  }

  /**
   * 初期化エラーをScatterPlotError型に分類する
   * @param e 発生した例外
   * @returns 分類されたScatterPlotErrorオブジェクト
   */
  private categorizeInitError(e: unknown): ScatterPlotError {
    // シェーダーや pipeline の診断を、WebGPU 非対応という一般エラーへ置き換えない。
    if (e instanceof WebGPUInitializationError) return e.diagnostic;
    const message = e instanceof Error ? e.message : String(e);
    const cause = e instanceof Error ? e : undefined;

    if (message.includes('WebGPU is not supported')) {
      return createError('WEBGPU_NOT_SUPPORTED', message, { cause });
    }
    if (message.includes('GPU adapter') || message.includes('Failed to get GPU adapter')) {
      return createError('GPU_ADAPTER_NOT_AVAILABLE', message, { cause });
    }
    if (message.includes('GPU device') || message.includes('Failed to get GPU device')) {
      return createError('GPU_DEVICE_FAILED', message, { cause });
    }
    if (message.includes('WebGPU context') || message.includes('Failed to get WebGPU context')) {
      return createError('WEBGPU_CONTEXT_FAILED', message, { cause });
    }
    if (message.includes('Database not initialized') || message.includes('not initialized')) {
      return createError('DATA_LAYER_NOT_INITIALIZED', message, { cause });
    }
    if (message.includes('Parquet') || message.includes('parquet') || message.includes('load')) {
      return createError('PARQUET_LOAD_FAILED', message, { cause });
    }

    return createError('WEBGPU_NOT_SUPPORTED', message, { cause });
  }

  /**
   * エラーイベントを発行する。リスナーが登録されていない場合はconsole.warnに出力する
   * @param error 発行するエラーオブジェクト
   */
  private emitError(error: ScatterPlotError): void {
    const hasListeners = this.emit('error', error);
    if (!hasListeners) {
      // eslint-disable-next-line no-console
      console.warn('[duckscatter]', `${error.code}: ${error.message}`);
    }
  }

  /**
   * 通常点は WebGPU、選択点とラベルは前面の Canvas 2D で描画する。
   */
  render(): void {
    if (this.webGPUEnabled) this.gpuLayer.render();
    const mask = this.gpuLayer.getSelectionMask();
    if (mask && !(mask instanceof Promise)) {
      const { style, pointAlpha, pointSizeScale } = this.gpuLayer.getPickState();
      const grayedPointColor = this.gpuLayer.getGrayedPointColor();
      this.labelLayer.render({ mask, style, pointAlpha, pointSizeScale, grayedPointColor });
    } else {
      this.labelLayer.render(null);
    }
    const view = this.getViewState();
    const previous = this.lastView;
    if (
      !previous ||
      view.width !== previous.width ||
      view.height !== previous.height ||
      view.zoom !== previous.zoom ||
      view.panX !== previous.panX ||
      view.panY !== previous.panY
    ) {
      this.lastView = { ...view };
      this.emit('viewchange', view);
    }
  }

  /**
   * GeoJSONデータからラベルを読み込む
   * @param geojsonData ラベルポイントを含むGeoJSON FeatureCollection
   */
  loadLabels(geojsonData: any): void {
    this.labelLayer.loadLabels(geojsonData);
    this.render();
  }

  /**
   * プロットデータを更新して再レンダリングする
   * @param options 更新する設定オプション
   */
  async update(options: ScatterPlotUpdateOptions): Promise<void> {
    const data = options.data;
    const affectsPoints =
      data !== undefined &&
      (data.sizeSql !== undefined ||
        data.colorSql !== undefined ||
        data.reloadPoints === true ||
        data.whereConditions !== undefined ||
        data.gpuFilterColumns !== undefined ||
        data.gpuWhereConditions !== undefined);
    const attributesChanged =
      data?.sizeSql !== undefined || data?.colorSql !== undefined || data?.reloadPoints === true;
    if (affectsPoints) {
      this.pointDataPending++;
      this.emit('pointdatachange', { pending: true, attributesChanged });
    }
    try {
      await this.applyUpdate(options);
    } finally {
      if (affectsPoints) {
        this.pointDataPending--;
        this.emit('pointdatachange', {
          pending: this.pointDataPending > 0,
          attributesChanged,
        });
      }
    }
  }

  /** 更新開始から完了までを通知したうえで、既存の各レイヤー更新を実行する。 */
  private async applyUpdate(options: ScatterPlotUpdateOptions): Promise<void> {
    const updatePaths = new Set<ScatterPlotUpdatePath>();
    if (options.data !== undefined) {
      const gpuWhereConditionsChanged = options.data.gpuWhereConditions !== undefined;
      if (gpuWhereConditionsChanged) {
        this.currentGpuWhereConditions = options.data.gpuWhereConditions ?? [];
      }

      const result = await this.dataLayer.updateOptions({
        sizeSql: options.data.sizeSql,
        colorSql: options.data.colorSql,
        reloadPoints: options.data.reloadPoints,
        whereConditions: options.data.whereConditions,
        gpuFilterColumns: options.data.gpuFilterColumns,
      });

      if (result.allPointsChanged) {
        updatePaths.add('duckdb-all-points');
        updatePaths.add('duckdb-visibility-flags');
      } else if (result.visibilityChanged) {
        updatePaths.add('duckdb-visibility-flags');
      }

      if (result.gpuFilterColumnsChanged) {
        // 列をすべて解除する場合は DuckDB へ問い合わせない。
        if (options.data.gpuFilterColumns?.length) updatePaths.add('duckdb-filter-columns');
        const gpuFilterData = await this.dataLayer.loadGpuFilterColumns();
        if (gpuFilterData) {
          this.gpuLayer.uploadFilterColumns(gpuFilterData.data);
          updatePaths.add('gpu-filter-columns-buffer');
          this.gpuFilterColumnMapping = gpuFilterData.columnMapping;
        } else {
          this.gpuFilterColumnMapping.clear();
        }
      }

      // gpuFilterColumns が変わったときも、保持中の gpuWhereConditions を新しい mapping で
      // 再解決する。古い columnIndex が残ったまま別カラムを誤フィルタするのを防ぐ。
      if (result.gpuFilterColumnsChanged || gpuWhereConditionsChanged) {
        const conditions = this.convertGpuWhereConditions(this.currentGpuWhereConditions);
        this.gpuLayer.setGpuFilterConditions(conditions);
        this.dataLayer.setGpuFilterRanges(conditions);
        updatePaths.add('gpu-filter-uniforms');
      }

      if (options.data.filteredPointDisplayMode !== undefined) {
        this.gpuLayer.setFilteredPointDisplayMode(options.data.filteredPointDisplayMode);
        updatePaths.add('gpu-filter-uniforms');
      }
    }

    if (options.gpu !== undefined) {
      this.gpuLayer.updateOptions({
        backgroundColor: options.gpu?.backgroundColor,
        grayedPointColor: options.gpu.grayedPointColor,
        lodEnabled: options.gpu.lodEnabled,
        targetRenderTimeMs: options.gpu.targetRenderTimeMs,
        pointAlpha: options.gpu?.pointAlpha,
        pointSizeScale: options.gpu?.pointSizeScale,
        selectionStyle: options.gpu?.selection,
        recededClamp: options.gpu?.recededClamp,
      });
      if (options.gpu.pointSizeScale !== undefined) {
        // 直接の setter と update() の両方で、GPU とホバーの倍率を揃える。
        this.labelLayer.updateOptions({ pointSizeScale: this.gpuLayer.getPointSizeScale() });
        updatePaths.add('label-layer');
      }
      updatePaths.add('gpu-render-uniforms');
    }

    if (options.labels !== undefined) {
      this.labelLayer.updateOptions({
        labelFontSize: options.labels.fontSize,
        filterLambda: options.labels.filterLambda,
        unmatchedLabelOpacity: options.labels.unmatchedLabelOpacity,
        maxRenderedLabels: options.labels.maxRendered,
        onLabelClick: options.labels.onClick,
        hoverOutlineOptions: options.labels.hoverOutlineOptions,
        mutedLambda: options.labels.mutedLambda,
        mutedLabelColor: options.labels.mutedLabelColor,
        mutedLabelOpacity: options.labels.mutedLabelOpacity,
        mutedLabelStyle: options.labels.mutedLabelStyle,
      });

      const labelSource = options.labels.file ?? options.labels.url;
      if (labelSource !== undefined) {
        await this.loadLabelSource(labelSource);
      }
      updatePaths.add('label-layer');
    }

    if (options.interaction !== undefined) {
      if (options.interaction.wheelZoom !== undefined) {
        this.setWheelZoom(options.interaction.wheelZoom);
      }
      if (options.interaction.dragPan !== undefined && !this.destroyed) {
        this.labelLayer.gesture.setDragPan(options.interaction.dragPan);
      }
      this.labelLayer.updateOptions({
        onPointHover: options.interaction?.onPointHover,
        onLabelHover: options.interaction.onLabelHover,
      });
      updatePaths.add('interaction-callbacks');
    }

    this.lastUpdatePlan = this.buildUpdatePlan(updatePaths);
    this.render();
  }

  /**
   * 直近の update() が通った DuckDB/GPU/label 更新経路を取得する。
   * 性能調査や UI 側のデバッグ用。update() 未実行の場合は null。
   */
  getLastUpdatePlan(): ScatterPlotUpdatePlan | null {
    if (!this.lastUpdatePlan) {
      return null;
    }
    return { ...this.lastUpdatePlan, paths: [...this.lastUpdatePlan.paths] };
  }

  private buildUpdatePlan(pathsSet: Set<ScatterPlotUpdatePath>): ScatterPlotUpdatePlan {
    const orderedPaths: ScatterPlotUpdatePath[] = [
      'duckdb-all-points',
      'duckdb-visibility-flags',
      'duckdb-filter-columns',
      'gpu-filter-columns-buffer',
      'gpu-filter-uniforms',
      'gpu-render-uniforms',
      'label-layer',
      'interaction-callbacks',
    ];
    // WebGPU を初期化しない場合、GPU 専用の処理は実行されていない。
    const paths = orderedPaths.filter(
      (path) => pathsSet.has(path) && (this.webGPUEnabled || !path.startsWith('gpu-'))
    );
    const hasPath = (path: ScatterPlotUpdatePath): boolean => paths.includes(path);
    return {
      paths,
      duckdbAllPointsReload: hasPath('duckdb-all-points'),
      duckdbVisibilityReload: hasPath('duckdb-visibility-flags'),
      gpuFilterColumnUpload: hasPath('gpu-filter-columns-buffer'),
      gpuFilterUniformUpdate: hasPath('gpu-filter-uniforms'),
      gpuRenderUniformUpdate: hasPath('gpu-render-uniforms'),
      labelLayerUpdate: hasPath('label-layer'),
      interactionUpdate: hasPath('interaction-callbacks'),
    };
  }

  /**
   * キャンバスをリサイズして再レンダリングする
   * @param width 新しい幅（ピクセル）
   * @param height 新しい高さ（ピクセル）
   */
  resize(width: number, height: number): void {
    this.gpuLayer.resize(width, height);
    this.labelLayer.resize(this.canvas.width, this.canvas.height);
    this.render();
  }

  /** ラベル上の入力もこのキャンバスへ転送される。親要素では処理しない。 */
  private setWheelZoom(enabled: boolean): void {
    if (enabled && !this.destroyed) {
      this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    } else {
      this.canvas.removeEventListener('wheel', this.handleWheel);
    }
  }

  private readonly handleWheel = (event: WheelEvent): void => {
    if (event.defaultPrevented) return;
    const view = this.getViewState();
    const target = wheelZoom(view, event, this.canvas.getBoundingClientRect());
    if (!target) return;
    // 上下限でもページの縦スクロールには切り替えず、余分な再描画だけを省く。
    event.preventDefault();
    this.cancelFlyTo();
    this.emit('interactionstart', { type: 'wheelZoom', event });
    if (!this.destroyed && target.zoom !== view.zoom) {
      this.zoomToPoint(target.zoom, target.x, target.y);
    }
  };

  /**
   * ズームレベルを設定する
   * @param zoom ズームレベル（1.0 = 通常、>1.0 = ズームイン、<1.0 = ズームアウト）
   */
  setZoom(zoom: number): void {
    this.cancelFlyTo();
    this.gpuLayer.setZoom(zoom);
    this.syncLabelViewTransform();
    this.render();
  }

  /**
   * 現在のズームレベルを取得する
   * @returns 現在のズームレベル
   */
  getZoom(): number {
    return this.gpuLayer.getZoom();
  }

  /**
   * 横方向の縮尺を現在の表示幅から求める。表示幅や描画寸法が無効なら null。
   * @param maxLength 縮尺バーに使える最大幅（CSS px）。省略時はキャンバスの表示幅。
   */
  getScale(maxLength?: number): ScatterPlotScale | null {
    return scatterScale(this.getViewState(), this.canvas.getBoundingClientRect().width, maxLength);
  }

  /**
   * 指定した倍率でズームインする
   * @param factor ズーム倍率（デフォルト: 1.2）
   */
  zoomIn(factor: number = 1.2): void {
    this.setZoom(this.gpuLayer.getZoom() * factor);
  }

  /**
   * 指定した倍率でズームアウトする
   * @param factor ズーム倍率（デフォルト: 1.2）
   */
  zoomOut(factor: number = 1.2): void {
    this.setZoom(this.gpuLayer.getZoom() / factor);
  }

  /**
   * 指定した画面座標を中心にズームする
   * @param newZoom 新しいズームレベル
   * @param screenX 画面X座標（キャンバスピクセル単位）
   * @param screenY 画面Y座標（キャンバスピクセル単位）
   */
  zoomToPoint(newZoom: number, screenX: number, screenY: number): void {
    this.cancelFlyTo();
    this.gpuLayer.zoomToPoint(newZoom, screenX, screenY);
    this.syncLabelViewTransform();
    this.render();
  }

  /**
   * ズームとパンをデフォルト値にリセットする
   */
  resetView(): void {
    this.cancelFlyTo();
    this.gpuLayer.setView(1, 0, 0);
    this.syncLabelViewTransform();
    this.render();
  }

  /**
   * パンオフセットを設定する
   * @param x 正規化座標でのX方向パンオフセット（-1から1）
   * @param y 正規化座標でのY方向パンオフセット（-1から1）
   */
  setPan(x: number, y: number): void {
    this.cancelFlyTo();
    this.gpuLayer.setPan(x, y);
    this.syncLabelViewTransform();
    this.render();
  }

  /**
   * 現在のパンオフセットを取得する
   * @returns x, y座標を含むオブジェクト
   */
  getPan(): { x: number; y: number } {
    return this.gpuLayer.getPan();
  }

  /**
   * 指定したデータ座標を画面中央（または offset の位置）へ滑らかに移す。
   * 到着時は true、別の操作による中断や描画領域の消失時は false を返す。
   */
  flyTo({ x, y, zoom = this.getZoom(), duration = 800, offset }: FlyToOptions): Promise<boolean> {
    const dx = offset?.x ?? 0;
    const dy = offset?.y ?? 0;
    if (![x, y, zoom, duration, dx, dy].every(Number.isFinite) || duration < 0) {
      throw new RangeError('flyTo requires finite values and a non-negative duration.');
    }
    this.cancelFlyTo();
    const start = this.getViewState();
    const from = unprojectPoint(start, start.width / 2 + dx, start.height / 2 + dy);
    if (this.destroyed || !from) return Promise.resolve(false);
    const targetZoom = clampZoom(zoom);
    const started = performance.now();
    return new Promise<boolean>((resolve) => {
      const flight = { frame: 0, resolve };
      this.flight = flight;
      const step = (now: number) => {
        if (this.flight !== flight) return;
        const { width, height } = this.canvas;
        if (!width || !height) {
          this.cancelFlyTo();
          return;
        }
        // 始点・終点で速度を 0 にする。倍率は比率で、基準点の位置はデータ空間で補間する。
        const t = duration === 0 ? 1 : Math.min(1, Math.max(0, (now - started) / duration));
        const k = t * t * (3 - 2 * t);
        const z = t === 1 ? targetZoom : start.zoom * (targetZoom / start.zoom) ** k;
        const anchorX = from.x * (1 - k) + x * k;
        const anchorY = from.y * (1 - k) + y * k;
        const panX = (2 * dx - anchorX * z * height) / width;
        const panY = (-2 * dy) / height - anchorY * z;
        if (!Number.isFinite(panX) || !Number.isFinite(panY)) {
          this.cancelFlyTo();
          return;
        }
        // viewchange 内で新しい移動が始まっても、古い予約で上書きしない。
        if (t === 1) {
          this.flight = null;
          resolve(true);
        } else {
          flight.frame = requestAnimationFrame(step);
        }
        this.gpuLayer.setView(z, panX, panY);
        this.syncLabelViewTransform();
        this.render();
      };
      if (duration === 0) step(started);
      else flight.frame = requestAnimationFrame(step);
    });
  }

  /** 現在の視点を保ったまま、自動移動を中断する。 */
  cancelFlyTo(): void {
    if (!this.flight) return;
    cancelAnimationFrame(this.flight.frame);
    this.flight.resolve(false);
    this.flight = null;
  }

  /** DOM 側で点の固定座標を投影するための表示状態を取得する。 */
  getViewState(): ScatterPlotView {
    const pan = this.gpuLayer.getPan();
    return {
      width: this.canvas.width,
      height: this.canvas.height,
      zoom: this.gpuLayer.getZoom(),
      panX: pan.x,
      panY: pan.y,
    };
  }

  /**
   * データ座標（右・上が正）を描画バッファーのピクセル（左上原点、右・下が正）に変換する。
   * 画面外の座標もそのまま返す。幅か高さが 0 の場合や、変換結果が非有限の場合は null。
   */
  project(x: number, y: number): { x: number; y: number } | null {
    return projectPoint(this.getViewState(), x, y);
  }

  /**
   * 描画バッファーのピクセル（CSS px ではない）を現在のビューでデータ座標に戻す。
   * 画面外も変換する。幅か高さが 0 の場合や、変換結果が非有限の場合は null。
   */
  unproject(screenX: number, screenY: number): { x: number; y: number } | null {
    return unprojectPoint(this.getViewState(), screenX, screenY);
  }

  /** ホバー履歴に依存せず、入力位置でホバーとクリックを同じ基準で判定する。 */
  private pickPoint(
    x: number,
    y: number,
    view = this.getViewState(),
    draw = this.gpuLayer.getPickState()
  ): number | null | Promise<number | null> {
    if (!this.pointDataReady || this.pointDataPending || !isValidView(view)) {
      return null;
    }
    const selection = this.gpuLayer.getSelectionMask();
    if (selection instanceof Promise) {
      // 選択結果を待つ間にパンしても、入力を受けた時点の座標と表示条件で判定する。
      return selection.then(() => this.pickPoint(x, y, view, draw));
    }
    return this.dataLayer.findNearestPointId(
      x,
      y,
      view.width,
      view.height,
      view.zoom,
      view.panX,
      view.panY,
      view.width / view.height,
      10,
      draw.pointSizeScale,
      selection,
      draw
    );
  }

  /**
   * 中心座標が画面内にあるフィルター一致点を、LOD 前の集合から同期的に取得する。
   * 上限 + 1 件で探索を打ち切る。上限超過時は候補を返さず、正確な全件数も数えない。
   * GPU の余白や点の半径、alpha、選択状態は判定に含めない。
   */
  getPointsInViewport(limit: number = 10): ViewportPointQueryResult {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new RangeError('The viewport point limit must be a non-negative safe integer.');
    }
    const view = this.getViewState();
    if (!this.pointDataReady || this.pointDataPending > 0 || !isValidView(view)) {
      return { points: [], limitExceeded: false, ready: false };
    }
    const points = this.dataLayer.findPointsInBounds(
      worldBounds(view, view.width / view.height),
      limit + 1
    );
    const limitExceeded = points.length > limit;
    return { points: limitExceeded ? [] : points, limitExceeded, ready: true };
  }

  /**
   * 指定した差分だけパンする
   * @param dx 正規化座標でのX方向の差分
   * @param dy 正規化座標でのY方向の差分
   */
  pan(dx: number, dy: number): void {
    const currentPan = this.gpuLayer.getPan();
    this.setPan(currentPan.x + dx, currentPan.y + dy);
  }

  /**
   * ラベルレイヤーのビュー変換をGPUレイヤーと同期する
   */
  private syncLabelViewTransform(): void {
    const pan = this.gpuLayer.getPan();
    this.labelLayer.updateViewTransform(this.gpuLayer.getZoom(), pan.x, pan.y);
  }

  /**
   * GpuWhereConditionをGpuLayer用の形式に変換する
   * @param conditions ユーザー指定のGPUフィルター条件
   * @returns GpuLayer用のフィルター条件配列
   */
  private convertGpuWhereConditions(conditions: GpuWhereCondition[]): {
    columnIndex: number;
    min: number;
    max: number;
    fade?: { width: number; edges: 'both' | 'min' | 'max' };
  }[] {
    const ignoredColumns = Array.from(
      new Set(
        conditions.filter((c) => !this.gpuFilterColumnMapping.has(c.column)).map((c) => c.column)
      )
    );
    this.warnIgnoredGpuWhereColumns(ignoredColumns);

    return conditions
      .filter((c) => this.gpuFilterColumnMapping.has(c.column))
      .map((c) => {
        const converted: {
          columnIndex: number;
          min: number;
          max: number;
          fade?: { width: number; edges: 'both' | 'min' | 'max' };
        } = {
          columnIndex: this.gpuFilterColumnMapping.get(c.column)!,
          min: c.min ?? -Infinity,
          max: c.max ?? Infinity,
        };
        if (c.fade && c.fade.width > 0) {
          converted.fade = { width: c.fade.width, edges: c.fade.edges ?? 'both' };
        }
        return converted;
      });
  }

  /**
   * gpuFilterColumns に未登録の gpuWhereConditions.column を CONFIG_WARNING で通知する。
   * 時間窓スライダ等が毎フレーム update() を呼ぶ hot path のため、未登録 column 集合が
   * 前回と変わったときだけ emit する（同一警告の氾濫を防ぐ）。正常化したらキーをクリアし、
   * 次に異常が起きたときに再度 emit できるようにする。
   */
  private warnIgnoredGpuWhereColumns(ignoredColumns: string[]): void {
    const key = JSON.stringify(ignoredColumns.slice().sort());
    if (key === this.lastIgnoredGpuWhereColumnsKey) {
      return;
    }
    this.lastIgnoredGpuWhereColumnsKey = key;
    if (ignoredColumns.length === 0) {
      return;
    }
    this.emitError(
      createError(
        'CONFIG_WARNING',
        'Some gpuWhereConditions were ignored because their columns are not registered in gpuFilterColumns.',
        {
          context: {
            ignoredColumns,
            availableGpuFilterColumns: [...this.gpuFilterColumnMapping.keys()],
          },
        }
      )
    );
  }

  /**
   * カスタムSQLクエリを実行する
   * @param query 実行するSQLクエリ文字列またはtoStringメソッドを持つオブジェクト
   * @returns クエリ結果のParquetData
   */
  async runQuery(query: string | { toString: () => string }): Promise<ParquetData | undefined> {
    return await this.dataLayer.executeQuery(query);
  }

  /** 指定した内部 ID の属性と、現在の式で計算したサイズ・色をまとめて取得する。 */
  async getPointsByIds(pointIds: readonly number[]): Promise<PointAttributes[]> {
    return this.dataLayer.findPointsByIds(pointIds);
  }

  /**
   * 読み込まれたすべてのラベルを取得する
   * @returns ラベルの配列
   */
  getLabels(): Label[] {
    return this.labelLayer.getLabels();
  }

  /**
   * IDを指定してプログラム的にポイントをホバー状態にする
   * @param pointId ホバーするポイントのrowid
   * @returns ポイントが見つかりホバーされた場合はtrue、そうでない場合はfalse
   */
  async setPointHover(pointId: number): Promise<boolean> {
    if (this.destroyed || !this.dataLayer.isInitialized()) {
      return false;
    }

    const pointData = await this.dataLayer.findPointById(pointId);
    if (this.destroyed || !pointData) {
      return false;
    }

    this.labelLayer.setHoveredPoint(pointData);
    return true;
  }

  /**
   * ポイントのホバー状態をクリアする
   */
  clearPointHover(): void {
    this.labelLayer.setHoveredPoint(null);
  }

  /**
   * 現在ホバー中のポイントデータを取得する
   * @returns ホバー中の場合はポイントデータ、そうでない場合はnull
   */
  getHoveredPoint(): Record<string, any> | null {
    return this.labelLayer.getHoveredPoint();
  }

  /**
   * プログラム的にラベルをホバー状態にする
   * @param identifier ラベル識別子（テキストまたはクラスターで識別）
   * @returns ラベルが見つかりホバーされた場合はtrue、そうでない場合はfalse
   */
  setLabelHover(identifier: LabelIdentifier): boolean {
    const label = this.labelLayer.findLabel(identifier);
    if (!label) {
      return false;
    }

    this.labelLayer.setHoveredLabel(label);
    return true;
  }

  /**
   * ラベルのホバー状態をクリアする
   */
  clearLabelHover(): void {
    this.labelLayer.setHoveredLabel(null);
  }

  /**
   * 現在ホバー中のラベルを取得する
   * @returns ホバー中の場合はラベル、そうでない場合はnull
   */
  getHoveredLabel(): Label | null {
    return this.labelLayer.getHoveredLabel();
  }

  /**
   * すべてのホバー状態をクリアする（ポイント・ラベル・GPU hover-mask）
   */
  clearAllHover(): void {
    this.labelLayer.setHoveredPoint(null);
    this.labelLayer.setHoveredLabel(null);
    // GPU hover-mask も解除する。さもないと setHoveredPointIds で立てた bit が残り、
    // 選択 dim 下で当該 rowid が undim のまま居残る／次に選択が有効化されたとき undim で再出現する。
    // LabelLayer の同期 render はラベルキャンバスのみ再描画するため、点の再描画に this.render() が要る。
    this.gpuLayer.clearHover();
    this.render();
  }

  /**
   * グローバル透明度を設定する
   * @param alpha 透明度 (0.0-1.0)
   */
  setPointAlpha(alpha: number): void {
    this.gpuLayer.setPointAlpha(alpha);
    this.render();
  }

  /**
   * 現在のグローバル透明度を取得する
   * @returns 現在の透明度値 (0.0-1.0)
   */
  getPointAlpha(): number {
    return this.gpuLayer.getPointAlpha();
  }

  /**
   * グローバルサイズスケールを設定する
   * @param scale サイズスケール (0.01以上)
   */
  setPointSizeScale(scale: number): void {
    this.gpuLayer.setPointSizeScale(scale);
    this.labelLayer.updateOptions({ pointSizeScale: this.gpuLayer.getPointSizeScale() });
    this.render();
  }

  /**
   * 現在のグローバルサイズスケールを取得する
   * @returns 現在のサイズスケール値
   */
  getPointSizeScale(): number {
    return this.gpuLayer.getPointSizeScale();
  }

  /**
   * フィルターされたポイントの表示モードを設定する
   * @param mode 'hidden'（非表示）または 'grayed'（grayedPointColor で表示）
   */
  setFilteredPointDisplayMode(mode: FilteredPointDisplayMode): void {
    this.gpuLayer.setFilteredPointDisplayMode(mode);
    this.render();
  }

  /**
   * 現在のフィルター表示モードを取得する
   * @returns 現在のフィルター表示モード
   */
  getFilteredPointDisplayMode(): FilteredPointDisplayMode {
    return this.gpuLayer.getFilteredPointDisplayMode();
  }

  /** 読み戻し前の選択点を消すだけのフレームを挟まず、両レイヤーを一緒に更新する。 */
  private readonly renderAfterBrush = (current: boolean): void => {
    if (current && !this.destroyed) this.render();
  };

  /**
   * データ空間矩形で selection を更新する。
   * @param bounds データ空間の矩形（順不同で可）
   * @param options 合成モード（既定 'replace'）/ 対象集合（既定 'filtered-data'）
   */
  brushSelect(bounds: BrushBounds, options?: BrushOptions): void {
    this.cancelFlyTo();
    this.labelLayer.gesture.cancel();
    void this.gpuLayer.brushSelect(bounds, options)?.then(this.renderAfterBrush);
  }

  /**
   * キャンバス画面座標（物理ピクセル）の矩形で selection を更新する。
   * @param rect 画面座標の矩形（順不同で可）
   * @param options 合成モード / 対象集合
   */
  brushSelectScreenRect(rect: ScreenBrushRect, options?: BrushOptions): void {
    this.cancelFlyTo();
    this.labelLayer.gesture.cancel();
    void this.gpuLayer.brushSelectScreenRect(rect, options)?.then(this.renderAfterBrush);
  }

  /**
   * ポイント ID（rowid）集合で selection を直接設定する。
   * @param ids 選択するポイント ID（= rowid）
   */
  setSelectedPointIds(ids: Iterable<number>): void {
    this.gpuLayer.setSelectedPointIds(ids);
    this.render();
  }

  /**
   * selection を全クリアする。
   */
  clearSelection(): void {
    this.gpuLayer.clearSelection();
    this.render();
  }

  /**
   * ポイント ID（rowid）集合で hover-mask を設定する（selection とは独立）。
   * ホバー中クラスタのノードを selection dim から除外して強調する。空集合 / clearHover で解除。
   * selection（getSelectionCount / brush 等）には一切影響しない。
   * @param ids 強調するポイント ID（= rowid）
   */
  setHoveredPointIds(ids: Iterable<number>): void {
    this.gpuLayer.setHoveredPointIds(ids);
    this.render();
  }

  /**
   * hover-mask を全クリアする（selection には影響しない）。
   */
  clearHover(): void {
    this.gpuLayer.clearHover();
    this.render();
  }

  /**
   * selection の描画スタイルを更新する（部分指定可）。
   * selectedOutlineWidth を 0 にすると、選択を保持したまま輪郭を消せる。
   */
  setSelectionStyle(style: SelectionStyle): void {
    this.gpuLayer.setSelectionStyle(style);
    this.render();
  }

  /**
   * 選択 dim を強制的に有効/無効にする。選択点が0でも true なら全点を dim 表示にする。
   * ブラシ選択の開始時（右ドラッグ開始など、まだ点が捕捉されていない瞬間）に背景を即 dim
   * したいとき用。ジェスチャ終了時に false へ戻すこと。選択が1点以上あるときは無関係。
   * @param active true で選択 dim を強制
   */
  setBrushActive(active: boolean): void {
    // 矩形を確定する前に視点を固定する。終了通知では新しい移動を止めない。
    if (active) this.cancelFlyTo();
    this.labelLayer.gesture.setBrushActive(active);
    this.gpuLayer.setBrushActive(active);
    // 矩形確定直後の終了通知では、空の選択を一瞬描かずに読み戻し後の描画にまとめる。
    if (!active && this.gpuLayer.getSelectionMask() instanceof Promise) return;
    this.render();
  }

  /**
   * 現在の selection 数を取得する（GPU からの非同期読み戻し）。
   */
  async getSelectionCount(): Promise<number> {
    return this.gpuLayer.getSelectionCount();
  }

  /**
   * 診断用の CPU・FPS・描画件数計測を切り替える。自動 LOD の時間計測は継続する。
   */
  setInstrumentation(on: boolean): void {
    this.gpuLayer.setInstrumentation(on);
  }

  /**
   * 直近フレームの計測値（fps・処理点数・GPU/CPU 時間など）を返す（dev/デバッグ用）。
   */
  getFrameStats(): FrameStats {
    return this.gpuLayer.getFrameStats();
  }

  /**
   * リソースを破棄する
   */
  async destroy(): Promise<void> {
    this.destroyed = true;
    this.cancelFlyTo();
    this.setWheelZoom(false);
    this.pointDataReady = false;
    this.emit('destroy', undefined);
    this.removeAllListeners();
    // 非同期の DB 切断を待つ前に、自動描画と画面上のイベント処理を止める。
    this.gpuLayer.destroy();
    this.labelLayer.destroy();
    await this.dataLayer.destroy();
  }
}
