import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Support Chat',
  robots: { index: false, follow: false },
};

export default function SupportChatLayout({ children }: { children: React.ReactNode }) {
  return children;
}
