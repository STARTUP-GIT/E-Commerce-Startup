import Forbidden from '../forbidden';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Access Denied',
  robots: { index: false, follow: false },
};

export default function ForbiddenPage() {
  return <Forbidden />;
}
