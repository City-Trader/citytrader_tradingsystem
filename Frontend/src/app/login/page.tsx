'use client';

import React, { useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { getAccessToken } from '@/lib/api';

export default function LoginPage() {
  const { user, loading, login, logout, refreshUser } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0E14] text-slate-300">
        Checking session...
      </div>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <div className="rounded-2xl border border-slate-800 bg-[#121826] p-6 shadow-xl">
        <div className="mb-6 flex items-center justify-between">
          <h1 className="text-xl font-bold text-white">City Trader Auth</h1>
          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-400">
            MOCK / DEV
          </span>
        </div>

        {user ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
              ✅ Logged in as <strong>{user.email}</strong>
            </div>

            <div className="space-y-1 text-xs text-slate-400">
              <p>Access Token (in memory):</p>
              <code className="block truncate rounded bg-slate-900 p-2 text-sky-400">
                {getAccessToken() ?? 'None'}
              </code>
            </div>

            <div className="space-y-1 text-xs text-slate-400">
              <p>Profile from <code>GET /auth/me</code>:</p>
              <pre className="max-h-60 overflow-auto rounded bg-slate-900 p-3 text-[11px] text-slate-200">
                {JSON.stringify(user, null, 2)}
              </pre>
            </div>

            <div className="flex gap-2">
              <button
                onClick={refreshUser}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-800 py-2 text-sm font-medium text-white hover:bg-slate-700"
              >
                Re-fetch /auth/me
              </button>
              <button
                onClick={logout}
                className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-medium text-white hover:bg-red-500"
              >
                Logout
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1 block text-sm text-slate-300">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-sm text-slate-300">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-sky-600 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}