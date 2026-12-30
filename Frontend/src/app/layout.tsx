import type { Metadata } from 'next';
import { Geist } from 'next/font/google';
import { AppProviders } from '@/components/providers/app-providers';
import { THEME_STORAGE_KEY } from '@/lib/constants';
import './globals.css';

const geist = Geist({
  variable: '--font-geist',
  subsets: ['latin'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'City Trader · XAUUSD',
  description: 'XAUUSD (Gold vs US Dollar) market chart, DEMO-only EA trading workspace, positions, P&L calendar, and analytics.',
};

// Synchronizes html.dark, data-theme, color-scheme, and theme-color before first paint (no flash).
// Reads only the UI theme key — never touches auth tokens or secrets.
const THEME_INIT_SCRIPT = `(function(){try{var k='${THEME_STORAGE_KEY}';var t=localStorage.getItem(k)==='light'?'light':'dark';var r=document.documentElement;r.classList.toggle('dark',t==='dark');r.dataset.theme=t;r.style.colorScheme=t;var m=document.querySelector('meta[name="theme-color"]');if(m)m.content=t==='dark'?'#0b0d11':'#f3f5f8';}catch(e){var r=document.documentElement;r.classList.add('dark');r.dataset.theme='dark';r.style.colorScheme='dark';}})();`;

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      className={`${geist.variable} dark`}
      data-theme="dark"
      suppressHydrationWarning
    >
      <head>
        <meta name="theme-color" content="#0b0d11" />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
