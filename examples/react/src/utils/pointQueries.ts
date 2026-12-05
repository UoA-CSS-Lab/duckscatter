import type { ScatterPlot } from '@uoa-css-lab/duckscatter';

// 公開日（YYYYMMDD）を UNIX 秒へ変換し、範囲の取得と GPU フィルターで同じ式を使う。
export const PUBLISH_TIME_SQL = "epoch(strptime(CAST(publish_date AS VARCHAR), '%Y%m%d'))";

export interface PointListItem {
  id: number;
  x: number;
  y: number;
  headlineText: string | null;
  publishDate: number | null;
}

export interface DataSummary {
  pointCount: number;
  timeRange: { min: number; max: number } | null;
  hasHeadlineText: boolean;
  hasClusterId: boolean;
}

/** 読み込んだ列と、公開日フィルターに使える日付範囲を取得する。 */
export async function readDataSummary(runQuery: ScatterPlot['runQuery']): Promise<DataSummary> {
  const schema = await runQuery('DESCRIBE parquet_data');
  const columnNames = schema?.columnData.get('column_name');
  if (!schema || !columnNames) {
    throw new Error('Failed to read the Parquet schema.');
  }
  const columns = new Set<string>();
  for (let i = 0; i < schema.rowCount; i++) {
    columns.add(String(columnNames.get(i)));
  }

  const hasPublishDate = columns.has('publish_date');
  const timeColumns = hasPublishDate
    ? `MIN(${PUBLISH_TIME_SQL}) AS min_time, MAX(${PUBLISH_TIME_SQL}) AS max_time`
    : 'NULL AS min_time, NULL AS max_time';
  const result = await runQuery(`SELECT COUNT(*) AS count, ${timeColumns} FROM parquet_data`);
  if (!result || result.rowCount === 0) {
    throw new Error('Failed to read the Parquet summary.');
  }

  // Arrow の列は配列添字ではなく get() で読む。NULL を epoch の 0 秒に変換しない。
  const pointCount = Number(result?.columnData.get('count')?.get(0) ?? 0);
  const min = result?.columnData.get('min_time')?.get(0);
  const max = result?.columnData.get('max_time')?.get(0);
  const timeRange =
    min != null && max != null && Number.isFinite(Number(min)) && Number.isFinite(Number(max))
      ? { min: Number(min), max: Number(max) }
      : null;

  return {
    pointCount,
    timeRange,
    hasHeadlineText: columns.has('headline_text'),
    hasClusterId: columns.has('cluster_id'),
  };
}

/** 一覧は行 ID 順でページを取得し、存在しない属性は空欄にする。 */
export async function readPointPage(
  runQuery: ScatterPlot['runQuery'],
  page: number,
  pageSize: number
): Promise<PointListItem[]> {
  const offset = page * pageSize;
  const result = await runQuery(
    `SELECT rowid AS __point_id__, * FROM parquet_data ORDER BY rowid LIMIT ${pageSize} OFFSET ${offset}`
  );
  if (!result || result.rowCount === 0) return [];

  const idCol = result.columnData.get('__point_id__');
  const xCol = result.columnData.get('x');
  const yCol = result.columnData.get('y');
  const headlineCol = result.columnData.get('headline_text');
  const dateCol = result.columnData.get('publish_date');

  const points: PointListItem[] = [];
  for (let i = 0; i < result.rowCount; i++) {
    points.push({
      id: Number(idCol?.get(i)),
      x: Number(xCol?.get(i)),
      y: Number(yCol?.get(i)),
      // 存在しない属性列は、一覧で空欄として扱う。
      headlineText: headlineCol?.get(i) ?? null,
      publishDate: dateCol?.get(i) ?? null,
    });
  }
  return points;
}
