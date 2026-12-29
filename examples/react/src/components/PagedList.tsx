import type { ReactNode } from 'react';
import { usePagination } from '@mantine/hooks';

const PAGE_SIZE = 20;

interface PagedListProps {
  count: number;
  hideSinglePage?: boolean;
  children: (pageIndex: number, pageSize: number) => ReactNode;
}

/** 一覧の操作は 1 始まり、配列の切り出しと DuckDB の問い合わせは 0 始まりに統一する。 */
export function PagedList({ count, hideSinglePage, children }: PagedListProps) {
  const total = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const { active, setPage } = usePagination({ total });
  // データ差し替えで件数が減った場合も、表示と次の操作は存在する最終ページを基準にする。
  const page = Math.min(active, total);

  return (
    <div className="flex flex-col gap-2">
      <div className="max-h-48 overflow-y-auto border border-zinc-200 rounded bg-white">
        {children(page - 1, PAGE_SIZE)}
      </div>
      {(!hideSinglePage || total > 1) && (
        <div className="flex items-center justify-between text-xs">
          <button
            onClick={() => setPage(page - 1)}
            disabled={page === 1}
            className="px-2 py-1 bg-zinc-100 rounded hover:bg-zinc-200 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Prev
          </button>
          <span className="text-zinc-500">
            {page} / {total}
          </span>
          <button
            onClick={() => setPage(page + 1)}
            disabled={page === total}
            className="px-2 py-1 bg-zinc-100 rounded hover:bg-zinc-200 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
