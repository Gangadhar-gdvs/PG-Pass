import 'server-only';

/**
 * THE single branded email layout for the whole app. Every transactional email
 * (resident welcome, rent receipt, maintenance, notices, owner upgrade, …) is
 * rendered through `brandedEmail()` so the theme lives in ONE place — edit the
 * tokens / markup here and every email updates.
 *
 * Built with table-based, inline-styled HTML (the only reliable approach across
 * Gmail / Outlook / Apple Mail — they strip <style>, flexbox, most modern CSS).
 * Colours mirror the app's brand tokens in app/globals.css.
 */

// Brand tokens — kept in sync with app/globals.css.
const BRAND = {
  ink: '#1A1870',
  ink2: '#3B3577',
  muted: '#8E88B8',
  brand: '#7B3FF2',
  brand700: '#5814E6',
  brand50: '#F6F1FF',
  line: '#EEE8FD',
  gradient: 'linear-gradient(135deg,#A066FF 0%,#7B3FF2 48%,#6123E6 100%)',
  pageBg: '#F4F1FC',
  card: '#FFFFFF',
};

export interface BrandedEmailOptions {
  /** Big heading inside the card. */
  heading: string;
  /** Inner HTML (already-escaped/trusted) for the message body. */
  bodyHtml: string;
  /** Optional PG name shown in the header eyebrow ("<PG> · via PGPass"). */
  pgName?: string;
  /** Optional call-to-action button. */
  cta?: { label: string; url: string };
}

/**
 * Wrap message content in the branded shell: gradient header with the PGPass
 * wordmark, a white rounded card, optional CTA button, and a footer.
 */
export function brandedEmail(opts: BrandedEmailOptions): string {
  const eyebrow = opts.pgName ? `${escapeHtml(opts.pgName)} · via PGPass` : 'PGPass';
  const cta = opts.cta
    ? `<tr><td style="padding:8px 0 4px">
         <a href="${escapeHtml(opts.cta.url)}" style="display:inline-block;background:${BRAND.brand700};background-image:${BRAND.gradient};color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border-radius:999px">${escapeHtml(
           opts.cta.label
         )}</a>
       </td></tr>`
    : '';

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="light only" />
  </head>
  <body style="margin:0;padding:0;background:${BRAND.pageBg}">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.pageBg};padding:24px 12px">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%">
            <!-- Brand header -->
            <tr>
              <td style="background:${BRAND.brand};background-image:${BRAND.gradient};border-radius:22px 22px 0 0;padding:22px 28px">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="font-family:system-ui,-apple-system,Segoe UI,Arial,sans-serif;font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#ffffff">
                      PG<span style="color:#E9DBFF">Pass</span>
                    </td>
                    <td align="right" style="font-family:system-ui,Arial,sans-serif;font-size:12px;font-weight:600;color:#EADBFF">
                      ${eyebrow}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <!-- Card body -->
            <tr>
              <td style="background:${BRAND.card};border:1px solid ${BRAND.line};border-top:none;border-radius:0 0 22px 22px;padding:28px">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-family:system-ui,-apple-system,Segoe UI,Arial,sans-serif">
                  <tr>
                    <td style="font-size:19px;font-weight:800;letter-spacing:-0.02em;color:${BRAND.ink};padding-bottom:10px">
                      ${escapeHtml(opts.heading)}
                    </td>
                  </tr>
                  <tr>
                    <td style="font-size:14.5px;line-height:1.6;color:${BRAND.ink2}">
                      ${opts.bodyHtml}
                    </td>
                  </tr>
                  ${cta}
                </table>
              </td>
            </tr>
            <!-- Footer -->
            <tr>
              <td style="padding:16px 28px;font-family:system-ui,Arial,sans-serif;font-size:11.5px;line-height:1.5;color:${BRAND.muted}" align="center">
                Sent by your PG via <strong style="color:${BRAND.brand700}">PGPass</strong> — smart PG management.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/** Minimal HTML-escape for interpolated plain text (titles, PG names, etc.). */
export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
