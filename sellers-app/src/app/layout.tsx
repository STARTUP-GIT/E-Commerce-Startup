import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import SessionProvider from '@/lib/providers/SessionProvider';
import ReactQueryProvider from '@/lib/providers/ReactQueryProvider';
import { ToastContainer } from '@/shared/components/ToastContainer';
import { ComingSoonDialog } from '@/components/ui/ComingSoonDialog';
import { PremiumDialogContainer } from '@/components/ui/PremiumDialogContainer';
import { GuidelineAcceptanceModal } from '@/components/ui/GuidelineAcceptanceModal';
import { OfflineBanner } from '@/components/ui/OfflineBanner';
import { SellerChatSocketProvider } from '@/features/support-chat/context/SellerChatSocketContext';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
};

const SELLER_SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ||
  process.env.NEXTAUTH_URL ||
  'https://sellers.atlasbasket.com'
).replace(/\/+$/, '');

export const metadata: Metadata = {
  metadataBase: new URL(SELLER_SITE_URL),
  title: {
    default: 'AtlasBasket Seller Portal',
    template: '%s | AtlasBasket Seller Portal',
  },
  description: 'Manage your shop, products, orders, and sales on AtlasBasket.',
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: '/images/logo.png',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`dark bg-background text-foreground ${inter.variable}`}>
      <body className="min-h-screen bg-background text-foreground antialiased selection:bg-purple-500/20 selection:text-purple-300">
        <SessionProvider>
          <OfflineBanner />
          <ReactQueryProvider>
            <SellerChatSocketProvider>
              {children}
            </SellerChatSocketProvider>
            <ToastContainer />
            <ComingSoonDialog />
            <PremiumDialogContainer />
            <GuidelineAcceptanceModal />
          </ReactQueryProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
