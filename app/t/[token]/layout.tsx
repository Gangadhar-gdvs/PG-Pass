import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'My Rent & Receipts',
  robots: { index: false, follow: false },
};

export default function TokenLayout({ children }: { children: React.ReactNode }) {
  return children;
}
