'use client';

import { useTheme } from '@/components/providers/theme-provider';
import { AccountInfoCard } from '@/components/settings/account-info-card';
import { ActiveSessionsCard } from '@/components/settings/active-sessions-card';
import { ChangePasswordCard } from '@/components/settings/change-password-card';
import { ProfileCard } from '@/components/settings/profile-card';
import { SegmentedControl } from '@/components/ui/segmented-control';
import type { ThemeMode } from '@/lib/constants';

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="flex flex-col gap-[var(--space)]">
      <div className="grid grid-cols-[minmax(0,1fr)_var(--rail)] gap-[var(--space)] max-[960px]:grid-cols-1">
        <div className="flex flex-col gap-[var(--space)]">
          <ProfileCard />
          <ChangePasswordCard />
        </div>

        <div className="flex flex-col gap-[var(--space)]">
          <section className="ct-card" aria-labelledby="settings-appearance-heading">
            <div className="ct-card-head">
              <h2 id="settings-appearance-heading">Appearance</h2>
            </div>
            <div className="flex flex-col gap-4 p-[var(--inset)]">
              <p className="m-0 text-[0.86rem] leading-[1.55]" style={{ color: 'var(--muted)' }}>
                Choose your preferred workspace theme. Dark mode is the default and persists across
                reloads.
              </p>
              <SegmentedControl<ThemeMode>
                ariaLabel="Color theme"
                value={theme}
                onChange={setTheme}
                items={[
                  { value: 'dark', label: 'Dark' },
                  { value: 'light', label: 'Light' },
                ]}
              />
            </div>
          </section>

          <AccountInfoCard />
        </div>
      </div>

      <ActiveSessionsCard />
    </div>
  );
}
