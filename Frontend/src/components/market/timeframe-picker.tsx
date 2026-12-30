'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Star } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { FRAME_LABELS, GOLD_FRAMES, type GoldFrame } from '@/lib/constants';
import css from './GoldDashboard.module.css';

const STORAGE_KEY = 'city-trader-fav-frames';
const DEFAULT_FAVS: readonly GoldFrame[] = ['M5', 'M15', 'H1', 'H4', 'D1'];
const VALID_SET = new Set<string>(GOLD_FRAMES);

const FRAME_GROUPS: ReadonlyArray<{ label: string; frames: readonly GoldFrame[] }> = [
  { label: 'Minutes', frames: ['M1', 'M5', 'M15', 'M30'] },
  { label: 'Hours', frames: ['H1', 'H4'] },
  { label: 'Days', frames: ['D1'] },
];

const listeners = new Set<() => void>();

function emitChange() {
  for (const fn of listeners) fn();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) listener();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}

function getSnapshotRaw(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function getServerSnapshotRaw(): string {
  return '';
}

function parseFavorites(raw: string): GoldFrame[] {
  if (!raw) return [...DEFAULT_FAVS];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_FAVS];
    const unique = GOLD_FRAMES.filter((f) => parsed.includes(f) && VALID_SET.has(f));
    return unique.length > 0 ? unique : [...DEFAULT_FAVS];
  } catch {
    return [...DEFAULT_FAVS];
  }
}

function saveFavorites(next: GoldFrame[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota/privacy restrictions
  }
  emitChange();
}

export interface TimeframePickerProps {
  timeframe: GoldFrame;
  onTimeframe: (frame: GoldFrame) => void;
  inactive?: boolean;
}

export function TimeframePicker({ timeframe, onTimeframe, inactive = false }: TimeframePickerProps) {
  const [open, setOpen] = useState(false);
  const rawFavs = useSyncExternalStore(subscribe, getSnapshotRaw, getServerSnapshotRaw);
  const favorites = useMemo(() => parseFavorites(rawFavs), [rawFavs]);

  // Show favorited timeframes in canonical order, plus the active frame if not favorited.
  const visibleFrames = useMemo(() => {
    const set = new Set<GoldFrame>(favorites);
    set.add(timeframe);
    return GOLD_FRAMES.filter((f) => set.has(f));
  }, [favorites, timeframe]);

  const toggleFavorite = (frame: GoldFrame) => {
    const isFav = favorites.includes(frame);
    if (isFav) {
      if (favorites.length <= 1) return; // Always keep at least one favorite.
      saveFavorites(favorites.filter((f) => f !== frame));
    } else {
      const next = GOLD_FRAMES.filter((f) => f === frame || favorites.includes(f));
      saveFavorites(next);
    }
  };

  return (
    <>
      <div className={css.frames}>
        {visibleFrames.map((tf) => (
          <button
            type="button"
            key={tf}
            aria-pressed={!inactive && tf === timeframe}
            onClick={() => onTimeframe(tf)}
          >
            {FRAME_LABELS[tf]}
          </button>
        ))}

        <button
          type="button"
          aria-label="Chart interval and favorites"
          title="Chart interval & favorites"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          style={{ paddingInline: 6 }}
        >
          <ChevronDown size={14} />
        </button>
      </div>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Chart interval"
      >
        <div className="flex flex-col gap-4">
          {FRAME_GROUPS.map((group) => (
            <div key={group.label} className="flex flex-col gap-2">
              <div
                className="text-[0.72rem] font-semibold uppercase tracking-[0.06em]"
                style={{ color: 'var(--muted)' }}
              >
                {group.label}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {group.frames.map((tf) => {
                  const selected = tf === timeframe;
                  const starred = favorites.includes(tf);
                  return (
                    <div
                      key={tf}
                      className="flex items-center overflow-hidden rounded-[9px] border"
                      style={{
                        borderColor: selected ? 'var(--gold)' : 'var(--border)',
                        background: selected ? 'var(--gold-bg)' : 'var(--field)',
                      }}
                    >
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          onTimeframe(tf);
                          setOpen(false);
                        }}
                        className="flex-1 border-0 bg-transparent px-2.5 py-2 text-center text-[0.86rem] font-semibold"
                        style={{ color: selected ? 'var(--gold)' : 'var(--text)' }}
                      >
                        {FRAME_LABELS[tf]}
                      </button>
                      <button
                        type="button"
                        aria-label={
                          starred
                            ? `Remove ${FRAME_LABELS[tf]} from favorites`
                            : `Add ${FRAME_LABELS[tf]} to favorites`
                        }
                        aria-pressed={starred}
                        title={
                          starred
                            ? favorites.length <= 1
                              ? 'Keep at least one favorite'
                              : 'Remove from favorites'
                            : 'Add to favorites'
                        }
                        disabled={starred && favorites.length <= 1}
                        onClick={() => toggleFavorite(tf)}
                        className="grid h-full w-8 shrink-0 place-items-center border-0 border-l bg-transparent disabled:opacity-40"
                        style={{
                          borderColor: 'var(--border)',
                          color: starred ? 'var(--gold)' : 'var(--muted)',
                        }}
                      >
                        <Star size={14} fill={starred ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          <p className="m-0 text-[0.79rem] leading-[1.45]" style={{ color: 'var(--muted)' }}>
            Star your preferred timeframes to pin them on the chart toolbar. Only the 7 XAUUSD
            timeframes provided by the backend are available here.
          </p>
        </div>
      </Dialog>
    </>
  );
}
