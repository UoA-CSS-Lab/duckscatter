import { useMemo, useRef } from 'react';
import { clamp, useIsomorphicEffect, useMousePosition, useViewportSize } from '@mantine/hooks';
import { useScatterPlotHover } from '../context/ScatterPlotContext';
import { formatPublishDate } from '../utils/formatPublishDate';

/** 空の説明や型の異なる値を、そのまま本文として表示しない。 */
function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function HoverInfoDisplay({ hovered }: { hovered: boolean }) {
  const { hoveredLabel, hoveredPoint } = useScatterPlotHover();
  const cardRef = useRef<HTMLDivElement>(null);
  // 固定配置なのでキャンバス内の相対座標ではなく、画面上の座標を使う。
  const { x, y } = useMousePosition();
  const viewport = useViewportSize();

  const content = useMemo(() => {
    const label = hoveredLabel;
    if (label) {
      return {
        title: label.text,
        description:
          readText(label.properties?.cluster_description) ?? readText(label.properties?.summary),
        publishedDate: null,
        count: typeof label.count === 'number' && Number.isFinite(label.count) ? label.count : null,
      };
    }

    const point = hoveredPoint;
    if (!point) return null;
    const headline = readText(point.headline_text);
    const publishedDate = point.publish_date == null ? null : formatPublishDate(point.publish_date);
    if (!headline && !publishedDate) return null;
    // 点の見出しと日付だけを表示し、内部の描画属性や補助的な見出しは出さない。
    return {
      title: headline,
      description: null,
      publishedDate,
      count: null,
    };
  }, [hoveredLabel, hoveredPoint]);

  useIsomorphicEffect(() => {
    const card = cardRef.current;
    if (!card || !viewport.width || !viewport.height) return;
    const { width, height } = card.getBoundingClientRect();
    const margin = 12;
    const gap = 16;
    // 右端・下端ではカーソルの反対側へ置き、カード全体を画面内に収める。
    const left = x + gap + width <= viewport.width - margin ? x + gap : x - gap - width;
    const top = y + gap + height <= viewport.height - margin ? y + gap : y - gap - height;
    card.style.left = `${clamp(left, margin, viewport.width - width - margin)}px`;
    card.style.top = `${clamp(top, margin, viewport.height - height - margin)}px`;
  }, [content, hovered, x, y, viewport]);

  if (!content || !hovered) return null;

  return (
    <div
      ref={cardRef}
      role="tooltip"
      className="fixed z-50 pointer-events-none w-80 max-w-[calc(100vw-24px)] max-h-[calc(100vh-24px)] overflow-hidden rounded border border-zinc-300 bg-white p-3 text-sm text-zinc-800 shadow-md"
    >
      {content.title && <h3 className="break-words font-medium leading-5">{content.title}</h3>}
      {content.description && (
        <p className="mt-2 whitespace-pre-line break-words text-xs leading-5 text-zinc-600">
          {content.description}
        </p>
      )}
      {(content.publishedDate || content.count !== null) && (
        <div className="mt-2 text-xs text-zinc-500 tabular-nums">
          {content.publishedDate && <time>{content.publishedDate}</time>}
          {content.count !== null && <span>{content.count.toLocaleString('ja-JP')} 件</span>}
        </div>
      )}
    </div>
  );
}
