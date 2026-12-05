import * as duckdb from '@duckdb/duckdb-wasm';

/** データベース未初期化エラーメッセージ */
const ERROR_DB_NOT_INITIALIZED = 'Database not initialized. Call initialize() first.';

/**
 * Parquetデータの構造を表すインターフェース
 */
export interface ParquetData {
  /** カラム名の配列 */
  columns: string[];
  /** カラム名からArrowベクター（型付き配列または値）へのマップ */
  columnData: Map<string, any>;
  /** 行数 */
  rowCount: number;
}

/**
 * DuckDB-WASMを使用してParquetファイルを読み込み、クエリを実行するクラス
 */
export class ParquetReader {
  private db: duckdb.AsyncDuckDB | null = null;
  private conn: duckdb.AsyncDuckDBConnection | null = null;

  /**
   * DuckDB-WASMを初期化する
   */
  async initialize(): Promise<void> {
    const JSDELIVR_BUNDLES = duckdb.getJsDelivrBundles();
    const bundle = await duckdb.selectBundle(JSDELIVR_BUNDLES);

    const workerUrl = URL.createObjectURL(
      new Blob([`importScripts("${bundle.mainWorker}");`], { type: 'text/javascript' })
    );

    try {
      // ホバー時の個々の問い合わせを出力しないようにする。
      this.db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(workerUrl));
      await this.db.instantiate(bundle.mainModule, bundle.pthreadWorker);
      this.conn = await this.db.connect();
    } finally {
      URL.revokeObjectURL(workerUrl);
    }
  }

  /**
   * URLからParquetファイルを読み込み、テーブルを作成する
   * @param url Parquetファイルのurl
   */
  async loadParquetFromUrl(url: string): Promise<void> {
    if (!this.conn) {
      throw new Error(ERROR_DB_NOT_INITIALIZED);
    }

    const response = await fetch(url);
    const arrayBuffer = await response.arrayBuffer();
    await this.loadParquetFromBuffer(arrayBuffer);
  }

  /**
   * ArrayBufferからParquetデータを読み込み、テーブルを作成する
   * @param buffer Parquetファイルのバイナリデータ
   */
  async loadParquetFromBuffer(buffer: ArrayBuffer): Promise<void> {
    if (!this.conn) {
      throw new Error(ERROR_DB_NOT_INITIALIZED);
    }

    const uint8Array = new Uint8Array(buffer);
    await this.db!.registerFileBuffer('temp.parquet', uint8Array);
    await this.conn.query(
      `CREATE OR REPLACE TABLE parquet_data AS SELECT * FROM read_parquet('temp.parquet')`
    );
    await this.db!.dropFile('temp.parquet');
  }

  /**
   * SQLクエリを実行し、結果を返す
   * @param query SQL 文字列、または SQL を返す toString() を持つオブジェクト
   * @returns クエリ結果のParquetData
   */
  async query(query: string | { toString(): string }): Promise<ParquetData> {
    if (!this.conn) {
      throw new Error(ERROR_DB_NOT_INITIALIZED);
    }

    const result = await this.conn.query(query.toString());

    const columns = result.schema.fields.map((field) => field.name);
    const columnData = new Map<string, any>();

    for (let j = 0; j < result.numCols; j++) {
      const column = result.getChildAt(j);
      const columnName = columns[j];
      columnData.set(columnName, column);
    }

    return {
      columns,
      columnData,
      rowCount: result.numRows,
    };
  }

  /**
   * GeoJSONデータをテーブルとして読み込む
   * @param geojson GeoJSON FeatureCollectionオブジェクト
   */
  async loadGeoJson(geojson: any): Promise<void> {
    if (!this.conn) {
      throw new Error(ERROR_DB_NOT_INITIALIZED);
    }

    const features = geojson.features;
    if (features.length === 0) return;

    const values = features.map((f: any) => {
      const coords = f.geometry?.coordinates || [0, 0];
      const props = f.properties || {};
      return { x: coords[0], y: coords[1], ...props };
    });

    await this.db!.registerFileText('label_data.json', JSON.stringify(values));
    await this.conn.query(
      `CREATE OR REPLACE TABLE label_data AS SELECT * FROM read_json_auto('label_data.json')`
    );
    await this.db!.dropFile('label_data.json');
  }

  /**
   * データベース接続を取得する
   * @returns DuckDBの接続オブジェクト
   */
  getConnection(): duckdb.AsyncDuckDBConnection {
    if (!this.conn) {
      throw new Error(ERROR_DB_NOT_INITIALIZED);
    }
    return this.conn;
  }

  /**
   * データベース接続を閉じてリソースを解放する
   */
  async close(): Promise<void> {
    const { conn, db } = this;
    this.conn = null;
    this.db = null;
    try {
      await conn?.close();
    } finally {
      await db?.terminate();
    }
  }
}

/**
 * ParquetReaderインスタンスを作成し、初期化して返す
 * @returns 初期化済みのParquetReaderインスタンス
 */
export async function createParquetReader(): Promise<ParquetReader> {
  const reader = new ParquetReader();
  try {
    await reader.initialize();
    return reader;
  } catch (error) {
    // 初期化途中で失敗した場合にも、取得済みのワーカーを解放する。
    try {
      await reader.close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'DuckDB initialization and cleanup failed', {
        cause: cleanupError,
      });
    }
    throw error;
  }
}
