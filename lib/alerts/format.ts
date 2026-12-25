// lib/alerts/format.ts
//
// Per-channel message formatting for alert deliveries. A sender groups the
// pending rows for one (owner, channel) and renders ONE digest message so a
// user with 8 matching deals gets a single notification, not 8.
//
// Pure formatting — no DB, no network. Safe to import anywhere server-side.

import { emailBrandHeader } from "@/lib/emails/brand";
import type { Delivery, DealPayload, FmvPayload, MflListingPayload, MflSquadPayload, WalletMovePayload } from "@/lib/alerts";
import { LISTINGS_HREF, listingAlertHeadline, listingAlertMore, listingAlertNote, listingAlertRows } from "@/lib/alerts/mfl-listing";
import { SQUAD_ALERT_NOTE, squadAlertHeadline, squadAlertHref, squadAlertMore, squadAlertRows } from "@/lib/alerts/mfl-squad-format";
import {
  moverHref, moverMove, moverSubline, moverTitle, walletHref, walletLabel,
  walletMoveHeadline, walletMoveMore, walletMoveSummary,
} from "@/lib/alerts/wallet-move-format";
import { marketplaceMomentUrl } from "@/lib/collections";
import { askAgeHours, askStampKind, fmtAskAge, isAskStale } from "@/lib/market/ask-freshness";
import { usdSignFirst } from "@/lib/usd-format"
import { fmtPer100, fmtVsLaunch } from "@/lib/packs/chase-odds"
import type { PackChasePayload } from "@/lib/packs/chase-alerts"
import { TELEGRAM_TEXT_LIMIT } from "@/lib/telegram-message"

const SITE = "https://www.rippackscity.com";

