import React from 'react';
import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { Illustration } from '@/components/brand/Illustration';
import { ArrowLeft, Shield } from 'lucide-react';

export const metadata = {
  title: 'Privacy Policy | PG-Pass',
  description: 'Digital Personal Data Protection & Privacy Notice for PG-Pass platform.',
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen px-4 sm:px-6 lg:px-8 pb-16" style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}>
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between py-2">
          <Link href="/?home" aria-label="PGPass home" className="press">
            <span className="inline-flex items-center rounded-full bg-white/70 border border-white px-3.5 py-2 shadow-[0_10px_24px_-14px_rgba(70,40,160,0.45)]">
              <Logo size={32} />
            </span>
          </Link>
          <Link
            href="/?home"
            className="inline-flex h-11 items-center gap-1.5 rounded-full bg-white/80 border border-white px-4 text-[13px] font-bold text-ink-2 shadow-[0_8px_18px_-10px_rgba(70,40,160,0.4)] hover:text-brand-700 press"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Home</span>
          </Link>
        </div>

        <header className="relative mt-6 mb-6 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[image:var(--grad-brand)] px-3.5 py-1.5 text-[13px] font-bold text-white shadow-[var(--shadow-brand)]">
              <Shield className="h-4 w-4" /> Legal
            </span>
            <h1 className="mt-3 text-[30px] sm:text-[38px] font-extrabold leading-[1.08] tracking-[-0.03em] text-ink">
              Privacy <span className="text-gradient">Policy</span>
            </h1>
            <p className="mt-2 text-[13px] sm:text-sm font-medium text-muted">Last updated: 5 December 2026 · Compliant with DPDP Act, 2023</p>
          </div>
          <Illustration name="shield-orbit" width={180} className="hidden min-[420px]:block shrink-0" float />
        </header>

        <div className="app-card rounded-[28px] p-6 sm:p-10">

        <div className="space-y-7 text-[14.5px] text-ink-2 leading-relaxed">
          <Section n={1} title="Overview">
            <p>
              PG-Pass is software for running paying-guest (PG) and hostel accommodation: rooms and beds, residents,
              rent and deposits, and a public directory where residents can find and request to join a PG. Rent is
              paid directly to the PG owner by UPI, cash or bank transfer; we never hold your money. This notice
              explains what personal data we handle, why, who can see it, how long we keep it and your rights under
              India&apos;s Digital Personal Data Protection (DPDP) Act, 2023.
            </p>
            <p>
              A PG owner decides what to record about the residents of their PG and is responsible for telling them.
              PG-Pass stores and processes that data only to provide the service to the owner and the resident.
            </p>
          </Section>

          <Section n={2} title="Data minimization (no government ID scans)">
            <p>
              <strong>We do not collect or store Aadhaar numbers, PAN numbers or scans of government ID cards.</strong>{' '}
              A PG records only the <em>type</em> of ID it checked in person (for example &quot;Aadhaar verified
              offline&quot;).
            </p>
          </Section>

          <Section n={3} title="What we collect and why">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>PG owners and staff:</strong> name, email, phone, PG name and address, UPI ID / QR for direct
                rent collection, optional profile photo, staff permissions, and the owner&apos;s Gmail connection if
                they choose to send reminders from their own Gmail (the access token is stored encrypted).
              </li>
              <li>
                <strong>Residents recorded by a PG:</strong> name, mobile number, optional email, emergency contact,
                ID type checked, room/bed, move-in and move-out dates, rent and deposit records, payment references
                (UPI UTR) and payment screenshots you upload, move-in/move-out room photos, maintenance issues you
                raise and notices the PG sends you.
              </li>
              <li>
                <strong>Resident app accounts:</strong> name, email (or Google sign-in name and email) and phone. Your
                phone number is contact information only — it never gives anyone access to a stay.
              </li>
              <li>
                <strong>Join requests:</strong> when you ask to join a PG, the name, phone, message and preferences you
                enter, and the private chat between you and that PG.
              </li>
              <li>
                <strong>Reviews and ratings:</strong> reviews of a PG you stayed at and ratings of its staff.
              </li>
              <li>
                <strong>Notifications:</strong> in-app alerts sent to you and, if you turn on push notifications, a
                device token used only to deliver them.
              </li>
              <li>
                <strong>Owner support:</strong> messages between a PG owner and the PG-Pass support team.
              </li>
              <li>
                <strong>Technical data:</strong> sign-in session records, a one-way hash of your IP address for rate
                limiting, and error logs with personal details removed.
              </li>
            </ul>
          </Section>

          <Section n={4} title="How a stay is linked to your account">
            <p>
              A stay appears in your resident app only when (a) the PG owner confirms a room for <em>your</em> join
              request, or (b) you enter that stay&apos;s pass link and PIN. We never link stays by matching phone
              numbers. Each resident sees only their own stays, bills and messages.
            </p>
          </Section>

          <Section n={5} title="Who can see your data">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Your PG:</strong> the owner, and staff only for the tasks the owner has allowed them
                (for example managing residents or collecting rent).
              </li>
              <li>
                <strong>You:</strong> your own profile, stays, bills, deposits, issues, requests and chats.
              </li>
              <li>
                <strong>PG-Pass administrators:</strong> only for support, safety, fraud prevention and keeping the
                service running. Admin access is limited by role and every admin action is logged.
              </li>
              <li>
                <strong>The public:</strong> only for PGs whose owner turns on Public Listing — PG name, area, photos,
                amenities, the owner&apos;s contact phone and address, and reviews (shown with the reviewer&apos;s
                name and rating). Resident details are never public.
              </li>
            </ul>
            <p>We do not sell personal data, show ads or use third-party analytics or tracking.</p>
          </Section>

          <Section n={6} title="Where data is stored and service providers">
            <p>
              The application database is hosted in Cloud Firestore in <strong>Mumbai, India
              (<code>asia-south1</code>)</strong>. Private room photos, payment screenshots, profile photos and
              encrypted backups are stored in private object storage by Backblaze B2 in{' '}
              <strong>EU Central (<code>eu-central-003</code>)</strong>; public PG gallery photos are stored there too
              and are public by design. Photos have location (EXIF/GPS) data removed on your device before upload.
            </p>
            <p>
              We also rely on: our web hosting provider; Google Firebase Authentication for sign-in; Firebase Cloud
              Messaging for push notifications (only if you turn them on); and, only when a PG has set them up, the
              owner&apos;s own Gmail, an email service or an SMS service for rent reminders. WhatsApp reminders open
              on the sender&apos;s own phone; we do not send them.
            </p>
          </Section>

          <Section n={7} title="Cookies and local storage">
            <p>
              We use only essential cookies: sign-in session cookies (separate for owner, resident and admin panels),
              a visited-before marker that decides whether to show the home page or the sign-in page, and a
              short-lived security cookie while an owner connects Gmail. The app keeps small preferences in your
              browser&apos;s local storage; signing out (or idle sign-out) clears them. No advertising or tracking
              cookies are used.
            </p>
          </Section>

          <Section n={8} title="How we protect data">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>All changes go through our server; browsers can only read data they are allowed to see.</li>
              <li>Encryption in transit (HTTPS); backups are encrypted (AES-256-GCM).</li>
              <li>Resident pass links are stored only as hashes; PIN entry locks after repeated wrong attempts.</li>
              <li>
                One active device per account (a new sign-in signs out the old device; signing out ends every
                session) and automatic sign-out after inactivity (admin 15 min, owner/staff 30 min, resident 60 min).
              </li>
              <li>Private photos open only through links that expire within minutes.</li>
            </ul>
          </Section>

          <Section n={9} title="How long we keep data">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Resident records:</strong> kept while the stay is active and after move-out as the PG&apos;s
                history. If the owner deletes a resident, it can be undone for 7 days; the record is permanently
                removed 365 days after deletion.
              </li>
              <li>
                <strong>Rent, deposit and audit records:</strong> kept for accounting and tax purposes. Bills after a
                move-out are marked cancelled, not deleted.
              </li>
              <li>
                <strong>Private room photos and payment screenshots:</strong> kept with the resident record and
                deleted with it — when the record is permanently removed (365 days after deletion) or on a verified
                erasure request.
              </li>
              <li><strong>Join requests and chats:</strong> kept with the PG&apos;s records as history.</li>
              <li><strong>Backups:</strong> deleted after 30 days. <strong>Error logs:</strong> deleted after 90 days.</li>
              <li><strong>Expired pass links:</strong> deleted 30 days after they expire.</li>
              <li><strong>Push tokens:</strong> deleted when you turn push off or the device token stops working.</li>
              <li><strong>Accounts:</strong> kept until you ask us to close them.</li>
            </ul>
          </Section>

          <Section n={10} title="Your rights">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Access and portability:</strong> residents can download their data any time from Home →
                &quot;Download my data&quot; (profile, stays, rent, deposits, issues, join requests and chats, reviews,
                ratings and notifications).
              </li>
              <li>
                <strong>Correction:</strong> ask your PG owner to correct stay details, or contact us.
              </li>
              <li>
                <strong>Erasure:</strong> ask us to delete your data. We will remove or anonymize it, except records
                we or the PG must keep by law (such as rent receipts), which are kept only as long as required.
              </li>
              <li>
                <strong>Withdraw consent:</strong> turn off push notifications, withdraw a join request, or ask us to
                close your account.
              </li>
              <li>
                <strong>Nominate</strong> someone to exercise these rights for you, and <strong>complain</strong> to
                the Data Protection Board of India if you are not satisfied with our response.
              </li>
            </ul>
          </Section>

          <Section n={11} title="Children">
            <p>
              If a resident is under 18, the PG owner must have a parent&apos;s or guardian&apos;s consent before
              recording their details.
            </p>
          </Section>

          <Section n={12} title="Changes and grievance contact">
            <p>
              We will update this page when our practices change and show the new date at the top. For any privacy
              question or request, contact our grievance officer at <code>privacy@pgpass.in</code>.
            </p>
          </Section>
        </div>
        </div>
      </div>
    </div>
  );
}

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-[17px] font-extrabold tracking-[-0.01em] text-ink">
        {n}. {title}
      </h2>
      {children}
    </section>
  );
}
