'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Search, Star } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import {
  DISPLAY_FRAME_META,
  DISPLAY_TIMEFRAMES,
  TIMEFRAME_GROUPS,
  type DisplayTimeframe,
} from '@/lib/timeframes';
import css from './GoldDashboard.module.css';

const STORAGE_KEY = 'city-trader-fav-frames-v2';
const DEFAULT_FAVS: readonly DisplayTimeframe[] = ['M5', 'M15', 'H1', 'H4', 'D1'];
const VALID_SET = new Set<string>(DISPLAY_TIMEFRAMES);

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
    return localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem('city-trader-fav-frames') ?? '';
  } catch {
    return '';
  }
}

function getServerSnapshotRaw(): string {
  return '';
}

function parseFavorites(raw: string): DisplayTimeframe[] {
  if (!raw) return [...DEFAULT_FAVS];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_FAVS];
    const unique = DISPLAY_TIMEFRAMES.filter((f) => parsed.includes(f) && VALID_SET.has(f));
    return unique.length > 0 ? unique : [...DEFAULT_FAVS];
  } catch {
    return [...DEFAULT_FAVS];
  }
}

function saveFavorites(next: DisplayTimeframe[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota/privacy restrictions
  }
  emitChange();
}

export interface TimeframePickerProps {
  timeframe: DisplayTimeframe;
  onTimeframe: (frame: DisplayTimeframe) => void;
  inactive?: boolean;
}

export function TimeframePicker({
  timeframe,
  onTimeframe,
  inactive = false,
}: TimeframePickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rawFavs = useSyncExternalStore(subscribe, getSnapshotRaw, getServerSnapshotRaw);
  const favorites = useMemo(() => parseFavorites(rawFavs), [rawFavs]);

  // Show favorited timeframes in canonical order, plus the active frame if not favorited.
  const visibleFrames = useMemo(() => {
    const set = new Set<DisplayTimeframe>(favorites);
    set.add(timeframe);
    return DISPLAY_TIMEFRAMES.filter((f) => set.has(f));
  }, [favorites, timeframe]);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return TIMEFRAME_GROUPS;
    return TIMEFRAME_GROUPS.map((group) => ({
      ...group,
      frames: group.frames.filter((tf) => {
        const meta = DISPLAY_FRAME_META[tf];
        return (
          meta.label.toLowerCase().includes(normalizedQuery) ||
          meta.id.toLowerCase().includes(normalizedQuery) ||
          group.label.toLowerCase().includes(normalizedQuery)
        );
      }),
    })).filter((g) => g.frames.length > 0);
  }, [normalizedQuery]);

  const toggleFavorite = (frame: DisplayTimeframe) => {
    const isFav = favorites.includes(frame);
    if (isFav) {
      if (favorites.length <= 1) return; // Always keep at least one favorite.
      saveFavorites(favorites.filter((f) => f !== frame));
    } else {
      const next = DISPLAY_TIMEFRAMES.filter((f) => f === frame || favorites.includes(f));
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
            {DISPLAY_FRAME_META[tf].label}
          </button>
        ))}

        <button
          type="button"
          aria-label="Chart interval and favorites"
          title="Chart interval & favorites"
          aria-expanded={open}
          onClick={() => {
            setQuery('');
            setOpen(true);
          }}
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
          <div
            className="flex h-10 items-center gap-2 rounded-[10px] border px-3"
            style={{ background: 'var(--field)', borderColor: 'var(--border)' }}
          >
            <Search size={15} style={{ color: 'var(--muted)', flexShrink: 0 }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search: 5m, 2h, 1D, 1W, 12M"
              aria-label="Search chart interval"
              className="w-full border-0 bg-transparent text-[0.86rem] outline-none"
              style={{ color: 'var(--text)' }}
            />
          </div>

          {filteredGroups.length === 0 ? (
            <p className="m-0 py-4 text-center text-[0.84rem]" style={{ color: 'var(--muted)' }}>
              No matching timeframe.
            </p>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.id} className="flex flex-col gap-2">
                <div
                  className="text-[0.72rem] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: 'var(--muted)' }}
                >
                  {group.label}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {group.frames.map((tf) => {
                    const meta = DISPLAY_FRAME_META[tf];
                    const selected = !inactive && tf === timeframe;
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
                          title={
                            tf === 'MN1' || tf === 'MN3' || tf === 'MN6' || tf === 'MN12'
                              ? `${meta.label} (1833–present historical open dataset)`
                              : meta.derived
                                ? `${meta.label} (aggregated from real ${meta.baseFrame} broker candles)`
                                : `${meta.label} (native broker candles)`
                          }
                        >
                          {meta.label}
                        </button>
                        <button
                          type="button"
                          aria-label={
                            starred
                              ? `Remove ${meta.label} from favorites`
                              : `Add ${meta.label} to favorites`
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
            ))
          )}

          <p className="m-0 text-[0.78rem] leading-[1.45]" style={{ color: 'var(--muted)' }}>
            Star timeframes to pin them on the toolbar. 1M–12M automatically load the full
            1833–present history (World Bank CC BY 4.0 &amp; Timothy Green). 1m–1W use real broker
            OHLC candles. Seconds, tick, and range bars are not simulated.
          </p>
        </div>
      </Dialog>
    </>
  );
}
