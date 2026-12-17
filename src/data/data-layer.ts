import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type { ParquetData, ParquetReader } from './repository.js';
import { createParquetReader } from './repository.js';
import type {
  WhereCondition,
  ScatterPlotError,
  BrushBounds,
  PointPosition,
  PointAttributes,
} from '../types.js';
import { createError } from '../errors.js';
import { distSqToBounds, SpatialPointIndex } from './spatial-index.js';
import { PointPacker, type PointCoordinates } from './point-packing.js';
import { createLodSizeDistribution, passesLod, type LodSizeDistribution } from './lod.js';
import { GPU_FILTER_COLUMN_COMPONENTS, MAX_GPU_FILTER_COLUMNS } from '../constants.js';
import { unprojectPoint, worldBounds } from '../util/view-transform.js';
import {
  pointFillRadius,
  pointFilterFade,
  selectionAppearance,
  type PointFilterRange,
  type PointPickState,
  type SelectionMask,
} from './point-visibility.js';

/** 全点の読み込み結果。描画用の属性とサイズ分布は同じデータから生成する。 */
export interface AllPointsData {
  /**
   * 点順の (x, y, color, size)。color の領域は u32 のビット列として保持する。
   * 元の Arrow バッファの一部を使う場合があるため、転送には byteOffset と byteLength を使う。
   */
  instanceData: Float32Array;
  totalCount: number;
  /** 俯瞰で大きい点を優先するためのサイズ別累積件数。GPU へは境界値だけを渡す。 */
  lodSizeDistribution?: LodSizeDistribution;
}

/**
 * DataLayerの設定オプション
 */
export interface DataLayerOptions {
  /** ポイントサイズを計算するSQL式 */
  sizeSql?: string;
  /** ポイント色を計算するSQL式（ARGB形式） */
  colorSql?: string;
  /** 同じ SQL 式が参照する値の変更後に、全点の描画属性を再取得する */
  reloadPoints?: boolean;
  /** データフィルタリング用のWHERE条件 */
  whereConditions?: WhereCondition[];
  /** GPUでフィルタリングするカラム名（最大4つ。超過分は無視される） */
  gpuFilterColumns?: string[];
  /** エラーをScatterPlotに通知するためのコールバック */
  onError?: (error: ScatterPlotError) => void;
  /** データ変更時に呼び出されるコールバック */
  onDataChanged?: () => void | Promise<void>;
  /** WHERE条件変更時にビジビリティフラグ更新が必要な場合のコールバック */
  onVisibilityChanged?: () => void | Promise<void>;
}

/**
 * DataLayer.updateOptions が発生させた DuckDB/GPU データ境界の更新内容。
 * 実際の GPU upload は ScatterPlot 側で行う。
 */
export interface DataLayerUpdateResult {
  /** SQL 式の変更または明示的な再取得により、全点の描画属性を再生成する */
  allPointsChanged: boolean;
  /** whereConditions 変更により visibility bitmap の再生成が必要になった */
  visibilityChanged: boolean;
  /** gpuFilterColumns 変更により GPU filter column buffer の再アップロードが必要になった */
  gpuFilterColumnsChanged: boolean;
}

/**
 * データ取得とクエリ管理を担当するレイヤー
 * 責務:
 * - ParquetReaderを介したParquetデータの読み込みと管理
 * - 全データをGPU用フォーマットに変換
 * - データ変更の検知と通知
 */
export class DataLayer {
  /** Parquetデータへのアクセスを提供するリポジトリ */
  private repository: ParquetReader | null = null;
  /** ポイントサイズのSQL式 */
  private sizeSql: string = '3';
  /** DuckDB が解釈できる 32 ビット整数式。ARGB のビット列は 0x4D4D4DCC。 */
  private colorSql: string = '1296911820::INTEGER';
  /** フィルタリング用のWHERE条件 */
  private whereConditions: WhereCondition[] = [];
  /** GPUでフィルタリングするカラム名 */
  private gpuFilterColumns: string[] = [];
  /** エラー通知用コールバック */
  private onError?: (error: ScatterPlotError) => void;
  /** データ変更通知用コールバック */
  private onDataChanged?: () => void | Promise<void>;
  /** WHERE条件変更時のビジビリティ更新コールバック */
  private onVisibilityChanged?: () => void | Promise<void>;
  /**
   * 構築時に検出したが、まだ発火していない設定警告（gpuFilterColumns 超過など）。
   * ScatterPlot のコンストラクタ内では consumer がまだ on('error') を登録できないため、
   * リスナーが attach 済みになる initialize() まで発火を遅延させる。
   */
  private pendingConfigWarning: ScatterPlotError | null = null;

