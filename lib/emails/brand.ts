// lib/emails/brand.ts
//
// The ONE email brand header (2026-11-30, Trevor: "make sure these digest emails, and any other
// emails, actually have RPC logo and branding on them"). Before this, four templates carried the
// logo (welcome, account-welcome, Day-1, signup-reminder) and everything else — the weekly
// portfolio email, the old weekly digest, deal / FMV alert emails, feedback-shipped, reward-claim,
// subscription confirmations, channel verification, ops mail — opened with a text heading or
// nothing at all. Every HTML email now starts with emailBrandHeader().
//
// Email-client rules this follows: table layout (Outlook ignores flex), inline styles only, an
// ABSOLUTE https image URL (a relative src renders as a broken image), explicit width/height (so
// the layout holds while images are blocked), and alt text plus a text wordmark beside the image,
// so an image-blocking client still reads "Rip Packs City". The 320 px PNG (55 KB) is served at
// 40 px — the 1327 px original is 97 KB for the same pixels.
//
// Email red is #E55A4C (brand-auth-proxy.md: the web token is not used in mail).

export const EMAIL_SITE = "https://www.rippackscity.com"
export const EMAIL_LOGO_URL = `${EMAIL_SITE}/rip-packs-city-logo-320.png`
export const EMAIL_RED = "#E55A4C"

const esc = (t: string): string =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/**
 * The logo + "RIP PACKS CITY" wordmark (City in brand red), linked to the site, with an optional
 * small subtitle under it ("Your weekly portfolio", "Deal alert"…). Dark-background colours by
 * default; pass `light: true` for a white-background template.
 */
export function emailBrandHeader(opts: { subtitle?: string | null; light?: boolean } = {}): string {
  const ink = opts.light ? "#111111" : "#ffffff"
  const muted = opts.light ? "rgba(0,0,0,0.55)" : "rgba(255,255,255,0.55)"
  const sub = opts.subtitle
    ? `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.4;color:${muted};margin-top:2px;">${esc(opts.subtitle)}</div>`
    : ""
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" data-rpc-email-brand style="margin:0 0 20px 0;border-collapse:collapse;">
  <tr>
    <td style="padding:0 12px 0 0;vertical-align:middle;">
      <a href="${EMAIL_SITE}" style="text-decoration:none;"><img src="${EMAIL_LOGO_URL}" alt="Rip Packs City" width="40" height="40" style="display:block;border:0;outline:none;text-decoration:none;border-radius:8px;" /></a>
    </td>
    <td style="vertical-align:middle;">
      <a href="${EMAIL_SITE}" style="text-decoration:none;font-family:'Barlow Condensed',Arial Narrow,Arial,sans-serif;font-weight:900;font-size:20px;letter-spacing:.04em;text-transform:uppercase;color:${ink};">Rip Packs <span style="color:${EMAIL_RED};">City</span></a>
      ${sub}
    </td>
  </tr>
</table>`
}

/**
 * The ONE email call-to-action button (2026-12-02). Classic Outlook for Windows renders mail with
 * Word, which IGNORES padding on an <a>: a button styled on the link alone came out as a thin
 * colour strip behind the text (Trevor's screenshot of the sign-in email). This shape is the
 * "bulletproof" one without conditional comments:
 *   - the colour sits on a table cell (`bgcolor` attribute + `background`), which Word paints in full;
 *   - `mso-padding-alt` on that cell gives Outlook the padding (every other client ignores mso-*);
 *   - every other client keeps the padding on the <a>, so the WHOLE button is the tap target;
 *   - the label sits in a coloured <span> so Outlook's link recolouring cannot turn it blue/dark.
 * It is a <table>, so never put it inside a <p> (wrap in a <div> or a <td>).
 *
 * `href` and `labelHtml` are inserted VERBATIM — escape them at the call site, as before.
 */
export function emailButton(opts: {
  href: string
  labelHtml: string
  bg?: string
  color?: string
  padY?: number
  padX?: number
  radius?: number
  fontSize?: number
  fontWeight?: number
  /** Extra declarations for the <a> (letter-spacing, text-transform…). */
  extraStyle?: string
  center?: boolean
  /** CSS margin on the outer table. */
  margin?: string
}): string {
  const bg = opts.bg ?? EMAIL_RED
  const fg = opts.color ?? "#ffffff"
  const py = opts.padY ?? 12
  const px = opts.padX ?? 22
  const r = opts.radius ?? 8
  const fs = opts.fontSize ?? 14
  const lh = Math.round(fs * 1.3)
  const fw = opts.fontWeight ?? 700
  const extra = opts.extraStyle ? `${opts.extraStyle.replace(/;?\s*$/, "")};` : ""
  const align = opts.center ? ` align="center"` : ""
  const margin = opts.margin ? `margin:${opts.margin};` : ""
  return `<table role="presentation" data-rpc-email-button${align} cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;${margin}"><tr><td align="center" bgcolor="${bg}" style="background:${bg};border-radius:${r}px;mso-padding-alt:${py}px ${px}px;"><a href="${opts.href}" target="_blank" style="display:inline-block;padding:${py}px ${px}px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:${fs}px;line-height:${lh}px;mso-line-height-rule:exactly;font-weight:${fw};color:${fg};text-decoration:none;border-radius:${r}px;${extra}"><span style="color:${fg};">${opts.labelHtml}</span></a></td></tr></table>`
}

/** The plain-text counterpart's first line. */
export const EMAIL_BRAND_TEXT = "Rip Packs City — www.rippackscity.com"
