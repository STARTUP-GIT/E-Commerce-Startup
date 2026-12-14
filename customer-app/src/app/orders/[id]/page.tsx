import { OrderDetailPage } from '@/features/orders/ui/OrderDetailPage';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Order Details',
  robots: { index: false, follow: false },
};

interface OrderPageProps {
  params: Promise<{ id: string }>;
}

export default async function OrderPage({ params }: OrderPageProps) {
  const resolvedParams = await params;
  return (
    <main className="py-6 bg-zinc-950/20 min-h-[calc(100dvh-64px)]">
      <OrderDetailPage orderId={resolvedParams.id} />
    </main>
  );
}
