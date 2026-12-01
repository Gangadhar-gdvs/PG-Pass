import 'server-only';
import { adminDb } from '../firebase-admin';
import { residentsService } from './residents.service';
import { emailService } from './email.service';
import { sendFromOwnerGmail, getOwnerGmailStatus } from './gmail.service';
import { brandedEmail, escapeHtml } from '../email/brandedEmail';

// Short-lived memo of "is this owner's Gmail connected?" so a single fan-out
// (e.g. a notice to 200 residents) doesn't re-read the owner doc per recipient.
const gmailConnectedMemo = new Map<string, { connected: boolean; expiresAt: number }>();
const GMAIL_MEMO_TTL_MS = 30_000;

async function ownerGmailConnected(ownerId: string): Promise<boolean> {
  const now = Date.now();
  const hit = gmailConnectedMemo.get(ownerId);
  if (hit && hit.expiresAt > now) return hit.connected;
  let connected = false;
  try {
    connected = (await getOwnerGmailStatus(ownerId)).connected;
  } catch {
    connected = false;
  }
  gmailConnectedMemo.set(ownerId, { connected, expiresAt: now + GMAIL_MEMO_TTL_MS });
  return connected;
}

/**
 * Email delivery to a RESIDENT — the reliable fallback channel for residents who
 * never install the app (push/web notifications only reach installed devices).
 *
 * Recipient email is resolved in priority order:
 *   1. the email the owner entered on the tenant record (reaches non-app residents)
 *   2. the email of the resident account LINKED to that stay (emailForTenant)
 * and sent FROM the owner's connected Gmail (so it comes from the PG), falling
 * back to the platform email service when Gmail isn't connected.
 *
 * Every send is BEST-EFFORT and never throws — an email failure must not break
 * the event that triggered it.
 */

/** Resolve the best email for a resident, given the tenant's stored email + phone. */
async function resolveResidentEmail(
  tenantEmail: string | undefined,
  phone: string | undefined,
  residentUid?: string | null
): Promise<string | null> {
  const direct = tenantEmail?.trim();
  if (direct && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(direct)) return direct.toLowerCase();
  // Only the account explicitly linked to the stay — never looked up by phone.
  void phone;
  if (residentUid) {
    const linked = await residentsService.emailForTenant({ residentUid }).catch(() => null);
    if (linked) return linked;
  }
  return null;
}

/** The owner's PG display name for the email "from" + body. */
async function ownerPgName(ownerId: string): Promise<string> {
  try {
    const snap = await adminDb.collection('owners').doc(ownerId).get();
    return (snap.data()?.pgName as string)?.trim() || 'Your PG';
  } catch {
    return 'Your PG';
  }
}

function wrap(title: string, body: string, pgName?: string): string {
  return brandedEmail({ heading: title, bodyHtml: body, pgName });
}

export class ResidentEmailService {
  /**
   * Send an email to a resident, from the owner's Gmail (fallback: platform).
   * Returns true if an email was dispatched. No-ops (false) if no email on file.
   */
  async send(params: {
    ownerId: string;
    tenantEmail?: string;
    tenantPhone?: string;
    residentUid?: string | null;
    subject: string;
    html: string;
    fromName?: string;
  }): Promise<boolean> {
    try {
      const to = await resolveResidentEmail(params.tenantEmail, params.tenantPhone, params.residentUid);
      if (!to) return false;
      // Prefer the owner's Gmail so it comes from the PG; fall back to platform.
      // Pre-check connection (memoised) to avoid a per-recipient owner-doc read on
      // large fan-outs when Gmail isn't connected.
      if (await ownerGmailConnected(params.ownerId)) {
        const viaGmail = await sendFromOwnerGmail(params.ownerId, {
          to,
          subject: params.subject,
          html: params.html,
          fromName: params.fromName,
        }).catch(() => false);
        if (viaGmail) return true;
      }
      return await emailService.send({ to, subject: params.subject, html: params.html });
    } catch {
      return false;
    }
  }

  // ---- Event templates ----

