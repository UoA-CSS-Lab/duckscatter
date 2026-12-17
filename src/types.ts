import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';

/**
 * duckscatterライブラリの型定義
 */
export type LabelFilterLambda = (properties: Record<string, any>) => boolean;
export type PointHoverCallback = (data: Record<string, any> | null) => void;

/** プログラムによるホバー制御用のラベル識別子 */
export interface LabelIdentifier {
  /** テキストでラベルを識別 */
  text?: string;
  /** クラスター番号でラベルを識別 */
  cluster?: number;
}

/** ラベルがホバーされた時に発火するコールバック */
export type LabelHoverCallback = (label: Label | null) => void;

export interface Color4f {
  r: number; // 0-1
  g: number; // 0-1
  b: number; // 0-1
  a: number; // 0-1
}

export interface HoverOutlineOptions {
  /** ホバーアウトラインを有効化（デフォルト: true） */
  enabled?: boolean;
  /** アウトラインの線色（デフォルト: 白） */
  color?: string;
  /** アウトラインの線幅（ピクセル単位、デフォルト: 2） */
  width?: number;
  minimumHoverSize?: number;
  outlinedPointAddition?: number;
}

export interface Label {
  /** 表示するラベルテキスト */
  text: string;
  /** データ空間でのX座標 */
  x: number;
  /** データ空間でのY座標 */
  y: number;
  /** オプションのラベルプロパティ */
  cluster?: number;
  count?: number;
  /** 元のGeoJSONフィーチャーのプロパティ */
  properties?: Record<string, any>;
}

/**
 * データクエリ用のWHERE条件フィルター
 */

/** 数値比較演算子 */
export type NumericOperator = '>=' | '>' | '<=' | '<';

/** 文字列比較演算子 */
export type StringOperator = 'contains' | 'equals' | 'startsWith' | 'endsWith';

/** 数値フィルター条件 */
export interface NumericFilter {
  type: 'numeric';
  column: string;
  operator: NumericOperator;
  value: number;
}

/** 文字列フィルター条件 */
export interface StringFilter {
  type: 'string';
  column: string;
  operator: StringOperator;
  value: string;
}

/** 生SQLフィルター条件 */
export interface RawSqlFilter {
  type: 'raw';
  sql: string;
}

/** すべてのWHERE条件の共用体型 */
export type WhereCondition = NumericFilter | StringFilter | RawSqlFilter;

/** GPUフィルター条件 (range + optional soft-edge fade) */
export interface GpuWhereCondition {
  /** フィルター対象のカラム名 (gpuFilterColumnsで指定した名前) */
  column: string;
  /** 最小値 (指定しない場合は -Infinity) */
  min?: number;
  /** 最大値 (指定しない場合は +Infinity) */
  max?: number;
  /**
   * 範囲端では 'hidden' なら透明に、'grayed' なら grayedPointColor の RGBA に補間する。
   * 範囲 [min,max] のハードカットはそのまま、その端から内側へ width 分だけ
   * フェードする。colorSql 再評価を伴わず GPU uniform 更新のみで毎フレーム安価
   * に変化させられる（このフィルタ自体と同じコスト構造）。per-point 値は
   * gpuFilterColumns 経由で既に GPU 常駐のため新規データアップロードは起きない。
   * 無限端（min/max 省略側）は自動的にフェード無効。
   */
  fade?: {
    /** 端のランプ幅（column と同じ単位, > 0）。0 以下でフェード無効 */
    width: number;
    /** どの端をフェードするか（既定 'both'） */
    edges?: 'both' | 'min' | 'max';
  };
}

/** フィルターされたポイントの表示モード */
export type FilteredPointDisplayMode = 'hidden' | 'grayed';

/** GPU 常駐 selection mask を brush 操作で更新するときの合成モード */
export type SelectionBrushMode = 'replace' | 'add' | 'subtract' | 'toggle';

