import { CustomOrderPage } from '@/features/custom-orders/ui/CustomOrderPage';

export const metadata = {
  title: 'Custom Manufacturing Requests',
  description: 'Submit custom 3D printing and manufacturing designs to verify quotations and track bespoke production.',
  robots: { index: false, follow: false },
};

export default function CustomOrdersRoutePage() {
  return <CustomOrderPage />;
}
