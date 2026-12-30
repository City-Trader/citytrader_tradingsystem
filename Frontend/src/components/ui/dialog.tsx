'use client';

import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * Accessible native modal <dialog> matching CityTrader-Preview.html.
 * Uses useId() and closes cleanly on Next.js 16 <Activity> hide.
 */
export function Dialog({ open, onClose, title, children, className }: DialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Next.js 16 Activity cleanup: ensure native dialog closes when route becomes hidden.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (event.target === dialog) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={handleBackdropClick}
      className={`m-auto max-h-[88dvh] w-[432px] max-w-[calc(100vw-28px)] overflow-auto rounded-[18px] border p-0 shadow-[0_25px_90px_rgba(0,0,0,0.34)] backdrop:backdrop-blur-[4px] ${className ?? ''}`}
      style={{
        background: 'var(--surface)',
        borderColor: 'var(--border)',
        color: 'var(--text)',
      }}
    >
      <div
        className="sticky top-0 z-[3] flex items-center justify-between gap-3 border-b py-[14px] pr-[15px] pl-[23px] max-[570px]:py-[11px] max-[570px]:pr-[12px] max-[570px]:pl-[17px]"
        style={{
          background: 'var(--surface)',
          borderColor: 'var(--border)',
        }}
      >
        <h2
          id={titleId}
          className="m-0 text-[1.06rem] font-semibold tracking-[-0.025em]"
        >
          {title}
        </h2>
        <button
          type="button"
          className="ct-icon-btn"
          aria-label="Close"
          onClick={onClose}
        >
          <X size={20} strokeWidth={1.9} />
        </button>
      </div>
      <div className="flex flex-col gap-3 px-[23px] pt-[18px] pb-[23px] max-[570px]:p-4">
        {children}
      </div>
    </dialog>
  );
}
