'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';

export function Pager({
  total,
  page,
  pageSize,
  onPageChange,
}: {
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
}) {
  const totalPages = Math.ceil(total / pageSize);
  if (totalPages <= 1) return null;

  const start = page * pageSize + 1;
  const end = Math.min(total, (page + 1) * pageSize);

  return (
    <div
      className="flex items-center justify-end gap-[10px] border-t px-[var(--inset)] py-[14px] text-[0.81rem]"
      style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
    >
      <span>
        {start}–{end} of {total}
      </span>
      <button
        type="button"
        aria-label="Previous page"
        disabled={page <= 0}
        onClick={() => onPageChange(page - 1)}
        className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-[9px] border"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <ChevronLeft size={17} />
      </button>
      <button
        type="button"
        aria-label="Next page"
        disabled={page + 1 >= totalPages}
        onClick={() => onPageChange(page + 1)}
        className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-[9px] border"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <ChevronRight size={17} />
      </button>
    </div>
  );
}