  /** 全ポイントデータのキャッシュ（ポイント検索用、SoA形式） */
  private pointsCache: PointCoordinates = {
    xArr: new Float64Array(0),
    yArr: new Float64Array(0),
    length: 0,
  };
  /** GPU に渡したサイズを点 ID 順に保持し、ホバーも同じ半径で判定する。 */
  private pointSizes = new Float32Array(0);
  /** 選択点の元の塗りを SQL の再実行なしに復元する。上位 8 ビットはヒット判定にも使う。 */
  private pointColors = new Uint32Array(0);
  /** 大きな点の外周を探索範囲から落とさないための最大半径。 */
  private maxPointSize = 0;

  /** WhereConditionから生成されたビジビリティフラグのキャッシュ（WHERE条件なし時は空） */
  private visibilityFlags: Uint32Array = new Uint32Array(0);
  /** GPUフィルターカラムデータのキャッシュ（最大4値/ポイント） */
  private filterColumnData = new Float32Array(0);
  /** 現在のGPUフィルターレンジ（スライダーで高頻度更新） */
  private gpuFilterRanges: PointFilterRange[] = [];
  /** 空間ポイントインデックス（四分木ベース） */
  private spatialIndex = new SpatialPointIndex();
  /** GPU 用の巡回置換と、チャンクサイズごとの順序表 */
  private readonly pointPacker = new PointPacker();
  /** 色だけの変更では再集計しない、サイズ別の累積件数。無効な分布も再取得まで保持する。 */
  private sizeDistributionCache: {
    totalCount: number;
    distribution: LodSizeDistribution | undefined;
  } | null = null;
  /** 読み込み中の設定変更で、古い分布をキャッシュへ戻さないための世代。 */
  private sizeDistributionRevision = 0;

  /**
   * DataLayerインスタンスを作成する
   * @param options 設定オプション
   */
  constructor(options: DataLayerOptions) {
    this.onError = options.onError;
    this.sizeSql = options.sizeSql ?? this.sizeSql;
    this.colorSql = options.colorSql ?? this.colorSql;
    this.whereConditions = options.whereConditions ?? [];
    const capped = this.capGpuFilterColumns(options.gpuFilterColumns);
    this.gpuFilterColumns = capped.columns;
    // 構築時点では consumer がまだ on('error') を登録できない（コンストラクタ内）ため、
    // 警告の発火は initialize() まで遅延する。リスナー登録後の updateOptions は即時発火。
    this.pendingConfigWarning = capped.warning;
    this.onDataChanged = options.onDataChanged;
    this.onVisibilityChanged = options.onVisibilityChanged;
  }

  /**
   * GPU filter columns は shader/buffer の fast path として vec4 に packing するため
   * 最大 MAX_GPU_FILTER_COLUMNS 列に制限する。capping した列と、超過時に発火すべき
   * CONFIG_WARNING を返す。副作用は持たず、警告の発火タイミングは呼び出し側に委ねる
   * （構築時は遅延、updateOptions では即時）。
   */
  private capGpuFilterColumns(columns: string[] | undefined): {
    columns: string[];
    warning: ScatterPlotError | null;
  } {
    const requestedColumns = columns ?? [];
    if (requestedColumns.length <= MAX_GPU_FILTER_COLUMNS) {
      return { columns: [...requestedColumns], warning: null };
    }

    const usedColumns = requestedColumns.slice(0, MAX_GPU_FILTER_COLUMNS);
    const ignoredColumns = requestedColumns.slice(MAX_GPU_FILTER_COLUMNS);
    const warning = createError(
      'CONFIG_WARNING',
      `gpuFilterColumns accepts at most ${MAX_GPU_FILTER_COLUMNS} columns; extra columns were ignored.`,
      {
        context: { maxGpuFilterColumns: MAX_GPU_FILTER_COLUMNS, usedColumns, ignoredColumns },
      }
    );
    return { columns: usedColumns, warning };
  }