function isDeal(d: Delivery): d is Delivery & { payload: DealPayload } {
  return d.alert_kind === "deal";
}
function isFmv(d: Delivery): d is Delivery & { payload: FmvPayload } {
  return d.alert_kind === "fmv";
}
// Pack-chase watch fired (lib/packs/chase-alerts.ts). 'pack_digest' is the outbox kind.
function isPackChase(d: Delivery): d is Delivery & { payload: PackChasePayload } {
  return d.alert_kind === "pack_digest" && typeof (d.payload as { dist_id?: unknown })?.dist_id === "string";
}
// Whole-wallet alert (dispatch_wallet_move_alerts, 2026-12-20).
function isWalletMove(d: Delivery): d is Delivery & { payload: WalletMovePayload } {
  return d.alert_kind === "wallet_move" && Array.isArray((d.payload as { movers?: unknown })?.movers);
}
// MFL squad alert (dispatch_mfl_squad_alerts, 2026-12-24).
function isMflSquad(d: Delivery): d is Delivery & { payload: MflSquadPayload } {
  const p = d.payload as { players?: unknown; clubs?: unknown } | null;
  return d.alert_kind === "mfl_squad" && Array.isArray(p?.players) && Array.isArray(p?.clubs);
}
// MFL price alert (dispatch_mfl_listing_alerts, 2026-12-24).
function isMflListing(d: Delivery): d is Delivery & { payload: MflListingPayload } {
  return d.alert_kind === "mfl_listing" && Array.isArray((d.payload as { listings?: unknown } | null)?.listings);
}
function tierWord(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
/** "1 Legendary left in 18 sealed packs — 5.6 per 100 (launch 0.42, 13× launch rate)". A density, never a %. */
export function packChaseLine(p: PackChasePayload): string {
  return `${p.remaining.toLocaleString("en-US")} ${tierWord(p.tier)} left in ${p.unopened.toLocaleString("en-US")} sealed packs — ${fmtPer100(p.per100_now)} per 100 (launch ${fmtPer100(p.per100_launch)}, ${fmtVsLaunch(p.vs_launch)})`;
}
function packChaseUrl(p: PackChasePayload): string {
  return `${SITE}/nba-top-shot/pack/dist/${encodeURIComponent(p.dist_id)}`;
}

function money(n: number | null | undefined): string {
  const neg = usdSignFirst(n, money); if (neg !== null) return neg
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function pct(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `${Math.round(Number(n))}%`;
}
function absUrl(detail: string | null | undefined): string {
  if (!detail) return SITE;
  return detail.startsWith("http") ? detail : `${SITE}${detail}`;
}

export type Deal = DealPayload["deal"];

// ── Buy links go through a TRACKED redirect (audit_20260930) ─────────────────
// Every marketplace link in an alert is `/go/a/<delivery id>?l=buy|dapper`. That
// route re-derives the destination from the delivery row (nativeBuyLink / dapperUrl
// below — never from the URL, so it is not an open redirect), records the click in
// outbound_clicks (source "alert"), and 302s. Without it an alert-driven purchase is
// invisible: alert links went straight to the marketplace and logged nothing.
// The RPC detail link stays direct on purpose — it is the first link in a Telegram
// message, so it is the one the link-preview bot fetches.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function trackedHref(d: Delivery, kind: "buy" | "dapper", direct: string): string {
  // A delivery without a real id (never in production — the id is the row's PK)
  // keeps the direct link rather than a redirect that could not resolve.
  return UUID_RE.test(String(d.id ?? "")) ? `${SITE}/go/a/${d.id}?l=${kind}` : direct;
}

// ── Per-source field resolvers ───────────────────────────────────────────────
// The `deal` payload comes from two boards (edition-level + per-serial), so
// resolve the headline values with per-source fallback rather than assuming one
// shape. Per-serial deals carry ask_usd / serial_fmv_usd / moment_url; the
// edition-level board carries low_ask / fmv_usd / detail_url.

export function dealAsk(d: Deal): number | null | undefined {
  return d.ask_usd ?? d.low_ask;
}
export function dealFmv(d: Deal): number | null | undefined {
  return d.serial_fmv_usd ?? d.fmv_usd;
}
export function dealDetailUrl(d: Deal): string {
  return absUrl(d.moment_url ?? d.detail_url);
}
function dealSerialTag(d: Deal): string {
  if (d.serial_number === null || d.serial_number === undefined) return "";
  return `#${d.serial_number}`;
}
// Rarity tier — NBA/UFC tiers arrive as upper-case enums (RARE, LEGENDARY,
// EPIC); render title-cased ("Rare"). Pinnacle's "tier" column is actually
// its already-proper-cased variant (Colored Enamel, Golden) — leave mixed-case
// strings untouched so they don't get mangled to "Colored enamel".
function dealTier(d: Deal): string {
  if (!d.tier) return "";
  if (d.tier === d.tier.toUpperCase()) {
    return d.tier.charAt(0).toUpperCase() + d.tier.slice(1).toLowerCase();
  }
  return d.tier;
}
// Formal parallel / variant — the dispatcher sources real named values only
// (TS Galactic/Diced etc.; Pinnacle Colored Enamel/Golden/…), null for base, so
// the segment simply doesn't render on ordinary editions.
function dealParallel(d: Deal): string {
  const p = d.parallel;
  if (!p) return "";
  // Pinnacle's tier column already carries the variant, so don't double-print it
  // (TS parallels like Galactic/Diced differ from the RARE/LEGENDARY tier and
  // still render).
  if (d.tier && p.toLowerCase() === d.tier.toLowerCase()) return "";
  return p;
}
// Mint / circulation — "/222" style; omitted when unknown.
function dealMint(d: Deal): string {
  return d.circulation_count ? `/${d.circulation_count}` : "";
}
// "#1 · Rare · Set · Diced · /222 · Collection" — serial tag only on per-serial
// deals, collection_name only on edition-level deals (the serial board is
// TS-only). Tier + parallel + mint give the full edition identity a collector
// needs to value the deal.
function dealSubline(d: Deal): string {
  return [dealSerialTag(d), dealTier(d), d.set_name, dealParallel(d), dealMint(d), d.collection_name]
    .filter(Boolean)
    .join(" · ");
}

// Outbound native-marketplace buy link for the cheapest matching moment. Both
// TS per-serial deals AND AllDay edition deals carry the on-chain moment id
// (nft_id) — TS from its serial board, AllDay from allday_edition_floor_ask's
// floor_flow_id — so resolve the COLLECTION's native moment URL rather than
// hardcoding Top Shot. DB slugs arrive in two forms ('nba_top_shot' from the
// edition board, 'nba-top-shot' from the serial board), so normalize '_'→'-' to
// the registry id marketplaceMomentUrl expects. Pinnacle deals carry no nft_id,
// so they get no buy link (their detail page carries its own links).
const BUY_LABELS: Record<string, string> = {
  "nba-top-shot": "Top Shot",
  "nfl-all-day": "All Day",
  "laliga-golazos": "Golazos",
  "disney-pinnacle": "Pinnacle",
};
export function nativeBuyLink(d: Deal): { url: string; label: string } | null {
  if (!d.nft_id) return null;
  const regId = (d.collection_slug ?? "").replace(/_/g, "-");
  const url = marketplaceMomentUrl(regId, String(d.nft_id));
  if (!url) return null;
  return { url, label: BUY_LABELS[regId] ?? "Marketplace" };
}
// Dapper marketplace listing (per-serial deals only; already absolute).
export function dapperUrl(d: Deal): string | null {
  return d.listing_url && d.listing_url.startsWith("http") ? d.listing_url : null;
}
function dealTitle(d: Deal): string {
  return d.player_name || d.name || d.external_id || "Moment";
}

// ── Price-only deals carry NO FMV, and that is the point ─────────────────────
//
// A subscription that says only "≤ $0.60" has no FMV condition, so the scanner
// serves it from `edition_current_ask`, where fmv_usd / discount_pct are NULL by
// design (audit_20260816 — the FMV lateral measured 28s vs 320ms on the cheapest
// possible slice, for a column that is not a condition). Every render site below
// used to interpolate `${pct(discount_pct)} below FMV ${money(fmv)}`
// unconditionally, which on such a row reads "— below FMV —": an em-dash
// sentence that looks like a broken template, and invites the reader to think we
// know an FMV and failed to show it.
//
// ⚠ THE DISCRIMINATOR IS THE VALUE, NOT THE `price_only` FLAG, on purpose. The
// question this asks is "is there an FMV to state at all" — so it also covers a
// legacy deals-board row that arrives with a null FMV, which the flag would miss
// and render as an em-dash. The flag stays on the payload because it records the
// scanner's INTENT (no FMV was ever sought) for anyone reading a delivery row,
// but intent is not the same question as availability.
function hasFmvContext(d: Deal): boolean {
  const fmv = dealFmv(d);
  return fmv !== null && fmv !== undefined && Number.isFinite(Number(fmv));
}
// "25% below FMV $8.00", or null when there is no FMV to compare against.
function dealFmvClause(d: Deal): string | null {
  if (!hasFmvContext(d)) return null;
  return `${pct(d.discount_pct)} below FMV ${money(dealFmv(d))}`;
}
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ── The ask's AGE travels with the alert, and is said (2026-09-04) ───────────
//
// `ask_updated_at` was SELECTed by every view and function in the deal-alert
// chain and never used as a predicate or rendered — so "25% below FMV, go buy
// it" could be computed from an ask last seen 23 hours earlier (inbox
// 2026-08-29T1605Z: no freshness gate anywhere in the chain; an alert's output
// is silence, so a wrong one is unfalsifiable). Whether a stale ask should be
// DROPPED is a product threshold (Trevor's); saying how old it is is not.
//
// ⚠ Neutral wording on purpose: the stamp means "verified" on the Top Shot and
// Pinnacle branches and "listed" on the All Day branch, so a blended "checked N
// ago" would publish a new falsehood for a third of the board. "Seen" is true
// of all three. An unknown stamp renders NOTHING — it must not manufacture an
// age, and it must not read as fresh.
// Threshold and age formatting are the boards' own (`lib/market/ask-freshness`:
// 12 h, the marker every ask-age caption on the site already uses) so an alert
// and the board it points at cannot disagree about what "stale" means.
function askAgeClause(d: Deal, now: Date): string | null {
  const hours = askAgeHours(d.ask_updated_at, now.getTime());
  if (hours === null) return null;
  const h = Math.max(0, hours);
  const age = h < 1 ? `${Math.round(h * 60)}m` : fmtAskAge(h);
  // 2026-10-20: on a LISTED branch the stamp is when the seller POSTED the listing,
  // not when we last saw it — say "listed". (All Day was one until its board arm moved
  // to floor_ask_verified_at the same evening; it now reads "seen", like Top Shot.)
  if (askStampKind(d.collection_slug) === "listed") return `ask listed ${age} ago`;
  const stale = isAskStale(d.ask_updated_at, now.getTime());
  return `ask seen ${age} ago${stale ? " — may be gone" : ""}`;
}

// ── Telegram (HTML parse_mode) ───────────────────────────────────────────────

export function buildTelegramMessage(deliveries: Delivery[], now: Date = new Date()): string {
  const deals = deliveries.filter(isDeal);
  const fmvs = deliveries.filter(isFmv);
  const lines: string[] = [];

  if (deals.length) {
    lines.push(`🎯 <b>${deals.length} new deal${deals.length === 1 ? "" : "s"} match your alerts</b>`);
    for (const d of deals.slice(0, 20)) {
      const deal = d.payload.deal;
      const title = esc(dealTitle(deal));
      const sub = esc(dealSubline(deal));
      const native = nativeBuyLink(deal);
      const dapper = dapperUrl(deal);
      const buyLinks = [
        native ? `<a href="${trackedHref(d, "buy", native.url)}">Buy on ${native.label} ↗</a>` : "",
        dapper ? `<a href="${trackedHref(d, "dapper", dapper)}">Dapper ↗</a>` : "",
      ].filter(Boolean);
      lines.push(
        `\n<a href="${dealDetailUrl(deal)}">${title}</a>` +
          (sub ? `\n${sub}` : "") +
          `\n${money(dealAsk(deal))} ask${dealFmvClause(deal) ? ` · ${dealFmvClause(deal)}` : ""}` +
          (askAgeClause(deal, now) ? `\n${esc(askAgeClause(deal, now)!)}` : "") +
          (buyLinks.length ? `\n${buyLinks.join(" · ")}` : "")
      );
    }
    if (deals.length > 20) lines.push(`\n…and ${deals.length - 20} more.`);
  }

  if (fmvs.length) {
    if (lines.length) lines.push("");
    lines.push(`🔔 <b>${fmvs.length} FMV alert${fmvs.length === 1 ? "" : "s"} triggered</b>`);
    for (const d of fmvs.slice(0, 20)) {
      const p = d.payload;
      const title = esc(p.player_name || p.edition_key || "Edition");
      lines.push(`\n${title}\nAsk ${money(p.lowest_ask)} · FMV ${money(p.current_fmv)}`);
    }
  }

  for (const d of deliveries.filter(isWalletMove)) {
    const p = d.payload;
    if (lines.length) lines.push("");
    lines.push(`📈 <b>${esc(walletMoveHeadline(p))}</b>\n${esc(walletMoveSummary(p))}`);
    for (const m of p.movers) {
      const href = moverHref(m);
      const title = esc(moverTitle(m));
      const sub = moverSubline(m);
      lines.push(`\n${href ? `<a href="${href}">${title}</a>` : title}${sub ? `\n${esc(sub)}` : ""}\n${esc(moverMove(m))}`);
    }
    const more = walletMoveMore(p);
    lines.push(`\n${more ? `${esc(more)} · ` : ""}<a href="${walletHref(p)}">Open ${esc(walletLabel(p))} ↗</a>`);
  }

  for (const d of deliveries.filter(isMflSquad)) {
    const p = d.payload;
    if (lines.length) lines.push("");
    lines.push(`⚽ <b>${esc(squadAlertHeadline(p))}</b>`);
    for (const r of squadAlertRows(p)) lines.push(`\n<a href="${r.href}">${esc(r.title)}</a>${r.sub ? ` · ${esc(r.sub)}` : ""}\n${esc(r.move)}`);
    const more = squadAlertMore(p);
    lines.push(`\n${more ? `${esc(more)} · ` : ""}<a href="${squadAlertHref(p)}">Open the squad ↗</a>\n${esc(SQUAD_ALERT_NOTE)}`);
  }

  for (const d of deliveries.filter(isMflListing)) {
    const p = d.payload;
    if (lines.length) lines.push("");
    lines.push(`⚽ <b>${esc(listingAlertHeadline(p))}</b>`);
    for (const r of listingAlertRows(p)) lines.push(`\n<a href="${r.href}">${esc(r.title)}</a> · ${esc(r.price)}\n${esc(r.sub)}`);
    const more = listingAlertMore(p);
    lines.push(`\n${more ? `${esc(more)} · ` : ""}<a href="${LISTINGS_HREF}">MFL listings ↗</a>\n${esc(listingAlertNote(p))}`);
  }

  const chases = deliveries.filter(isPackChase);
  if (chases.length) {
    if (lines.length) lines.push("");
    lines.push(`📦 <b>${chases.length} pack chase alert${chases.length === 1 ? "" : "s"}</b>`);
    for (const d of chases.slice(0, 20)) {
      const p = d.payload;
      lines.push(`\n<a href="${packChaseUrl(p)}">${esc(p.title)}</a>\n${esc(packChaseLine(p))}`);
    }
  }

  lines.push(`\n\nManage: ${SITE}/alerts`);
  return lines.join("\n");
}

// ── Discord embeds (max 10 per message) ──────────────────────────────────────

const RPC_RED = 0xe03a2f;

export function buildDiscordEmbeds(deliveries: Delivery[], now: Date = new Date()): any[] {
  const embeds: any[] = [];
  for (const d of deliveries.slice(0, 10)) {
    if (isDeal(d)) {
      const deal = d.payload.deal;
      const native = nativeBuyLink(deal);
      const dapper = dapperUrl(deal);
      // Discord embed field VALUES render markdown links; field NAMES don't.
      // FMV + Discount are OMITTED, not em-dashed, on a price-only deal — a
      // field reading "—" is worse than an absent field. See dealFmvClause.
      const fields: any[] = [{ name: "Ask", value: money(dealAsk(deal)), inline: true }];
      if (hasFmvContext(deal)) {
        fields.push({ name: "FMV", value: money(dealFmv(deal)), inline: true });
        fields.push({ name: "Discount", value: pct(deal.discount_pct), inline: true });
      }
      const buyLinks = [
        native ? `[${native.label} ↗](${trackedHref(d, "buy", native.url)})` : "",
        dapper ? `[Dapper ↗](${trackedHref(d, "dapper", dapper)})` : "",
      ].filter(Boolean);
      if (buyLinks.length) fields.push({ name: "Buy", value: buyLinks.join(" · "), inline: true });
      // The ask's age, when known — a 23-hour-old ask is a different claim from
      // a 5-minute-old one, and the reader is about to act on it.
      const askAge = askAgeClause(deal, now);
      if (askAge) {
        const listed = askAge.startsWith("ask listed ");
        fields.push({ name: listed ? "Ask listed" : "Ask seen", value: askAge.replace(/^ask (seen|listed) /, ""), inline: true });
      }
      embeds.push({
        title: dealTitle(deal),
        url: dealDetailUrl(deal),
        description: dealSubline(deal) || undefined,
        color: RPC_RED,
        thumbnail: deal.thumbnail_url ? { url: absUrl(deal.thumbnail_url) } : undefined,
        fields,
        footer: { text: "Rip Packs City · /alerts to manage" },
      });
    } else if (isFmv(d)) {
      const p = d.payload;
      embeds.push({
        title: p.player_name || p.edition_key || "FMV alert",
        color: RPC_RED,
        fields: [
          { name: "Ask", value: money(p.lowest_ask), inline: true },
          { name: "FMV", value: money(p.current_fmv), inline: true },
        ],
        footer: { text: "Rip Packs City · /alerts to manage" },
      });
    } else if (isWalletMove(d)) {
      const p = d.payload;
      const rows = p.movers.map((m) => {
        const href = moverHref(m);
        const sub = moverSubline(m);
        return `${href ? `[${moverTitle(m)}](${href})` : moverTitle(m)}${sub ? ` · ${sub}` : ""}\n${moverMove(m)}`;
      });
      const more = walletMoveMore(p);
      embeds.push({
        title: walletMoveHeadline(p),
        url: walletHref(p),
        description: [walletMoveSummary(p), "", ...rows, ...(more ? ["", more] : [])].join("\n").slice(0, 4000),
        color: RPC_RED,
        footer: { text: "Rip Packs City · /alerts to manage" },
      });
    } else if (isMflSquad(d)) {
      const p = d.payload;
      const more = squadAlertMore(p);
      const rows = squadAlertRows(p).map((r) => `[${r.title}](${r.href})${r.sub ? ` · ${r.sub}` : ""}\n${r.move}`);
      embeds.push({
        title: squadAlertHeadline(p).slice(0, 256),
        url: squadAlertHref(p),
        description: [...rows, ...(more ? ["", more] : []), "", SQUAD_ALERT_NOTE].join("\n").slice(0, 4000),
        color: RPC_RED,
        footer: { text: "Rip Packs City · /alerts to manage" },
      });
    } else if (isMflListing(d)) {
      const p = d.payload;
      const more = listingAlertMore(p);
      const rows = listingAlertRows(p).map((r) => `[${r.title}](${r.href}) · **${r.price}**\n${r.sub}`);
      embeds.push({
        title: listingAlertHeadline(p).slice(0, 256),
        url: LISTINGS_HREF,
        description: [...rows, ...(more ? ["", more] : []), "", listingAlertNote(p)].join("\n").slice(0, 4000),
        color: RPC_RED,
        footer: { text: "Rip Packs City · /alerts to manage" },
      });
    } else if (isPackChase(d)) {
      const p = d.payload;
      embeds.push({
        title: p.title,
        url: packChaseUrl(p),
        description: packChaseLine(p),
        color: RPC_RED,
        footer: { text: "Rip Packs City · /alerts to manage" },
      });
    }
  }
  return embeds;
}

// ── Email (Resend) ───────────────────────────────────────────────────────────

export function buildEmailMessage(deliveries: Delivery[], now: Date = new Date(), opts: { pauseUrl?: string | null } = {}): {
  subject: string;
  html: string;
  text: string;
} {
  const deals = deliveries.filter(isDeal);
  const fmvs = deliveries.filter(isFmv);
  const chases = deliveries.filter(isPackChase);
  const wallets = deliveries.filter(isWalletMove);
  const squads = deliveries.filter(isMflSquad);
  const listings = deliveries.filter(isMflListing);
  const total = deals.length + fmvs.length + chases.length + wallets.length + squads.length + listings.length;

  const subject =
    wallets.length === 1 && total === 1
      ? walletMoveHeadline(wallets[0].payload)
      : squads.length === 1 && total === 1
      ? squadAlertHeadline(squads[0].payload)
      : listings.length === 1 && total === 1
      ? listingAlertHeadline(listings[0].payload)
      : chases.length && chases.length === total
      ? `${chases.length} pack chase alert${chases.length === 1 ? "" : "s"} from Rip Packs City`
      : deals.length && deals.length === total
      ? `${deals.length} new deal${deals.length === 1 ? "" : "s"} match your Rip Packs City alert`
      : `${total} Rip Packs City alert${total === 1 ? "" : "s"}`;

  const dealRows = deals
    .map((d) => {
      const deal = d.payload.deal;
      const native = nativeBuyLink(deal);
      const dapper = dapperUrl(deal);
      const thumb = deal.thumbnail_url
        ? `<img src="${absUrl(deal.thumbnail_url)}" width="48" height="48" style="border-radius:8px;display:block;" alt=""/>`
        : "";
      const buyLinks = [
        native
          ? `<a href="${trackedHref(d, "buy", native.url)}" style="color:#e55a4c;font-size:12px;font-weight:700;text-decoration:none;">Buy on ${native.label} ↗</a>`
          : "",
        dapper
          ? `<a href="${trackedHref(d, "dapper", dapper)}" style="color:#e55a4c;font-size:12px;font-weight:700;text-decoration:none;">Dapper ↗</a>`
          : "",
      ].filter(Boolean);
      return `
        <tr>
          <td style="padding:12px 0;border-bottom:1px solid #27272a;vertical-align:top;width:60px;">${thumb}</td>
          <td style="padding:12px 0;border-bottom:1px solid #27272a;">
            <a href="${dealDetailUrl(deal)}" style="color:#fafafa;font-weight:700;text-decoration:none;font-size:15px;">${esc(dealTitle(deal))}</a>
            <div style="color:rgba(255,255,255,0.5);font-size:12px;margin-top:2px;">${esc(dealSubline(deal))}</div>
            ${buyLinks.length ? `<div style="margin-top:4px;">${buyLinks.join(' <span style="color:rgba(255,255,255,0.5);">·</span> ')}</div>` : ""}
          </td>
          <td style="padding:12px 0;border-bottom:1px solid #27272a;text-align:right;white-space:nowrap;">
            <div style="color:#34d399;font-weight:800;font-size:15px;">${money(dealAsk(deal))}</div>
            ${dealFmvClause(deal) ? `<div style="color:rgba(255,255,255,0.5);font-size:12px;">${dealFmvClause(deal)}</div>` : ""}
            ${askAgeClause(deal, now) ? `<div style="color:rgba(255,255,255,0.5);font-size:12px;">${esc(askAgeClause(deal, now)!)}</div>` : ""}
          </td>
        </tr>`;
    })
    .join("");

  const fmvRows = fmvs
    .map((d) => {
      const p = d.payload;
      return `
        <tr>
          <td style="padding:12px 0;border-bottom:1px solid #27272a;">
            <span style="color:#fafafa;font-weight:700;font-size:15px;">${esc(p.player_name || p.edition_key || "Edition")}</span>
          </td>
          <td style="padding:12px 0;border-bottom:1px solid #27272a;text-align:right;white-space:nowrap;">
            <div style="color:#34d399;font-weight:800;">${money(p.lowest_ask)}</div>
            <div style="color:rgba(255,255,255,0.5);font-size:12px;">FMV ${money(p.current_fmv)}</div>
          </td>
        </tr>`;
    })
    .join("");

  const chaseRows = chases
    .map((d) => {
      const p = d.payload;
      return `
        <tr>
          <td style="padding:12px 0;border-bottom:1px solid #27272a;">
            <a href="${packChaseUrl(p)}" style="color:#fafafa;font-weight:700;text-decoration:none;font-size:15px;">${esc(p.title)}</a>
            <div style="color:rgba(255,255,255,0.5);font-size:12px;margin-top:2px;">${esc(packChaseLine(p))}</div>
          </td>
        </tr>`;
    })
    .join("");

  const walletBlocks = wallets
    .map((d) => {
      const p = d.payload;
      const rows = p.movers
        .map((m) => {
          const href = moverHref(m);
          const title = esc(moverTitle(m));
          const sub = moverSubline(m);
          const up = Number(m.pct) > 0;
          return `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #27272a;">
            ${href ? `<a href="${href}" style="color:#fafafa;font-weight:700;text-decoration:none;font-size:15px;">${title}</a>` : `<span style="color:#fafafa;font-weight:700;font-size:15px;">${title}</span>`}
            ${sub ? `<div style="color:rgba(255,255,255,0.5);font-size:12px;margin-top:2px;">${esc(sub)}</div>` : ""}
          </td>
          <td style="padding:10px 0;border-bottom:1px solid #27272a;text-align:right;white-space:nowrap;">
            <div style="color:${up ? "#34d399" : "#f87171"};font-weight:800;font-family:ui-monospace,Menlo,monospace;">${esc(moverMove(m))}</div>
          </td>
        </tr>`;
        })
        .join("");
      const more = walletMoveMore(p);
      return `<div style="margin-top:16px;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.5);font-weight:700;">${esc(walletLabel(p))}</div>
          <div style="color:rgba(255,255,255,0.7);font-size:13px;margin-top:4px;">${esc(walletMoveHeadline(p))} · ${esc(walletMoveSummary(p))}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
          <div style="margin-top:8px;font-size:12px;">${more ? `<span style="color:rgba(255,255,255,0.5);">${esc(more)} · </span>` : ""}<a href="${walletHref(p)}" style="color:#e55a4c;font-weight:700;text-decoration:none;">Open ${esc(walletLabel(p))} ↗</a></div>
          <div style="color:rgba(255,255,255,0.55);font-size:11px;margin-top:4px;">Prices are Rip Packs City FMV per Moment, compared with the last time we told you about each one.</div>`;
    })
    .join("");

  const squadBlocks = squads
    .map((d) => {
      const p = d.payload;
      const more = squadAlertMore(p);
      const rows = squadAlertRows(p)
        .map((r) => `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #27272a;">
            <a href="${r.href}" style="color:#fafafa;font-weight:700;text-decoration:none;font-size:15px;">${esc(r.title)}</a>
            ${r.sub ? `<div style="color:rgba(255,255,255,0.5);font-size:12px;margin-top:2px;">${esc(r.sub)}</div>` : ""}
          </td>
          <td style="padding:10px 0 10px 8px;border-bottom:1px solid #27272a;text-align:right;white-space:nowrap;width:1%;">
            <div style="color:${r.good ? "#34d399" : "#f87171"};font-weight:800;font-family:ui-monospace,Menlo,monospace;">${esc(r.move)}</div>
          </td>
        </tr>`)
        .join("");
      return `<div style="margin-top:16px;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.5);font-weight:700;">MFL squad</div>
          ${total > 1 ? `<div style="color:rgba(255,255,255,0.7);font-size:13px;margin-top:4px;">${esc(squadAlertHeadline(p))}</div>` : ""}
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
          <div style="margin-top:8px;font-size:12px;">${more ? `<span style="color:rgba(255,255,255,0.5);">${esc(more)} · </span>` : ""}<a href="${squadAlertHref(p)}" style="color:#e55a4c;font-weight:700;text-decoration:none;">Open the squad ↗</a></div>
          <div style="color:rgba(255,255,255,0.55);font-size:11px;margin-top:4px;">${esc(SQUAD_ALERT_NOTE)}</div>`;
    })
    .join("");

  const listingBlocks = listings
    .map((d) => {
      const p = d.payload;
      const more = listingAlertMore(p);
      const rows = listingAlertRows(p)
        .map((r) => `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #27272a;">
            <a href="${r.href}" style="color:#fafafa;font-weight:700;text-decoration:none;font-size:15px;">${esc(r.title)}</a>
            <div style="color:rgba(255,255,255,0.5);font-size:12px;margin-top:2px;">${esc(r.sub)}</div>
          </td>
          <td style="padding:10px 0 10px 8px;border-bottom:1px solid #27272a;text-align:right;white-space:nowrap;width:1%;">
            <div style="color:#fafafa;font-weight:800;font-family:ui-monospace,Menlo,monospace;">${esc(r.price)}</div>
          </td>
        </tr>`)
        .join("");
      return `<div style="margin-top:16px;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.5);font-weight:700;">MFL listings</div>
          ${total > 1 ? `<div style="color:rgba(255,255,255,0.7);font-size:13px;margin-top:4px;">${esc(listingAlertHeadline(p))}</div>` : ""}
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
          <div style="margin-top:8px;font-size:12px;">${more ? `<span style="color:rgba(255,255,255,0.5);">${esc(more)} · </span>` : ""}<a href="${LISTINGS_HREF}" style="color:#e55a4c;font-weight:700;text-decoration:none;">MFL listings ↗</a></div>
          <div style="color:rgba(255,255,255,0.55);font-size:11px;margin-top:4px;">${esc(listingAlertNote(p))}</div>`;
    })
    .join("");

  const html = `<!doctype html><html><head><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head><body style="margin:0;background:#0a0a0a;color:#fafafa;font-family:-apple-system,Segoe UI,Roboto,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#18181b;border:1px solid #27272a;border-radius:14px;">
        <tr><td style="padding:28px 28px 8px 28px;">
          ${emailBrandHeader({ subtitle: wallets.length && total === wallets.length ? "Wallet alert" : squads.length && total === squads.length ? "Squad alert" : listings.length && total === listings.length ? "Price alert" : "Deal alert" })}
          <h1 style="margin:0 0 4px 0;font-size:22px;">${esc(subject)}</h1>
        </td></tr>
        <tr><td style="padding:8px 28px 24px 28px;">
          ${deals.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${dealRows}</table>` : ""}
          ${chases.length ? `<div style="margin-top:16px;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.5);font-weight:700;">Pack chase</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${chaseRows}</table>` : ""}
          ${wallets.length ? walletBlocks : ""}
          ${squads.length ? squadBlocks : ""}
          ${listings.length ? listingBlocks : ""}
          ${fmvs.length ? `<div style="margin-top:16px;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.5);font-weight:700;">FMV alerts</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${fmvRows}</table>` : ""}
          <p style="margin:22px 0 0 0;text-align:center;">
            <a href="${SITE}/alerts" style="color:rgba(255,255,255,0.55);font-size:12px;text-decoration:underline;">Manage your alerts</a>
            ${opts.pauseUrl ? `<span style="color:rgba(255,255,255,0.55);font-size:12px;"> · </span><a href="${esc(opts.pauseUrl)}" style="color:rgba(255,255,255,0.55);font-size:12px;text-decoration:underline;">Pause alert emails</a>` : ""}
          </p>
          <p style="margin:10px 0 0 0;text-align:center;color:rgba(255,255,255,0.55);font-size:11px;line-height:1.5;">
            You get this because you turned on email alerts at Rip Packs City. Rip Packs City is read-only collector intelligence; nothing here is financial advice.
          </p>
        </td></tr>
      </table>
    </td></tr></table>
  </body></html>`;

  const textLines: string[] = [subject, ""];
  for (const d of deals) {
    const deal = d.payload.deal;
    const native = nativeBuyLink(deal);
    const dapper = dapperUrl(deal);
    const sub = dealSubline(deal);
    const clause = dealFmvClause(deal);
    textLines.push(`• ${dealTitle(deal)}${sub ? ` (${sub})` : ""} — ${money(dealAsk(deal))}${clause ? ` (${clause})` : ""}`);
    textLines.push(`  Details: ${dealDetailUrl(deal)}`);
    if (native) textLines.push(`  Buy on ${native.label}: ${trackedHref(d, "buy", native.url)}`);
    if (dapper) textLines.push(`  Dapper: ${trackedHref(d, "dapper", dapper)}`);
  }
  for (const d of fmvs) {
    const p = d.payload;
    textLines.push(`• ${p.player_name || p.edition_key} — ask ${money(p.lowest_ask)} / FMV ${money(p.current_fmv)}`);
  }
  for (const d of wallets) {
    const p = d.payload;
    textLines.push(`${walletMoveHeadline(p)} (${walletMoveSummary(p)})`);
    for (const m of p.movers) {
      const sub = moverSubline(m);
      textLines.push(`• ${moverTitle(m)}${sub ? ` (${sub})` : ""} — ${moverMove(m)}`);
    }
    const more = walletMoveMore(p);
    if (more) textLines.push(more);
    textLines.push(`  Open ${walletLabel(p)}: ${walletHref(p)}`);
  }
  for (const d of squads) {
    const p = d.payload;
    textLines.push(squadAlertHeadline(p));
    for (const r of squadAlertRows(p)) textLines.push(`• ${r.title}${r.sub ? ` (${r.sub})` : ""}: ${r.move}`);
    const more = squadAlertMore(p);
    if (more) textLines.push(more);
    textLines.push(`  Open the squad: ${squadAlertHref(p)}`, `  ${SQUAD_ALERT_NOTE}`);
  }
  for (const d of listings) {
    const p = d.payload;
    textLines.push(listingAlertHeadline(p));
    for (const r of listingAlertRows(p)) textLines.push(`• ${r.title} (${r.sub}): ${r.price}`, `  ${r.href}`);
    const more = listingAlertMore(p);
    if (more) textLines.push(more);
    textLines.push(`  MFL listings: ${LISTINGS_HREF}`, `  ${listingAlertNote(p)}`);
  }
  for (const d of chases) {
    const p = d.payload;
    textLines.push(`• ${p.title} — ${packChaseLine(p)}`);
    textLines.push(`  Details: ${packChaseUrl(p)}`);
  }
  textLines.push("", `Manage: ${SITE}/alerts`);
  if (opts.pauseUrl) textLines.push(`Pause alert emails: ${opts.pauseUrl}`);

  return { subject, html, text: textLines.join("\n") };
}

// ── Batching (2026-11-07 review) ─────────────────────────────────────────────
// Discord renders at most 10 embeds per message and the Telegram builder at most
// 20 rows per section, then fitTelegramText cuts at 4,096 chars — but the sender
// marked EVERY claimed delivery in the group as sent, so a user owed 30 alerts
// saw 10 and the other 20 were recorded delivered. Split a group into messages
// that render every row they carry; the sender marks a row sent only with ITS
// message.
export const DISCORD_EMBEDS_PER_MESSAGE = 10
const TELEGRAM_ROWS_PER_MESSAGE = 20

export function messageBatches(channel: "email" | "telegram" | "discord", group: Delivery[], now: Date = new Date()): Delivery[][] {
  if (group.length === 0) return []
  if (channel === "email") return [group]
  if (channel === "discord") {
    const out: Delivery[][] = []
    for (let i = 0; i < group.length; i += DISCORD_EMBEDS_PER_MESSAGE) out.push(group.slice(i, i + DISCORD_EMBEDS_PER_MESSAGE))
    return out
  }
  // telegram: greedy — add rows while the rendered text still fits, one row minimum
  const out: Delivery[][] = []
  let cur: Delivery[] = []
  for (const d of group) {
    const next = [...cur, d]
    if (cur.length > 0 && (next.length > TELEGRAM_ROWS_PER_MESSAGE || buildTelegramMessage(next, now).length > TELEGRAM_TEXT_LIMIT)) {
      out.push(cur)
      cur = [d]
    } else {
      cur = next
    }
  }
  if (cur.length) out.push(cur)
  return out
}

