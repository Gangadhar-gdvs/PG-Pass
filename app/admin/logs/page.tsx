'use client';

import React, { useState } from 'react';
import { RefreshCw, Globe, Zap } from 'lucide-react';
import { useAsyncData } from '@/hooks/useAsyncData';
import { apiGet } from '@/lib/client/api';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dropdown } from '@/components/ui/dropdown';
import { Drawer } from '@/components/ui/drawer';
import { EmptyState } from '@/components/ui/empty-state';
import { ListSkeleton } from '@/components/ui/skeletons';
import { LoadError } from '@/components/ui/load-error';
import { PageHeader, KeyValue } from '@/components/ui/dashboard-kit';
import { IconBubble } from '@/components/brand/Icon3D';
import { useAdmin, AdminGate, AdminNoAccess } from '@/components/admin/AdminContext';
import type { SystemLog } from '@/components/admin/adminTypes';

/** `/admin/logs` — system & error logs (code, stack, route, requestId). */
export default function AdminLogsPage() {
  return (
    <AdminGate permission={ADMIN_PERMISSIONS.LOGS_VIEW} what="system logs">
      <SystemLogs />
    </AdminGate>
  );
}

function SystemLogs() {
  const { setNavCount } = useAdmin();
  const [logFilter, setLogFilter] = useState<string>('all');
  const [selectedLogForDetails, setSelectedLogForDetails] = useState<SystemLog | null>(null);
  const { data, loading, error, denied, reload } = useAsyncData(async () => {
    const res = await apiGet<{ logs?: SystemLog[] }>(`/api/admin/logs?level=${encodeURIComponent(logFilter)}&limit=100`);
    const logs = res.logs || [];
    // Only a view that includes errors can tell the error count (a "warnings
    // only" filter must not zero the badge).
    if (logFilter === 'all' || logFilter === 'error') {
      setNavCount('logs', logs.filter((l) => l.level === 'error').length);
    }
    return logs;
  }, [logFilter]);

  if (denied) return <AdminNoAccess what="system logs" permission={ADMIN_PERMISSIONS.LOGS_VIEW} />;
  const systemLogs = data || [];

  return (
    <>
      <PageHeader
        icon="alert"
        tint="rose"
        title="System"
        highlight="Error Logs"
        subtitle="Real-time technical errors, Firebase auth exceptions, and server diagnostics."
        actions={
          <>
            <Dropdown
              aria-label="Filter logs by level"
              value={logFilter}
              onChange={(v) => setLogFilter(v)}
              containerClassName="w-44"
              options={[
                { value: 'all', label: 'All Levels' },
                { value: 'error', label: 'Errors Only' },
                { value: 'warn', label: 'Warnings Only' },
                { value: 'info', label: 'Info Only' },
              ]}
            />
            <Button size="md" variant="outline" onClick={reload} loading={loading}>
              <RefreshCw className="h-4 w-4" />
              <span>Refresh</span>
            </Button>
          </>
        }
      />

      {loading && systemLogs.length === 0 ? (
        <ListSkeleton rows={5} />
      ) : error && !data ? (
        <LoadError title="Couldn't load system logs" message={error} onRetry={reload} />
      ) : systemLogs.length === 0 ? (
        <div className="app-card">
          <EmptyState
            icon3d="check"
            title="No System Errors Detected"
            description="All cloud services, authentications, and APIs are operating normally."
          />
        </div>
      ) : (
        <div className="app-card divide-y divide-line px-3 sm:px-5">
          {systemLogs.map((log) => {
            const isError = log.level === 'error';
            const isWarn = log.level === 'warn';
            return (
              <div key={log.id} className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <IconBubble icon={isError || isWarn ? 'alert' : 'doc'} tint={isError ? 'rose' : isWarn ? 'peach' : 'sky'} size={42} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <Badge variant={isError ? 'danger' : isWarn ? 'pending' : 'cyan'} dot className="capitalize">
                        {log.level}
                      </Badge>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-2">
                        {log.source === 'client' ? (
                          <>
                            <Globe className="h-3.5 w-3.5 text-info" aria-hidden="true" /> Client
                          </>
                        ) : (
                          <>
                            <Zap className="h-3.5 w-3.5 text-warning" aria-hidden="true" /> Server
                          </>
                        )}
                      </span>
                      <span className="text-xs font-medium text-muted font-mono-numbers">
                        {new Date(log.createdAt ?? 0).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'medium' })}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 wrap-break-word text-[13.5px] font-semibold text-ink" title={log.message}>
                      {log.message}
                    </p>
                    <p className="mt-0.5 truncate text-[11.5px] text-muted">
                      <span className="font-mono font-bold text-ink-2">{log.code || 'UNKNOWN'}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono">{log.route || '-'}</span>
                      {(log.count ?? 1) > 1 && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="font-bold text-ink-2">×{log.count} this hour</span>
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <div className="shrink-0 pl-[54px] sm:pl-0">
                  <Button size="md" variant="soft" onClick={() => setSelectedLogForDetails(log)}>
                    Inspect
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ERROR LOG INSPECT DRAWER */}
      {selectedLogForDetails && (
        <Drawer
          isOpen={!!selectedLogForDetails}
          onClose={() => setSelectedLogForDetails(null)}
          title={`Error Diagnostics: ${selectedLogForDetails.code || selectedLogForDetails.level.toUpperCase()}`}
          description={`Captured at ${new Date(selectedLogForDetails.createdAt ?? 0).toLocaleString('en-IN')}`}
          width="lg"
          footer={
            <Button variant="outline" size="md" onClick={() => setSelectedLogForDetails(null)}>
              Close
            </Button>
          }
        >
          <div className="space-y-4 text-left">
            <div className="space-y-1.5">
              <span className="block text-[13px] font-semibold text-ink-2">Error message</span>
              <div className="wrap-break-word rounded-2xl border border-danger-line bg-danger-bg px-4 py-3 text-[13.5px] font-medium leading-relaxed text-danger-ink">
                {selectedLogForDetails.message}
              </div>
            </div>

            <div className="well divide-y divide-line px-4 py-1">
              <KeyValue
                label="Source & level"
                value={
                  <span className="capitalize">
                    {selectedLogForDetails.source} · {selectedLogForDetails.level}
                  </span>
                }
              />
              <KeyValue
                label="Route / endpoint"
                value={<span className="break-all font-mono text-[12.5px]">{selectedLogForDetails.route || 'N/A'}</span>}
              />
              {selectedLogForDetails.requestId && (
                <KeyValue
                  label="Request ID"
                  value={<span className="break-all font-mono text-[12.5px]">{selectedLogForDetails.requestId}</span>}
                />
              )}
            </div>

            {selectedLogForDetails.details != null && (
              <div className="space-y-1.5">
                <span className="block text-[13px] font-semibold text-ink-2">Context / details payload</span>
                <pre className="well overflow-x-auto whitespace-pre-wrap p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-2">
                  {typeof selectedLogForDetails.details === 'object'
                    ? JSON.stringify(selectedLogForDetails.details, null, 2)
                    : String(selectedLogForDetails.details)}
                </pre>
              </div>
            )}

            {selectedLogForDetails.stack && (
              <div className="space-y-1.5">
                <span className="block text-[13px] font-semibold text-ink-2">Stack trace</span>
                <pre className="well overflow-x-auto whitespace-pre-wrap p-3.5 font-mono text-[11px] leading-relaxed text-ink-2">
                  {selectedLogForDetails.stack}
                </pre>
              </div>
            )}

            {selectedLogForDetails.userAgent && (
              <div className="space-y-1.5">
                <span className="block text-[13px] font-semibold text-ink-2">User agent</span>
                <p className="well break-all px-3.5 py-2.5 font-mono text-[11px] text-muted">{selectedLogForDetails.userAgent}</p>
              </div>
            )}
          </div>
        </Drawer>
      )}
    </>
  );
}