/**
 * brush の対象集合。
 * - 'filtered-data'（既定）: 現在の whereConditions / gpuWhereConditions を通過した点のみ選択
 * - 'all-data': フィルタ状態に関係なく全点を選択対象にする
 */
export type SelectionBrushTarget = 'all-data' | 'filtered-data';

/** データ空間での矩形 brush 範囲（順序は任意で、内部で min/max に正規化される） */
export interface BrushBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** キャンバス画面座標（物理ピクセル）での矩形 brush 範囲（順序は任意） */
export interface ScreenBrushRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 散布図内の点 ID と、固定されたデータ空間の座標。 */
export interface PointPosition {
  id: number;
  x: number;
  y: number;
}

/** 元の属性と、現在の描画式で計算した属性。内部 ID は元データの ID 列と区別する。 */
export interface PointAttributes extends Record<string, unknown> {
  __point_id__: number;
  __size__: unknown;
  __color__: unknown;
}

/** 画面内一致点の上限付き検索結果。LOD とカードの配置結果は含まない。 */
export interface ViewportPointQueryResult {
  /** 上限以下の場合の全候補。上限超過時と準備中は空配列。順序は保証しない。 */
  points: PointPosition[];
  /** 一致点が上限を超えたか。超過後の正確な件数は数えない。 */
  limitExceeded: boolean;
  /** 初期化済みで、点データ・フィルターの更新中ではないか。 */
  ready: boolean;
}

/** DOM 側が固定座標を投影するための表示状態。幅と高さは物理ピクセル。 */
export interface ScatterPlotView {
  width: number;
  height: number;
  zoom: number;
  panX: number;
  panY: number;
}

/** 自動移動の終点。座標は project() と同じデータ空間で指定する。 */
export interface FlyToOptions {
  x: number;
  y: number;
  /** 到着時の倍率。省略するとパンのみ。 */
  zoom?: number;
  /** 移動時間（ミリ秒）。既定は 800。0 なら同期的に移動する。 */
  duration?: number;
  /** 画面中央からのずれ。描画バッファーのピクセル単位で右・下が正。 */
  offset?: { x: number; y: number };
}

/** 横方向の縮尺と、目盛りに使える座標距離・線長の組。 */
export interface ScatterPlotScale {
  /** データ座標の 1 単位に対応する CSS px 数。 */
  pixelsPerUnit: number;
  /** 縮尺バーが表すデータ座標上の距離。 */
  distance: number;
  /** 縮尺バーの長さ（CSS px）。 */
  length: number;
}

/** 画面内一致点の検索・属性キャッシュを無効化する通知。 */
export interface PointDataChangeEvent {
  /** 並行して開始された更新がひとつでも完了していなければ true。 */
  pending: boolean;
  /** 点の属性を再取得する必要がある更新か。フィルターだけの変更では false。 */
  attributesChanged: boolean;
}

/** brush 操作のオプション */
export interface BrushOptions {
  /** 合成モード（既定 'replace'） */
  mode?: SelectionBrushMode;
  /** 対象集合（既定 'filtered-data'） */
  target?: SelectionBrushTarget;
}

/** selection mask の描画スタイル */
export interface SelectionStyle {
  /** 強調時の塗り色。既定は各点の元の RGB を不透明に描く。null で色の上書きを解除する。 */
  selectedColor?: Color4f | null;
  /** selection 有効時の非選択ポイント alpha 係数（0.0-1.0、既定 0.25） */
  unselectedAlpha?: number;
  /** 強調時にズーム補正後の半径に加える描画バッファーのピクセル数（既定 3、0 で拡大なし）。 */
  selectedSizeAddition?: number;
  /** 選択点の外周に描く輪郭の色（RGBA 各 0〜1、既定は白）。 */
  selectedOutlineColor?: Color4f;
  /** 輪郭の太さ（描画バッファーのピクセル数、既定は 0 で無効）。ズームで変化しない。 */
  selectedOutlineWidth?: number;
  /**
   * 選択点の塗りとサイズを変更するか（既定 true）。輪郭はこの設定に関係なく描く。
   * 輪郭だけを付ける場合は false にし、unselectedAlpha を 1 にする。
   */
  highlightSelected?: boolean;
}

