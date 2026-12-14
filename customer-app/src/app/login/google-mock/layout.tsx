import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

export const metadata: Metadata = {
  title: 'Google OAuth Simulator',
  robots: { index: false, follow: false },
};

export default function GoogleMockLayout({ children }: { children: React.ReactNode }) {
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.ALLOW_UNVERIFIED_GOOGLE !== 'true'
  ) {
    notFound();
  }
  return children;
}
