import { OrderHistoryPage } from '@/features/orders/ui/OrderHistoryPage';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'My Orders',
  robots: { index: false, follow: false },
};

export default function OrdersRoute() {
  return (
    <main className="py-6 bg-zinc-950/20 min-h-[calc(100dvh-64px)]">
      <OrderHistoryPage />
    </main>
  );
}
