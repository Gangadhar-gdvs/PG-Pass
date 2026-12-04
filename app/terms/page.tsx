import React from 'react';
import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { Illustration } from '@/components/brand/Illustration';
import { ArrowLeft, FileText } from 'lucide-react';

export const metadata = {
  title: 'Terms of Service | PG-Pass',
  description: 'Terms of Service and Platform Usage Agreement for PG-Pass.',
};

export default function TermsPage() {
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
              <FileText className="h-4 w-4" /> Legal
            </span>
            <h1 className="mt-3 text-[30px] sm:text-[38px] font-extrabold leading-[1.08] tracking-[-0.03em] text-ink">
              Terms <span className="text-gradient">of Service</span>
            </h1>
            <p className="mt-2 text-[13px] sm:text-sm font-medium text-muted">Effective date: 4 December 2026</p>
          </div>
          <Illustration name="clipboard" width={180} className="hidden min-[420px]:block shrink-0" float />
        </header>

        <div className="app-card rounded-[28px] p-6 sm:p-10">

        <div className="space-y-7 text-[14.5px] text-ink-2 leading-relaxed">
          <Section n={1} title="About PG-Pass">
            <p>
              PG-Pass is record-keeping and communication software for paying-guest (PG) and hostel owners, their
              staff and their residents. Any stay agreement — room, rent, deposit, house rules — is between the PG
              owner and the resident. PG-Pass is not a party to it and does not own, inspect or guarantee any PG.
              By using PG-Pass you agree to these Terms and to our{' '}
              <Link href="/privacy" className="font-bold text-brand-700 underline">
                Privacy Policy
              </Link>
              .
            </p>
          </Section>

          <Section n={2} title="Zero-commission rent model">
            <p>
              <strong>We do not act as an escrow agent, payment aggregator or financial fiduciary.</strong> Rent and
              deposits are paid directly between the resident and the PG owner (UPI, cash or bank transfer). PG-Pass
              charges 0% commission on rent. A payment a resident marks as made stays <em>unverified</em> until the
              owner confirms it; receipts are issued on the owner&apos;s behalf.
            </p>
          </Section>

          <Section n={3} title="UTR anti-fraud and verification">
            <p>
              Residents who report a payment must enter the genuine UPI transaction reference (UTR) and may attach a
              screenshot. Submitting duplicate, forged or reused references is fraud and may lead to loss of access
              and notification to the PG owner.
            </p>
          </Section>

          <Section n={4} title="Accounts and security">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Give accurate information and keep your password and pass PIN private.</li>
              <li>
                An account can be active on one device at a time; signing in elsewhere signs out the other device,
                and inactive sessions sign out automatically.
              </li>
              <li>
                Owners create staff accounts and decide each staff member&apos;s permissions, and are responsible for
                what their staff do in PG-Pass. A staff account can only be created for an email that has no other
                PG-Pass account.
              </li>
            </ul>
          </Section>

          <Section n={5} title="Joining a PG">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                Sending a join request does not reserve a bed. The owner may accept or decline it. Accepting only opens
                a private chat so you can agree on the room, rent and move-in date.
              </li>
              <li>
                Your stay starts in PG-Pass only when the owner confirms a specific room and bed. Rent, deposit and
                house rules are whatever you and the owner agree.
              </li>
              <li>You can withdraw a request at any time. You can have up to 5 open requests at once.</li>
              <li>Chat respectfully; don&apos;t send spam, abuse or anything unlawful.</li>
            </ul>
          </Section>

          <Section n={6} title="Linking a stay to your account">
            <p>
              Link only your own stay, using the pass link and PIN your PG gave you. Trying to link, guess or access
              someone else&apos;s stay or PIN is prohibited and may lead to suspension.
            </p>
          </Section>

          <Section n={7} title="Owner responsibilities">
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                Keep resident, rent and deposit records accurate, and use residents&apos; data only to manage their
                stay.
              </li>
              <li>
                Tell your residents that you use PG-Pass and what you record, and get a guardian&apos;s consent for
                anyone under 18. Do not upload ID documents or ID numbers.
              </li>
              <li>
                Public Listing is optional. When you turn it on, your PG name, area, photos, amenities, contact phone,
                address and reviews are shown publicly.
              </li>
              <li>Only upload photos you have the right to use; do not upload photos of people without consent.</li>
            </ul>
          </Section>

          <Section n={8} title="Reviews and ratings">
            <p>
              Only residents and staff with a verified stay at a PG can review it or rate its staff. Reviews must be
              honest and based on your own experience. They are public with your name and rating. PG-Pass may hide
              reviews that are abusive, fake or unlawful.
            </p>
          </Section>

          <Section n={9} title="Owner subscription plans">
            <p>
              Owners can use the Free plan (up to 20 beds, 40 photos, no staff accounts) or upgrade to Growth or Pro for
              higher bed, photo and staff limits. Paid plans are billed monthly or yearly at the prices shown on the
              Subscription page, paid by UPI to PG-Pass, and activated after we verify the payment. Limits are
              enforced by the service.
            </p>
          </Section>

          <Section n={10} title="Notifications and reminders">
            <p>
              PG-Pass shows in-app notifications. Push notifications are optional and can be turned off any time. Rent
              reminders may be sent by email or SMS only when a PG has set these up; WhatsApp reminders are sent by the
              owner from their own phone.
            </p>
          </Section>

          <Section n={11} title="Acceptable use">
            <p>
              Do not upload malicious files, try to guess PINs or passwords, access data that isn&apos;t yours, scrape
              the service, bypass plan limits, or use PG-Pass for anything unlawful.
            </p>
          </Section>

          <Section n={12} title="Suspension and termination">
            <p>
              We may suspend or close accounts that break these Terms or put others at risk. Suspending a PG
              owner&apos;s account also suspends that PG&apos;s staff accounts. Owners can remove staff at any time.
              Data is kept or deleted as described in the Privacy Policy.
            </p>
          </Section>

          <Section n={13} title="Availability and liability">
            <p>
              We work to keep PG-Pass available and your data backed up, but the service is provided &quot;as is&quot;
              without guarantees of uninterrupted availability. PG-Pass is not responsible for disputes between owners
              and residents, for payments made between them, or for the condition of any PG.
            </p>
          </Section>

          <Section n={14} title="Changes to these Terms">
            <p>
              We may update these Terms. We will show the new date at the top of this page; continuing to use PG-Pass
              after a change means you accept the updated Terms.
            </p>
          </Section>

          <Section n={15} title="Governing law and contact">
            <p>
              These Terms are governed by the laws of India, and disputes are subject to the exclusive jurisdiction of
              the competent courts in India. Questions: <code>privacy@pgpass.in</code>.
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