/** update() が実際に通った処理経路 */
export type ScatterPlotUpdatePath =
  /** SQL 式の変更または reloadPoints により、DuckDB で全点の描画属性を再生成した */
  | 'duckdb-all-points'
  /** whereConditions の変更、または全点再読込に伴い DuckDB で visibility bitmap を更新した */
  | 'duckdb-visibility-flags'
  /** gpuFilterColumns の変更により DuckDB にフィルター列を問い合わせた */
  | 'duckdb-filter-columns'
  /** gpuFilterColumns の変更により GPU filter column buffer を再アップロードした */
  | 'gpu-filter-columns-buffer'
  /** gpuWhereConditions/filteredPointDisplayMode の変更により GPU filter uniforms を更新した */
  | 'gpu-filter-uniforms'
  /** GPU 描画オプションや目標描画時間の変更により render/compute uniforms を更新した */
  | 'gpu-render-uniforms'
  /** ラベルレイヤーの設定またはデータを更新した */
  | 'label-layer'
  /** 入力設定またはコールバックを更新した */
  | 'interaction-callbacks';

/** update() の直近実行で使われた CPU/DuckDB/GPU 更新経路 */
export interface ScatterPlotUpdatePlan {
  /** 実行された処理経路。重複なし、概ねコストが高い順。 */
  paths: ScatterPlotUpdatePath[];
  /** DuckDB query により x/y/size/color の GPU 用 point buffer を再構築した */
  duckdbAllPointsReload: boolean;
  /** DuckDB query により whereConditions 用 visibility bitmap を更新した */
  duckdbVisibilityReload: boolean;
  /** GPU filter column buffer を再アップロードした */
  gpuFilterColumnUpload: boolean;
  /** GPU filter 条件または filtered point 表示モードの uniform を更新した */
  gpuFilterUniformUpdate: boolean;
  /** background/alpha/size scale/LOD などの GPU uniform を更新した */
  gpuRenderUniformUpdate: boolean;
  /** ラベルレイヤーを更新した */
  labelLayerUpdate: boolean;
  /** 入力設定またはコールバックを更新した */
  interactionUpdate: boolean;
}

export interface DataOptions {
  /** ポイントサイズ用のSQL式（例: "LOG(favorite_count + 1) * 2 + 2"） */
  sizeSql?: string;
  /** ポイントカラー用のSQL式（ARGB 32bit整数、例: "0xFF0000FF"） */
  colorSql?: string;
  /**
   * update() 時に、同じ SQL 式のまま全点の描画属性を再取得する。
   * 色・サイズの参照テーブルを更新した場合に使う。行集合・rowid・座標は固定する。
   */
  reloadPoints?: boolean;
  /** データをフィルタリングするWHERE条件（ANDのみ） */
  whereConditions?: WhereCondition[];
  /**
   * GPUでフィルタリングするカラム名 (最大4つ)。超過分は無視され CONFIG_WARNING が発火する。
   * 初期設定での警告は `initialize()` 時に発火するため、observe するには `initialize()` より前に
   * `on('error', ...)` を登録すること（構築後の `update()` での警告は即時発火）。
   */
  gpuFilterColumns?: string[];
  /** GPU側で実行するフィルター条件 */
  gpuWhereConditions?: GpuWhereCondition[];
  /** フィルターされたポイントの表示モード（デフォルト: 'hidden'） */
  filteredPointDisplayMode?: FilteredPointDisplayMode;
}

