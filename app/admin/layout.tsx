import type { Metadata } from 'next';
import { AdminShell } from '@/components/admin/AdminShell';

export const metadata: Metadata = {
  title: 'Admin Console',
  robots: { index: false, follow: false },
};

/**
 * Every `/admin/*` page (and, on the admin host, every rewritten path) shares
 * one client shell: the admin sign-in gate, permissions, sidebar, top bar and
 * phone bottom nav. Pages render inside it only for a verified admin session.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
