'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

interface ToastContextValue {
  showToast: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((nextMessage: string) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setMessage(nextMessage);
    setVisible(true);
    timerRef.current = setTimeout(() => {
      setVisible(false);
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className={`fixed bottom-7 left-1/2 z-[200] max-w-[calc(100vw-36px)] -translate-x-1/2 rounded-[10px] px-[18px] py-[13px] text-center text-[0.88rem] font-medium shadow-[0_6px_40px_rgba(0,0,0,0.2)] transition-all duration-200 pointer-events-none ${
          visible
            ? 'translate-y-0 opacity-100'
            : 'translate-y-3.5 opacity-0'
        }`}
        style={{
          background: 'var(--text)',
          color: 'var(--bg)',
        }}
      >
        {message}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
