import { WishlistPage } from '@/features/wishlist/ui/WishlistPage';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'My Wishlist',
  robots: { index: false, follow: false },
};

export default function WishlistRoute() {
  return (
    <main className="py-6 bg-zinc-950/20 min-h-[calc(100dvh-64px)]">
      <WishlistPage />
    </main>
  );
}