  /**
   * 構築時に保留した設定警告を発行する。ScatterPlot のコンストラクタ内ではリスナーを
   * 登録できないため、リスナーが attach 済みになる initialize() の時点まで遅延させている。
   * 一度発火したらクリアし、二重発火しない。
   */
  private flushPendingConfigWarning(): void {
    const warning = this.pendingConfigWarning;
    this.pendingConfigWarning = null;
    if (warning && this.onError) {
      this.onError(warning);
    }
  }

  /**
   * データレイヤーを初期化し、データを読み込む
   * @param source ParquetファイルのURL、またはArrayBuffer/File
   * @returns 処理済みの全データ
   */
  async initialize(
    source: string | ArrayBuffer | File,
    onDatabaseReady?: (conn: AsyncDuckDBConnection) => Promise<void>
  ): Promise<AllPointsData> {
    // 構築時に保留した設定警告を、リスナーが登録済みのこの時点で発行する
    this.flushPendingConfigWarning();
    // 別の入力で初期化し直す場合は、同じ件数でも以前の座標と四分木を再利用しない。
    this.spatialIndex.destroy();
    this.pointPacker.clear();
    this.sizeDistributionCache = null;
    this.sizeDistributionRevision++;
    this.pointsCache = { xArr: new Float64Array(0), yArr: new Float64Array(0), length: 0 };
    this.pointSizes = new Float32Array(0);
    this.pointColors = new Uint32Array(0);
    this.maxPointSize = 0;
    this.repository = await createParquetReader();
    if (typeof source === 'string') {
      await this.repository.loadParquetFromUrl(source);
    } else {
      const buffer = source instanceof File ? await source.arrayBuffer() : source;
      await this.repository.loadParquetFromBuffer(buffer);
    }
    if (onDatabaseReady) {
      await onDatabaseReady(this.repository.getConnection());
    }
    return await this.loadAllPoints();
  }

  /**
   * GeoJSONラベルデータをDuckDBテーブルに読み込む
   * @param geojson GeoJSON FeatureCollectionオブジェクト
   */
  async loadLabelData(geojson: any): Promise<void> {
    await this.repository!.loadGeoJson(geojson);
  }