export interface GpuOptions {
  /** 自動 LOD を有効にする（既定 true）。false では表示範囲とフィルターを保ったまま間引きを止める。 */
  lodEnabled?: boolean;
  /** 自動 LOD の目標 GPU 処理時間 (ms、既定 1000 / 60)。絞り込みと点描画を含み、CPU ラベル描画は含まない。 */
  targetRenderTimeMs?: number;
  /** 背景色（デフォルト: 透明な黒） */
  backgroundColor?: Color4f;
  /** 'grayed' で表示するフィルター不一致点の色。既定は RGBA (0.6, 0.6, 0.6, 0.35)。 */
  grayedPointColor?: Color4f;
  /** グローバル透明度 (0.0-1.0, デフォルト: 1.0) */
  pointAlpha?: number;
  /** グローバルサイズスケール (デフォルト: 1.0) */
  pointSizeScale?: number;
  /** selection mask の描画スタイル */
  selection?: SelectionStyle;
  /** 受動層（dim/gray）のオーバードロークランプ */
  recededClamp?: RecededClampOptions;
}

/** 受動層（dim/gray）オーバードロークランプの設定（密集してもオーバードローで不透明化させない） */
export interface RecededClampOptions {
  /** クランプ有効か */
  enabled: boolean;
  /** 受動層の累積 alpha 上限（0-1, 既定 0.5） */
  maxAlpha?: number;
  /** 受動とみなす予約色 [r,g,b]（0-255）。投稿フィルタ非該当の gray 等。省略で dim のみ受動 */
  recededColor?: [number, number, number] | null;
}

export interface LabelOptions {
  /** ラベルGeoJSONデータを取得するURL（初期化時に自動ロード） */
  url?: string;
  /** ローカルのGeoJSONファイル（FileまたはArrayBuffer） */
  file?: File | ArrayBuffer;
  /** ラベルのフォントサイズ（ピクセル単位、デフォルト: 12） */
  fontSize?: number;
  /** ラベルの表示フィルター。update() では undefined は据え置き、null は解除。 */
  filterLambda?: LabelFilterLambda | null;
  /**
   * filterLambda が false の「非マッチ」ラベルの不透明度（0-1）。指定すると非マッチラベルを
   * グレー化せず元のクラスタ色のまま opacity を下げて描画する（dim-only）。未指定はグレー表示。
   */
  unmatchedLabelOpacity?: number;
  /**
   * 描画するラベルの最大数（クラスタサイズの大きい順に上位 N 件のみ描画）。俯瞰時に大量の
   * ラベルを描いてメインスレッドが重くなるのを防ぐ。未指定は既定値（150）。
   */
  maxRendered?: number;
  /** ラベルがクリックされた時に発火するコールバック（第2引数にクリックの MouseEvent を渡す） */
  onClick?: (label: Label, event: MouseEvent) => void;
  /** ポイントホバーアウトラインの外観オプション */
  hoverOutlineOptions?: HoverOutlineOptions;
  /**
   * プロパティに基づいてラベルを「ミュート（グレー）」表示するか制御する関数。true を返すと
   * そのラベルはクラスタ色でなくグレー（mutedLabelColor）で描かれる。filterLambda の dim と
   * 直交し、両方該当するラベルはグレー色を unmatchedLabelOpacity の不透明度で描く。
   */
  mutedLambda?: LabelFilterLambda;
  /** ミュート時のストローク色 [r, g, b]（0-255）。未指定は [102, 102, 102]（中立グレー）。 */
  mutedLabelColor?: [number, number, number];
  /**
   * ミュート（mutedLambda=true）ラベルの不透明度（0-1、未指定は 0.4）。塗り・縁取りの alpha に
   * 適用する。filterLambda の dim 中（非選択）はさらに unmatchedLabelOpacity 以下に抑える。
   */
  mutedLabelOpacity?: number;
  /**
   * ミュートラベルの見た目（bold / 塗り色 / 縁取り色・幅）。未指定は 1.21 互換の flat 表示
   * （非 bold・mutedLabelColor のグレー塗り・縁取り無し）。詳細は MutedLabelStyle 参照。
   * update() では undefined＝据え置き、null＝既定の flat へ明示的に戻す（実行時に outlined を解除可能）。
   */
  mutedLabelStyle?: MutedLabelStyle | null;
}

