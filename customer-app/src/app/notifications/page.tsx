import { NotificationPage } from '@/features/notifications/ui/NotificationPage';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Notifications',
  robots: { index: false, follow: false },
};

export default function NotificationsRoute() {
  return (
    <main className="bg-zinc-950/20 min-h-[calc(100dvh-64px)] flex flex-col justify-between">
      <NotificationPage />
    </main>
  );
}
