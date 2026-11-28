import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Resident Sign in',
  robots: { index: false, follow: false },
};

export default function ResidentLoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