/**
 * ミュート（mutedLambda=true）ラベルの見た目。未指定は 1.21 互換の flat（非 bold・mutedLabelColor
 * のグレー塗り・縁取り無し）。active と書体を揃えたいとき outlined に指定する。いずれもドロップ
 * シャドウは付かない（目立ち要因のため非公開）。不透明度は mutedLabelOpacity を共用する。
 */
export interface MutedLabelStyle {
  /** 太字にするか（既定 false）。active ラベルと書体を揃えたいとき true */
  bold?: boolean;
  /** 文字塗りの色 [r, g, b]（0-255、未指定は mutedLabelColor）。outlined では薄めのグレー推奨 */
  fillColor?: [number, number, number];
  /** 縁取り色 [r, g, b]（0-255）。未指定 / null で縁取り無し。塗りよりやや濃いグレー推奨 */
  strokeColor?: [number, number, number] | null;
  /** 縁取り幅 px（既定 2、strokeColor 指定時のみ有効） */
  strokeWidth?: number;
}

export interface InteractionOptions {
  /** ホイールの移動量に応じてポインター位置を中心にズームする（既定 false）。 */
  wheelZoom?: boolean;
  /** 主ボタンのドラッグでパンする（既定 false）。 */
  dragPan?: boolean;
  /** ポイントがホバーされた時に発火するコールバック */
  onPointHover?: PointHoverCallback;
  /** ラベルがホバーされた時に発火するコールバック */
  onLabelHover?: LabelHoverCallback;
}

export interface ScatterPlotOptions {
  /** レンダリング先のCanvas要素 */
  canvas: HTMLCanvasElement;
  /** 構築時に false を指定すると WebGPU の初期化と点群描画を省く。DuckDB は通常どおり動く（既定: true）。 */
  enableWebGPU?: boolean;
  /** Parquetデータを取得するURL */
  dataUrl?: string;
  /** ローカルのParquetファイル（FileまたはArrayBuffer） */
  dataFile?: File | ArrayBuffer;
  /** データレイヤーオプション */
  data: DataOptions;
  /** GPUレンダリングオプション */
  gpu?: GpuOptions;
  /** ラベルレイヤーオプション */
  labels?: LabelOptions;
  /** 入力操作とコールバックの設定 */
  interaction?: InteractionOptions;
  /** DB接続・データロード後に呼ばれるコールバック（ALTER TABLE等のSQL操作用） */
  onDatabaseReady?: (conn: AsyncDuckDBConnection) => Promise<void>;
}

/** GPU 時刻による計測、またはキュー完了までの粗い推定。 */
export type GpuTimingSource = 'timestamp-query' | 'queue';

