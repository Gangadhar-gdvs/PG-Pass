import { AdminPgDetailView } from '@/components/admin/AdminPgDetailView';

/** `/admin/pgs/[ownerId]` (or `/pgs/[ownerId]` on the admin host). */
export default async function AdminPgDetailPage({ params }: { params: Promise<{ ownerId: string }> }) {
  const { ownerId } = await params;
  return <AdminPgDetailView ownerId={ownerId} />;
}
