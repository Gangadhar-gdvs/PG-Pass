import 'server-only';
import { adminDb } from '../firebase-admin';
import { Bed, RentRecord } from '@/types';
import { rentService } from './rent.service';
import { recentPeriods, aggregateTrend, PeriodStat } from '@/lib/analytics-math';
import { expensesService } from './expenses.service';

export type { PeriodStat };

export interface AgingBuckets {
  due0to30Paise: number;
  due31to60Paise: number;
  due61to90Paise: number;
  due90PlusPaise: number;
  count0to30: number;
  count31to60: number;
  count61to90: number;
  count90Plus: number;
}

export interface OwnerAnalytics {
  totalBeds: number;
  occupiedBeds: number;
  vacantBeds: number;
  occupancyRate: number; // 0–100
  currentPeriod: string;
  currentCollectionRate: number; // 0–100
  currentCollectedPaise: number;
  currentDuePaise: number;
  monthlyRevenuePotentialPaise: number;
  trend: PeriodStat[]; // oldest → newest
  aging: AgingBuckets;
  totalOutstandingPaise: number;
  defaulterCount: number;
  currentExpensePaise: number;
  currentNetPaise: number; // collected − expenses this period
  // Which sections failed to load and were degraded to zero, so the UI can warn
  // the owner instead of presenting "0 overdue / full net" as a healthy state.
  degraded?: { occupancy?: boolean; trend?: boolean; aging?: boolean; expenses?: boolean };
}

export class AnalyticsService {
  async getOwnerAnalytics(ownerId: string, todayIso: string): Promise<OwnerAnalytics> {
    const currentPeriod = todayIso.slice(0, 7);
    const periods = recentPeriods(currentPeriod, 6);

    // EVERY sub-query is isolated so one failure (e.g. a Firestore composite
    // index that hasn't finished building in this project) degrades that section
    // to zeros rather than blanking the whole analytics page with a dead error.
    // The trend query (`period` range + orderBy) is the most index-sensitive, so
    // it must not be able to take occupancy down with it.
    const [bedsRaw, recordsRaw, defaultersRaw, currentExpenseRaw] = await Promise.all([
      adminDb
        .collection('beds')
        .where('ownerId', '==', ownerId)
        .where('deletedAt', '==', null)
        .limit(1000)
        .get()
        .then((snap) => snap.docs.map((d) => ({ ...d.data(), id: d.id } as Bed)))
        .catch((e) => {
          console.warn('analytics: beds query failed, degrading occupancy to empty:', e?.code || e?.message);
          return null;
        }),
      // One equality query per month (covered by the ownerId+period index) so
      // each month has its own budget — a single ascending `limit(1000)` over
      // six months dropped the CURRENT month first on larger PGs.
      Promise.all(
        periods.map((p) =>
          adminDb
            .collection('rent_records')
            .where('ownerId', '==', ownerId)
            .where('period', '==', p)
            .limit(1000)
            .get()
        )
      )
        .then((snaps) => snaps.flatMap((snap) => snap.docs.map((d) => ({ ...d.data(), id: d.id } as RentRecord))))
        .catch((e) => {
          console.warn('analytics: rent-records trend query failed (missing composite index?), degrading trend to empty:', e?.code || e?.message);
          return null;
        }),
      rentService.getDefaulters(ownerId, todayIso, 500).catch((e) => {
        console.warn('analytics: getDefaulters failed, degrading aging to empty:', e?.code || e?.message);
        return null; // null (vs []) distinguishes "failed" from "genuinely none"
      }),
      expensesService.totalForPeriod(ownerId, currentPeriod).catch((e) => {
        console.warn('analytics: expense total failed, degrading to 0:', e?.code || e?.message);
        return null; // null (vs 0) distinguishes "failed" from "genuinely zero"
      }),
    ]);

    const bedsDegraded = bedsRaw === null;
    const trendDegraded = recordsRaw === null;
    const agingDegraded = defaultersRaw === null;
    const expensesDegraded = currentExpenseRaw === null;
    const defaulters = defaultersRaw ?? [];
    const currentExpensePaise = currentExpenseRaw ?? 0;

    const beds = bedsRaw ?? [];
    const totalBeds = beds.length;
    // Occupied = a resident or short-stay guest is in it; beds under
    // maintenance are neither occupied nor available.
    const occupiedBeds = beds.filter((b) => b.status === 'occupied' || b.status === 'guest').length;
    const vacantBeds = beds.filter((b) => b.status === 'vacant').length;
    const occupancyRate = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;
    // Integer paise is the source of truth; the rupee `monthlyRent` mirror is legacy.
    const monthlyRevenuePotentialPaise = beds.reduce(
      (s, b) => s + (b.rentAmountPaise ?? Math.round((b.monthlyRent || 0) * 100)),
      0
    );

    const records = recordsRaw ?? [];
    const trend = aggregateTrend(records, periods);
    const current = trend[trend.length - 1];

    // Aging buckets from the defaulter report.
    const aging: AgingBuckets = {
      due0to30Paise: 0,
      due31to60Paise: 0,
      due61to90Paise: 0,
      due90PlusPaise: 0,
      count0to30: 0,
      count31to60: 0,
      count61to90: 0,
      count90Plus: 0,
    };
    let totalOutstandingPaise = 0;
    for (const d of defaulters) {
      totalOutstandingPaise += d.outstandingPaise;
      if (d.daysOverdue <= 30) {
        aging.due0to30Paise += d.outstandingPaise;
        aging.count0to30++;
      } else if (d.daysOverdue <= 60) {
        aging.due31to60Paise += d.outstandingPaise;
        aging.count31to60++;
      } else if (d.daysOverdue <= 90) {
        aging.due61to90Paise += d.outstandingPaise;
        aging.count61to90++;
      } else {
        aging.due90PlusPaise += d.outstandingPaise;
        aging.count90Plus++;
      }
    }

    return {
      totalBeds,
      occupiedBeds,
      vacantBeds,
      occupancyRate,
      currentPeriod,
      currentCollectionRate: current.collectionRate,
      currentCollectedPaise: current.collectedPaise,
      currentDuePaise: current.duePaise,
      monthlyRevenuePotentialPaise,
      trend,
      aging,
      totalOutstandingPaise,
      defaulterCount: defaulters.length,
      currentExpensePaise,
      currentNetPaise: current.collectedPaise - currentExpensePaise,
      ...(bedsDegraded || trendDegraded || agingDegraded || expensesDegraded
        ? {
            degraded: {
              ...(bedsDegraded ? { occupancy: true } : {}),
              ...(trendDegraded ? { trend: true } : {}),
              ...(agingDegraded ? { aging: true } : {}),
              ...(expensesDegraded ? { expenses: true } : {}),
            },
          }
        : {}),
    };
  }
}

export const analyticsService = new AnalyticsService();