/** フレームの負荷指標と、自動 LOD の目標時間・保持率を返す診断用統計。 */
export interface FrameStats {
  /** 診断用の CPU・FPS・描画件数計測が有効か。自動 LOD の時間計測は常時動作する。 */
  enabled: boolean;
  /** 自動再描画を含む GPU 描画処理の呼び出し間隔から算出した平滑化 FPS。表示 FPS ではない。 */
  fps: number;
  /** 直近フレームでフィルタ compute が走ったか。表示条件変更や自動 LOD 再調整時に true。 */
  computeRan: boolean;
  /** 直近に compute へ処理を要求した点数。GPU の実行成功を保証する値ではない。idle でも保持する。 */
  processedCount: number;
  /** LOD 後の GPU 一致リストの件数。選択点の除外前で、Canvas の描画数は別途加算しない。 */
  drawnCount: number;
  /** 描画件数を正常に読み戻せたか。未計測・失敗を実測の 0 件と区別する。 */
  drawnCountStatus: 'pending' | 'ready' | 'error';
  /** 総点数（parquet 行数） */
  totalPointCount: number;
  /** 自動 LOD が有効か。無効時は lodKeepRatio が常に 1 になる。 */
  lodEnabled: boolean;
  /** 自動 LOD の目標処理時間 (ms)。達成を保証する上限ではない。 */
  targetRenderTimeMs: number;
  /** 現在の LOD 保持率。実際の描画件数は表示範囲やフィルターにも依存する。 */
  lodKeepRatio: number;
  /** 直近の絞り込み＋描画の計測時間 (ms)。未取得は null。 */
  renderTimeMs: number | null;
  /** GPU 時刻による実測か、キュー完了までの粗い推定か。未取得は null。 */
  renderTimeSource: GpuTimingSource | null;
  /** render() の CPU エンコード時間 (ms, 直近フレーム) */
  cpuEncodeMs: number;
  /** compute が走ったフレームの計測時間 (ms、sticky)。フィルタ全点走査込み。方式は renderTimeSource。 */
  gpuComputeMs: number;
  /** 描画のみのフレームの計測時間 (ms、sticky)。自動 LOD の調整には使わない。 */
  gpuIdleMs: number;
  /** アプリが保持する GPU バッファ・テクスチャの要求確保量。ブラウザ・ドライバの管理領域は含まない。 */
  gpuAllocatedBytes: number;
  /** 現在のズーム倍率 */
  zoom: number;
}

/**
 * エラーハンドリング型
 */

/** エラー重大度レベル */
export type ErrorSeverity = 'fatal' | 'error' | 'warning';

/** エラーカテゴリ */
export type ErrorCategory = 'webgpu' | 'data' | 'label' | 'query';

/** すべての可能なエラーのエラーコード */
export type ErrorCode =
  | 'WEBGPU_NOT_SUPPORTED'
  | 'GPU_ADAPTER_NOT_AVAILABLE'
  | 'GPU_DEVICE_FAILED'
  | 'GPU_DEVICE_LOST'
  | 'GPU_UNCAPTURED_ERROR'
  | 'GPU_SHADER_FAILED'
  | 'GPU_PIPELINE_FAILED'
  | 'GPU_READBACK_FAILED'
  | 'GPU_QUEUE_FAILED'
  | 'WEBGPU_CONTEXT_FAILED'
  | 'DATA_LAYER_NOT_INITIALIZED'
  | 'PARQUET_LOAD_FAILED'
  | 'QUERY_FAILED'
  | 'LABEL_FETCH_FAILED'
  | 'CONFIG_WARNING';

/** エラーイベントペイロード */
export interface ScatterPlotError {
  /** プログラムによるハンドリング用のエラーコード */
  code: ErrorCode;
  /** エラーカテゴリ */
  category: ErrorCategory;
  /** エラー重大度 */
  severity: ErrorSeverity;
  /** 人が読めるエラーメッセージ */
  message: string;
  /** 利用可能な場合、元のエラーオブジェクト */
  cause?: Error;
  /** 追加のコンテキスト情報 */
  context?: Record<string, unknown>;
  /** エラーが発生したタイムスタンプ */
  timestamp: number;
}

/** ScatterPlot EventEmitter用のイベントマップ */
export interface ScatterPlotEventMap {
  error: ScatterPlotError;
  /** 標準操作が自動移動を止めた直後、視点を変える前に通知する。 */
  interactionstart:
    { type: 'wheelZoom'; event: WheelEvent } | { type: 'dragPan'; event: MouseEvent };
  /** 主ボタンでクリックした点。複数の点に当たる場合はホバーと同じく選択点を優先する。 */
  pointclick: { pointId: number; event: MouseEvent };
  /** パン・ズーム・キャンバスサイズが変わった直後。描画ごとには発火しない。 */
  viewchange: ScatterPlotView;
  /** 点データ・フィルターの更新開始時と完了時。任意 SQL の実行では発火しない。 */
  pointdatachange: PointDataChangeEvent;
  /** 非同期のリソース解放を待つ前に発火する。 */
  destroy: undefined;
}
