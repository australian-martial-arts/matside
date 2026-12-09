import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AppProvider } from '@/lib/app';
import { PwaRegister } from '@/components/Pwa';

const bp = process.env.NEXT_PUBLIC_BASE_PATH || '';

export const metadata: Metadata = {
  title: 'Matside',
  description: 'Rosters, clocking in, leave and team chat',
  manifest: `${bp}/manifest.webmanifest`,
  applicationName: 'Matside',
  appleWebApp: { capable: true, title: 'Matside', statusBarStyle: 'black-translucent' },
  icons: { icon: [{ url: `${bp}/favicon-32.png`, sizes: '32x32' }, { url: `${bp}/icon.svg`, type: 'image/svg+xml' }], apple: `${bp}/apple-touch-icon.png` },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#1B2230' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-AU">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Barlow+Semi+Condensed:wght@500;600;700&family=Source+Sans+3:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <AppProvider>{children}</AppProvider>
        <PwaRegister />
      </body>
    </html>
  );
}
