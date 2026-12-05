import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: {}, adminAuth: {} }));
const { redactBedResidents } = await import('@/lib/server/services/beds.service');

/** Staff without residents/rent access must not receive residents' names or phones on beds. */
describe('redactBedResidents', () => {
  const beds = [
    { id: 'b1', label: '101-A', status: 'occupied', tenantId: 't1', tenantName: 'Arjun Nair', tenantPhone: '9946021735' },
    { id: 'b2', label: '101-B', status: 'vacant', tenantId: null, tenantName: null, tenantPhone: null },
  ];

  it('owners / staff with residents access get the beds unchanged', () => {
    expect(redactBedResidents(beds, true)).toBe(beds);
  });

  it('others see occupancy but never the name or phone', () => {
    const out = redactBedResidents(beds, false);
    expect(out[0]).toMatchObject({ id: 'b1', status: 'occupied', tenantName: 'Occupied', tenantPhone: null });
    expect(out[1]).toMatchObject({ tenantName: null, tenantPhone: null });
    expect(JSON.stringify(out)).not.toMatch(/Arjun|9946021735/);
  });
});
