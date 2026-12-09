import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AppProvider } from '@/lib/app';

export const metadata: Metadata = {
  title: 'Matside',
  description: 'Rostering, time and attendance for shift-based teams',
  manifest: (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/manifest.webmanifest',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#15171c' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-AU">
      <body>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