  /**
   * 単一の条件からWHERE句文字列を構築する
   * @param condition WHERE条件
   * @returns SQL WHERE句の文字列
   */
  private buildWhereClauseString(condition: WhereCondition): string {
    switch (condition.type) {
      case 'numeric':
        return `${condition.column} ${condition.operator} ${condition.value}`;
      case 'raw':
        return condition.sql;
      case 'string': {
        const escapedValue = condition.value.replace(/'/g, "''");
        switch (condition.operator) {
          case 'equals':
            return `${condition.column} = '${escapedValue}'`;
          case 'contains':
            return `${condition.column} LIKE '%${escapedValue}%'`;
          case 'startsWith':
            return `${condition.column} LIKE '${escapedValue}%'`;
          case 'endsWith':
            return `${condition.column} LIKE '%${escapedValue}'`;
        }
      }
    }
  }

  /**
   * 全データを読み込んでGPU用フォーマットに変換する
   * WHERE条件によるフィルタリングはビットフラグで行うため、ここでは適用しない
   * @returns 処理済みの全データ
   */
  async loadAllPoints(): Promise<AllPointsData> {
    try {
      // 非同期のクエリ待ちの間に設定が変わっても、点本体と分布には同じサイズ式を使う。
      const sizeSql = this.sizeSql;
      const sizeDistributionRevision = this.sizeDistributionRevision;
      let sizeDistributionCache = this.sizeDistributionCache;
      const data = await this.repository!.query(
        `SELECT x, y, (${sizeSql}) AS __size__, (${this.colorSql}) AS __color__ ` +
          `FROM parquet_data ORDER BY rowid`
      );
      if (!data) {
        return {
          instanceData: new Float32Array(0),
          totalCount: 0,
        };
      }

      if (!sizeDistributionCache || sizeDistributionCache.totalCount !== data.rowCount) {
        // 点ごとの順位は作らず、異なるサイズの件数だけを集計する。
        // 分布は描画と同じ全点集合に対するもので、SQL・GPU フィルターでは変更しない。
        const distributionData = await this.repository!.query(
          `WITH __sizes AS (SELECT (${sizeSql}) AS __size__ FROM parquet_data) ` +
            `SELECT __size__, COUNT(*) AS __count__ FROM __sizes ` +
            `GROUP BY __size__ ORDER BY __size__ DESC`
        );
        sizeDistributionCache = {
          totalCount: data.rowCount,
          distribution: createLodSizeDistribution(distributionData, data.rowCount),
        };
        if (sizeDistributionRevision === this.sizeDistributionRevision) {
          this.sizeDistributionCache = sizeDistributionCache;
        }
      }

      // 初期化後の座標と点 ID は固定なので、色・サイズの再取得では検索用データを再構築しない。
      const needsSpatialIndex = !this.spatialIndex.isBuilt();
      const packed = this.pointPacker.pack(data, needsSpatialIndex ? undefined : this.pointsCache);
      if (this.pointSizes.length !== data.rowCount) {
        this.pointSizes = new Float32Array(data.rowCount);
        this.pointColors = new Uint32Array(data.rowCount);
      }
      const { buffer, byteOffset, length } = packed.instanceData;
      const words = new Uint32Array(buffer, byteOffset, length);
      this.maxPointSize = 0;
      for (let index = 0; index < data.rowCount; index++) {
        // 詰め替え後の f32 を使い、元の SQL 列と GPU の丸めの違いを持ち込まない。
        const size = packed.instanceData[index * 4 + 3];
        this.pointSizes[index] = Number.isFinite(size) ? size : 0;
        this.maxPointSize = Math.max(this.maxPointSize, Math.abs(this.pointSizes[index]));
        this.pointColors[index] = words[index * 4 + 2];
      }
      if (needsSpatialIndex) {
        this.pointsCache = packed.coordinates;
        const { xArr, yArr, length } = packed.coordinates;
        this.spatialIndex.build(xArr, yArr, length);
      }

      return {
        instanceData: packed.instanceData,
        totalCount: data.rowCount,
        lodSizeDistribution: sizeDistributionCache.distribution,
      };
    } catch (e) {
      if (this.onError) {
        this.onError(
          createError('QUERY_FAILED', 'Failed to load all points', {
            cause: e instanceof Error ? e : undefined,
          })
        );
      }
      return {
        instanceData: new Float32Array(0),
        totalCount: 0,
      };
    }
  }

  /**
   * GPUフィルターカラムデータを読み込む
   * @returns フィルターカラムデータとカラム数、カラムが指定されていない場合はnull
   */
  async loadGpuFilterColumns(): Promise<{
    data: Float32Array;
    columnMapping: Map<string, number>;
  } | null> {
    if (this.gpuFilterColumns.length === 0) {
      return null;
    }

    const columns = this.gpuFilterColumns.slice(0, MAX_GPU_FILTER_COLUMNS);

    try {
      const columnSelects = columns
        .map((col, i) => `CAST(${col} AS DOUBLE) AS __filter_col_${i}__`)
        .join(', ');

      // 描画バッファと同じ rowid 順に並べ、点 ID でフィルター値を参照できるようにする。
      const data = await this.repository!.query(
        `SELECT ${columnSelects} FROM parquet_data ORDER BY rowid`
      );
      if (!data || data.rowCount === 0) {
        return null;
      }

      const filterData = new Float32Array(data.rowCount * GPU_FILTER_COLUMN_COMPONENTS);

      for (let i = 0; i < data.rowCount; i++) {
        const baseIndex = i * GPU_FILTER_COLUMN_COMPONENTS;
        for (let j = 0; j < GPU_FILTER_COLUMN_COMPONENTS; j++) {
          if (j < columns.length) {
            const colData = data.columnData.get(`__filter_col_${j}__`)!;
            filterData[baseIndex + j] = colData.get(i);
          } else {
            filterData[baseIndex + j] = 0;
          }
        }
      }

      const columnMapping = new Map<string, number>();
      columns.forEach((col, i) => columnMapping.set(col, i));

      this.filterColumnData = filterData;

      return {
        data: filterData,
        columnMapping,
      };
    } catch (e) {
      if (this.onError) {
        this.onError(
          createError('QUERY_FAILED', 'Failed to load GPU filter columns', {
            cause: e instanceof Error ? e : undefined,
          })
        );
      }
      return null;
    }
  }

  /**
   * WHERE条件に基づいてビットフラグ配列を生成する
   * @returns 可視ポイントのビットマップと総ポイント数、エラー時はnull
   */
  async loadVisibilityFlags(): Promise<{
    flags: Uint32Array;
    totalCount: number;
  } | null> {
    try {
      const totalCount = this.pointsCache.length;

      if (totalCount === 0) {
        return null;
      }

      // WHERE条件がない場合は全ポイント可視
      if (this.whereConditions.length === 0) {
        this.visibilityFlags = new Uint32Array(0);
        const wordCount = Math.ceil(totalCount / 32);
        const flags = new Uint32Array(wordCount);
        flags.fill(0xffffffff);
        return { flags, totalCount };
      }

      // WHERE句を構築
      const whereConditions: string[] = [];
      for (const condition of this.whereConditions) {
        whereConditions.push(this.buildWhereClauseString(condition));
      }
      const whereClause = `WHERE ${whereConditions.join(' AND ')}`;

      // 一致する行だけを 32 点単位で集約する。欠けたワードも 0 で埋め、GPU と同じ順番で返す。
      const wordCount = Math.ceil(totalCount / 32);
      const data = await this.repository!.query(
        `WITH __matching_words AS (` +
          `SELECT rowid // 32 AS __word_index__, ` +
          `bit_or(1::UINTEGER << ((rowid % 32)::UINTEGER)) AS __flags__ ` +
          `FROM parquet_data ${whereClause} GROUP BY rowid // 32) ` +
          `SELECT COALESCE(__matching_words.__flags__, 0::UINTEGER) AS __flags__ ` +
          `FROM range(${wordCount}) AS __words(__word_index__) ` +
          `LEFT JOIN __matching_words USING (__word_index__) ORDER BY __words.__word_index__`
      );
      if (!data) {
        return null;
      }

      // 行ごとの JS 変換はせず、Arrow の u32 列を使う。複数チャンクの場合だけ連結する。
      // CPU ホバーにも同じ連続配列を渡し、GPU 転送では byteOffset と byteLength を保持する。
      const flags = data.columnData.get('__flags__')!.toArray();
      if (!(flags instanceof Uint32Array) || flags.length !== wordCount) {
        throw new Error('Visibility query must return one u32 value per 32 points');
      }

      this.visibilityFlags = this.whereConditions.length === 0 ? new Uint32Array(0) : flags;

      return { flags, totalCount };
    } catch (e) {
      if (this.onError) {
        this.onError(
          createError('QUERY_FAILED', 'Failed to load visibility flags', {
            cause: e instanceof Error ? e : undefined,
          })
        );
      }
      return null;
    }
  }

  /**
   * カスタムSQLクエリを実行する
   * @param query SQLクエリ
   * @returns クエリ結果のParquetData
   */
  async executeQuery(query: string | { toString: () => string }): Promise<ParquetData | undefined> {
    return this.repository!.query(query);
  }

  /**
   * 設定オプションを更新する
   * @param options 更新する設定オプション
   * @returns 変更の種類を示すオブジェクト
   */
  async updateOptions(options: Partial<DataLayerOptions>): Promise<DataLayerUpdateResult> {
    let needsFullReload = options.reloadPoints === true;
    let needsVisibilityUpdate = false;
    let gpuFilterColumnsChanged = false;

    // 同じ SQL 式がサイズの参照テーブルを使う場合も、明示的な再取得では分布を更新する。
    if (options.reloadPoints === true) {
      this.sizeDistributionCache = null;
      this.sizeDistributionRevision++;
    }

    if (options.sizeSql !== undefined && options.sizeSql !== this.sizeSql) {
      this.sizeSql = options.sizeSql;
      this.sizeDistributionCache = null;
      this.sizeDistributionRevision++;
      needsFullReload = true;
    }
    if (options.colorSql !== undefined && options.colorSql !== this.colorSql) {
      this.colorSql = options.colorSql;
      needsFullReload = true;
    }
    if (options.whereConditions !== undefined) {
      const oldConditions = JSON.stringify(this.whereConditions);
      const newConditions = JSON.stringify(options.whereConditions);
      if (oldConditions !== newConditions) {
        this.whereConditions = options.whereConditions;
        // WHERE条件変更時はフルリロードではなくビジビリティ更新のみ
        needsVisibilityUpdate = true;
      }
    }
    if (options.gpuFilterColumns !== undefined) {
      const capped = this.capGpuFilterColumns(options.gpuFilterColumns);
      // この更新が gpuFilterColumns を上書きするため、構築時に保留した警告は破棄する。
      // （未 initialize の状態でこれが呼ばれても、後続の flush で古い設定の警告が
      //   二重発火しないようにする。現在の設定に対する警告は下で即時発火する。）
      this.pendingConfigWarning = null;
      // 構築後の更新では consumer が on('error') を登録済みなので即時発火してよい
      if (capped.warning && this.onError) {
        this.onError(capped.warning);
      }
      const oldColumns = this.gpuFilterColumns.join(',');
      const newColumns = capped.columns.join(',');
      if (oldColumns !== newColumns) {
        this.gpuFilterColumns = capped.columns;
        gpuFilterColumnsChanged = true;
      }
    }
    if (options.onDataChanged !== undefined) {
      this.onDataChanged = options.onDataChanged;
    }
    if (options.onVisibilityChanged !== undefined) {
      this.onVisibilityChanged = options.onVisibilityChanged;
    }

    if (needsFullReload && this.onDataChanged) {
      await this.onDataChanged();
    } else if (needsVisibilityUpdate && this.onVisibilityChanged) {
      await this.onVisibilityChanged();
    }

    return {
      allPointsChanged: needsFullReload,
      visibilityChanged: needsVisibilityUpdate,
      gpuFilterColumnsChanged,
    };
  }

  /**
   * GPUフィルターレンジを更新する（findNearestPointで使用）
   * スライダー変更時にO(1)で呼び出される
   */
  setGpuFilterRanges(ranges: readonly PointFilterRange[]): void {
    // 描画と同じく、同一列の最後の指定を f32 の境界で比較する。
    const columns = new Map<number, PointFilterRange>();
    for (const range of ranges) {
      columns.set(range.columnIndex, {
        ...range,
        min: Math.fround(range.min),
        max: Math.fround(range.max),
      });
    }
    this.gpuFilterRanges = [...columns.values()];
  }

  /** 固定座標と四分木を再利用し、LOD 前の矩形内一致点を取得する。 */
  findPointsInBounds(bounds: BrushBounds, limit: number): PointPosition[] {
    return this.spatialIndex
      .findInBounds(
        bounds,
        limit,
        this.visibilityFlags,
        this.filterColumnData,
        this.gpuFilterRanges
      )
      .map((id) => ({ id, x: this.pointsCache.xArr[id], y: this.pointsCache.yArr[id] }));
  }

  /** 通常点の LOD とは独立して、フィルターに一致する選択点を描画側に渡す。 */
  forEachSelectedPoint(
    { ids, flags }: SelectionMask,
    visit: (x: number, y: number, size: number, argb: number, fade: number) => void
  ): void {
    const { xArr, yArr } = this.pointsCache;
    const emit = (id: number) => {
      const fade = pointFilterFade(
        id,
        this.visibilityFlags,
        this.filterColumnData,
        this.gpuFilterRanges
      );
      if (fade !== null) visit(xArr[id], yArr[id], this.pointSizes[id], this.pointColors[id], fade);
    };
    if (ids) {
      for (const id of ids) emit(id);
      return;
    }
    // ブラシや大量選択では ID 配列を展開せず、各ワードの立っているビットだけを辿る。
    for (let i = 0; i < flags.length; i++) {
      for (let bits = flags[i]; bits; bits &= bits - 1) {
        emit(i * 32 + 31 - Math.clz32(bits & -bits));
      }
    }
  }

  /**
   * 指定位置に当たるフィルター一致点から、選択点を優先して最寄りの ID を返す。
   * 判定は座標とビット列だけで行い、点の属性が必要になったときだけ別途 DuckDB を引く。
   * @param thresholdPixels 小さい点にも確保する最小の判定半径（描画バッファーのピクセル数）
   */
  findNearestPointId(
    screenX: number,
    screenY: number,
    canvasWidth: number,
    canvasHeight: number,
    zoom: number,
    panX: number,
    panY: number,
    aspectRatio: number,
    thresholdPixels: number = 10,
    pointSizeScale: number = 1,
    selection?: SelectionMask | null,
    draw?: PointPickState
  ): number | null {
    if (!this.spatialIndex.isBuilt()) {
      return null;
    }

    const view = { width: canvasWidth, height: canvasHeight, zoom, panX, panY };
    const point = unprojectPoint(view, screenX, screenY, aspectRatio);
    if (!point) return null;
    const viewport = worldBounds(view, aspectRatio);

    const pixelToWorld = (2 * aspectRatio) / (canvasWidth * zoom);
    const minimumRadius = thresholdPixels * pixelToWorld;
    const style = draw?.style;
    const pointAlpha = draw?.pointAlpha ?? 1;
    // GPU の点半径と同じサイズ倍率・ズーム補正を使う。小さい点には従来の余白を残す。
    const sizeToWorld = pointSizeScale * Math.pow(zoom, 0.3) * pixelToWorld;
    const search = (selectedOnly: boolean, addition = 0, outline = 0) => {
      const useOriginalAlpha = !selectedOnly || !style?.highlightSelected;
      const maxRadius = this.maxPointSize * sizeToWorld + addition + outline;
      const threshold = Math.max(minimumRadius, maxRadius);
      return this.spatialIndex.findNearest(
        point.x,
        point.y,
        threshold * threshold,
        this.visibilityFlags,
        this.filterColumnData,
        this.gpuFilterRanges,
        (index, distanceSq) => {
          const word = index >>> 5;
          const mask = 1 << (index & 31);
          if (selection && Boolean(selection.flags[word] & mask) !== selectedOnly) return false;
          // 最大サイズは枝の探索範囲にだけ使い、各候補は自分の半径で判定する。
          const size = this.pointSizes[index];
          const fill = pointFillRadius(size, sizeToWorld, addition);
          const radius = fill + (size > 0 ? outline : 0);
          if (!fill || distanceSq >= Math.max(minimumRadius, radius) ** 2) return false;

          // GPU の余白とクリック用の最小半径は表示範囲に含めない。四隅でも円が重なる点だけを残す。
          const x = this.pointsCache.xArr[index];
          const y = this.pointsCache.yArr[index];
          if (distSqToBounds(viewport, x, y) >= radius * radius) return false;

          if (useOriginalAlpha && this.pointColors[index] >>> 24 === 0) return false;
          // Canvas の選択点には GPU の描画リストも LOD も適用しない。
          if (selectedOnly) return true;
          if ((selection || draw?.forceSelectionActive) && style?.unselectedAlpha === 0) {
            if (!draw?.hoverFlags || !(draw.hoverFlags[word] & mask)) return false;
          }
          const filter = draw?.filter;
          if (!filter) return true;
          const { bounds, lodThreshold, cutoff } = filter;
          return (
            Math.fround(x) >= Math.fround(bounds.minX) &&
            Math.fround(x) <= Math.fround(bounds.maxX) &&
            Math.fround(y) >= Math.fround(bounds.minY) &&
            Math.fround(y) <= Math.fround(bounds.maxY) &&
            passesLod(index, size, lodThreshold, cutoff)
          );
        },
        selectedOnly ? selection?.ids : undefined
      );
    };

    // 非選択点の距離で枝刈りすると、その奥に重なる選択点を見落とす。先に選択点だけで探す。
    if (selection) {
      const { visible, addition, outline } = selectionAppearance(style, pointAlpha);
      if (visible) {
        const hit = search(true, addition * pixelToWorld, outline * pixelToWorld);
        if (hit !== null) return hit;
      }
    }
    return pointAlpha > 0 ? search(false) : null;
  }

  async findNearestPoint(
    screenX: number,
    screenY: number,
    canvasWidth: number,
    canvasHeight: number,
    zoom: number,
    panX: number,
    panY: number,
    aspectRatio: number,
    thresholdPixels: number = 10,
    pointSizeScale: number = 1
  ): Promise<Record<string, any> | null> {
    const nearestRowid = this.findNearestPointId(
      screenX,
      screenY,
      canvasWidth,
      canvasHeight,
      zoom,
      panX,
      panY,
      aspectRatio,
      thresholdPixels,
      pointSizeScale
    );
    if (nearestRowid == null) {
      return null;
    }

    return this.findPointById(nearestRowid);
  }

  /**
   * データレイヤーが初期化されているかチェックする
   * @returns 初期化されていればtrue
   */
  isInitialized(): boolean {
    return this.repository !== null;
  }

  /**
   * rowidでポイントを検索する
   * @param pointId 検索するポイントのrowid
   * @returns 見つかった場合はポイントデータ、そうでない場合はnull
   */
  async findPointById(pointId: number): Promise<PointAttributes | null> {
    return (await this.findPointsByIds([pointId]))[0] ?? null;
  }

  /** 現在の色・サイズの式を使い、少数点の属性をひとつのクエリで取得する。 */
  async findPointsByIds(pointIds: readonly number[]): Promise<PointAttributes[]> {
    const ids = [...new Set(pointIds)];
    if (ids.some((id) => !Number.isSafeInteger(id) || id < 0)) {
      throw new RangeError('Point IDs must be non-negative safe integers.');
    }
    if (ids.length === 0) return [];
    if (!this.repository) throw new Error('Point data has not been initialized.');
    const data = await this.repository.query(
      `SELECT *, (${this.sizeSql}) AS __size__, (${this.colorSql}) AS __color__, rowid AS __point_id__
         FROM parquet_data WHERE rowid IN (${ids.join(',')})`
    );
    const rows: PointAttributes[] = [];
    for (let i = 0; i < data.rowCount; i++) {
      const row: PointAttributes = {
        __point_id__: Number(data.columnData.get('__point_id__')!.get(i)),
        __size__: data.columnData.get('__size__')!.get(i),
        __color__: data.columnData.get('__color__')!.get(i),
      };
      for (const column of data.columns) {
        // 元データに同名の列があっても、描画用メタデータを上書きしない。
        if (column !== '__point_id__' && column !== '__size__' && column !== '__color__') {
          row[column] = data.columnData.get(column)!.get(i);
        }
      }
      rows.push(row);
    }
    return rows;
  }

  /**
   * リソースをクリーンアップする
   */
  async destroy(): Promise<void> {
    this.spatialIndex.destroy();
    this.pointPacker.clear();
    this.sizeDistributionCache = null;
    this.sizeDistributionRevision++;
    this.pointsCache = { xArr: new Float64Array(0), yArr: new Float64Array(0), length: 0 };
    this.pointSizes = new Float32Array(0);
    this.pointColors = new Uint32Array(0);
    this.maxPointSize = 0;
    if (this.repository) {
      await this.repository.close();
      this.repository = null;
    }
  }
}