  async welcome(params: {
    ownerId: string;
    tenantEmail?: string;
    tenantPhone?: string;
    residentUid?: string | null;
    tenantName: string;
    bedLabel?: string;
    roomNumber?: string;
  }): Promise<boolean> {
    const pgName = await ownerPgName(params.ownerId);
    const where = [
      params.roomNumber ? `Room ${params.roomNumber}` : '',
      params.bedLabel ? `Bed ${params.bedLabel}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    return this.send({
      ownerId: params.ownerId,
      tenantEmail: params.tenantEmail,
      tenantPhone: params.tenantPhone,
      residentUid: params.residentUid,
      fromName: pgName,
      subject: `Welcome to ${pgName}`,
      html: wrap(
        `Welcome to ${escapeHtml(pgName)}`,
        `<p style="margin:0 0 10px">Hi ${escapeHtml(params.tenantName)},</p>
         <p style="margin:0 0 10px">You've been added as a resident at <strong>${escapeHtml(pgName)}</strong>${
           where ? ` (${escapeHtml(where)})` : ''
         }.</p>
         <p style="margin:0">Your PG will send rent, payment and maintenance updates here. You can also install the PGPass app for instant notifications.</p>`,
        pgName
      ),
    });
  }

  async rentConfirmed(params: {
    ownerId: string;
    tenantEmail?: string;
    tenantPhone?: string;
    residentUid?: string | null;
    tenantName: string;
    period: string;
    receiptNumber?: number;
    amountRupees: number;
  }): Promise<boolean> {
    const pgName = await ownerPgName(params.ownerId);
    const receiptNo = `REC-${String(params.receiptNumber ?? 0).padStart(5, '0')}`;
    return this.send({
      ownerId: params.ownerId,
      tenantEmail: params.tenantEmail,
      tenantPhone: params.tenantPhone,
      residentUid: params.residentUid,
      fromName: pgName,
      subject: `Rent receipt ${receiptNo} · ${pgName}`,
      html: wrap(
        'Payment received',
        `<p style="margin:0 0 10px">Hi ${escapeHtml(params.tenantName)},</p>
         <p style="margin:0 0 10px">Your rent of <strong>₹${params.amountRupees.toLocaleString(
           'en-IN'
         )}</strong> for ${escapeHtml(params.period)} at ${escapeHtml(
           pgName
         )} has been confirmed.</p>
         <p style="margin:0">Receipt number: <strong>${receiptNo}</strong></p>`,
        pgName
      ),
    });
  }

  async maintenanceResolved(params: {
    ownerId: string;
    tenantEmail?: string;
    tenantPhone?: string;
    residentUid?: string | null;
    tenantName: string;
    category: string;
    resolutionNote?: string;
  }): Promise<boolean> {
    const pgName = await ownerPgName(params.ownerId);
    return this.send({
      ownerId: params.ownerId,
      tenantEmail: params.tenantEmail,
      tenantPhone: params.tenantPhone,
      residentUid: params.residentUid,
      fromName: pgName,
      subject: `Maintenance resolved · ${pgName}`,
      html: wrap(
        'Maintenance resolved',
        `<p style="margin:0 0 10px">Hi ${escapeHtml(params.tenantName)},</p>
         <p style="margin:0">Your <strong>${escapeHtml(
           params.category
         )}</strong> request at ${escapeHtml(pgName)} has been resolved${
           params.resolutionNote ? `:</p><p style="margin:10px 0 0">${escapeHtml(params.resolutionNote)}` : '.'
         }</p>`,
        pgName
      ),
    });
  }

  async notice(params: {
    ownerId: string;
    tenantEmail?: string;
    tenantPhone?: string;
    residentUid?: string | null;
    pgName: string;
    title: string;
    body: string;
  }): Promise<boolean> {
    return this.send({
      ownerId: params.ownerId,
      tenantEmail: params.tenantEmail,
      tenantPhone: params.tenantPhone,
      residentUid: params.residentUid,
      fromName: params.pgName,
      subject: `${params.title} · ${params.pgName}`,
      html: wrap(
        params.title,
        `<p style="margin:0">${escapeHtml(params.body).replace(/\n/g, '<br/>')}</p>`,
        params.pgName
      ),
    });
  }
}

export const residentEmailService = new ResidentEmailService();
