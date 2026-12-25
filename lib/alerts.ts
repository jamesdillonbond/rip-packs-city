// lib/alerts.ts
//
// Server-only helper around the omni-channel alerts foundation (notification
// channels, deal subscriptions, the delivery outbox). Every mutation goes
// through the SECURITY DEFINER DB functions via the service-role client; those
// functions are REVOKEd from anon/authenticated, so this file is the only way
// to reach them.
//
// Security invariant (mirrors lib/rewards.ts): the owner_key is ALWAYS the
// session-resolved user id (requireUser().id as text) — never a value taken
// from request input. A subscription/channel body carries only filter prefs
// and the channel name; it never names another user.
//
// NEVER import this file into a "use client" component: it references the
// service-role Supabase client (SUPABASE_SERVICE_ROLE_KEY).

import { supabaseAdmin as supabase } from "@/lib/supabase";
import type { MflItemChanges } from "@/lib/flow-items/mfl-changes";
import type { MflListingCriteria } from "@/lib/alerts/mfl-listing";

export type Channel = "email" | "telegram" | "discord";
export const CHANNELS: Channel[] = ["email", "telegram", "discord"];
export function isChannel(v: unknown): v is Channel {
  return typeof v === "string" && (CHANNELS as string[]).includes(v);
}

// ── Channel linking ────────────────────────────────────────────────────────

// Register / refresh a pending link for (owner, channel). Returns a one-time
// 8-char code (15-min TTL). For email pass the address as channelUserId; for
// telegram/discord leave it null (the bot supplies the platform id on claim).
export async function createChannelLinkCode(
  ownerKey: string,
  channel: Channel,
  channelUserId?: string | null
) {
  const { data, error } = await (supabase as any).rpc("create_channel_link_code", {
    p_owner_key: ownerKey,
    p_channel: channel,
    p_channel_user_id: channelUserId ?? null,
  });
  if (error) {
    console.log("[alerts] create_channel_link_code err", channel, error.message);
    return null;
  }
  return data as { ok: boolean; channel: string; code: string; expires_at: string };
}

// Bind a platform identity to the pending link (the bot, or the email-verify
// route, calls this). Returns { ok, owner_key, channel } or { error }.
export async function claimChannelLink(
  channel: Channel,
  channelUserId: string,
  channelUsername: string | null,
  code: string
) {
  const { data, error } = await (supabase as any).rpc("claim_channel_link", {
    p_channel: channel,
    p_channel_user_id: channelUserId,
    p_channel_username: channelUsername,
    p_code: code,
  });
  if (error) {
    console.log("[alerts] claim_channel_link err", channel, error.message);
    return { error: "server_error" as const };
  }
  return data as { ok?: boolean; owner_key?: string; channel?: string; error?: string };
}

// Inbound bot message -> which RPC user. Touches last_used_at.
export async function resolveChannelOwner(channel: Channel, channelUserId: string) {
  const { data, error } = await (supabase as any).rpc("resolve_channel_owner", {
    p_channel: channel,
    p_channel_user_id: channelUserId,
  });
  if (error) {
    console.log("[alerts] resolve_channel_owner err", channel, error.message);
    return { linked: false as const };
  }
  return data as { linked: boolean; owner_key?: string };
}

// Resolve a linked bot DM to the user's lowercased Top Shot username, for
// concierge personalization. Mirrors the value /api/support-chat uses as
// ownerKey (the lowercased TS handle, from allow_list.username). Here the input
// is the bot channel id, so we go channel -> owner_key (auth uid) -> the user's
// saved-wallet username (lowercased), falling back to their profile_bio handle.
// Returns null for unlinked/unknown users so the concierge keeps its generic
// behavior. Best-effort: never throws.
export async function resolveChannelOwnerUsername(
  channel: Channel,
  channelUserId: string
): Promise<string | null> {
  try {
    const owner = await resolveChannelOwner(channel, channelUserId);
    if (!owner.linked || !owner.owner_key) return null;
    const { data: sw } = await supabase
      .from("saved_wallets")
      .select("username")
      .eq("user_id", owner.owner_key)
      .not("username", "is", null)
      .order("pinned_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (sw?.username) return String(sw.username).toLowerCase();
    const { data: pb } = await supabase
      .from("profile_bio")
      .select("username")
      .eq("user_id", owner.owner_key)
      .not("username", "is", null)
      .limit(1)
      .maybeSingle();
    return pb?.username ? String(pb.username).toLowerCase() : null;
  } catch (e) {
    console.log("[alerts] resolveChannelOwnerUsername err", channel, e instanceof Error ? e.message : String(e));
    return null;
  }
}

// All verified channel targets for a user (optionally one channel).
// 2026-11-14: a failed lookup THROWS. It returned [], which the pack-chase
// dispatcher counted as "no linked channel" and logged ok:true — a dead lookup
// read as users who had not linked anything.
export async function getOwnerChannelTargets(ownerKey: string, channel?: Channel) {
  const { data, error } = await (supabase as any).rpc("get_owner_channel_targets", {
    p_owner_key: ownerKey,
    p_channel: channel ?? null,
  });
  if (error) {
    console.log("[alerts] get_owner_channel_targets err", error.message);
    throw new Error(`get_owner_channel_targets: ${error.message}`);
  }
  return (data ?? []) as Array<{
    channel: Channel;
    channel_user_id: string;
    channel_username: string | null;
  }>;
}

// ── Deal-subscription preview ────────────────────────────────────────────────

// "You'd get N deals right now" — also the backing matcher the dispatcher uses.
export async function buildDealAlertsForSubscription(subscriptionId: string) {
  const { data, error } = await (supabase as any).rpc(
    "build_deal_alerts_for_subscription",
    { p_subscription_id: subscriptionId }
  );
  if (error) {
    console.log("[alerts] build_deal_alerts err", error.message);
    return null;
  }
  return data as { deals_count: number; deals: any[] } | null;
}

// ── Dispatch + outbox ────────────────────────────────────────────────────────

export async function dispatchDueDealAlerts(max = 1000) {
  const { data, error } = await (supabase as any).rpc("dispatch_due_deal_alerts", {
    p_max: max,
  });
  if (error) return { error: error.message };
  // ⚠ The `*_unconfirmed` counts are the SUPPRESSION, and they are read rather
  // than ignored on purpose (audit_20260912). The scanners refuse to build an
  // alert from an ask nobody has re-confirmed inside ASK_STALE_HOURS; without a
  // number for how many rows that hid, "the alerts went quiet" is
  // indistinguishable from "86% of the Top Shot board is unconfirmed because the
  // upstream ask lane is nine days behind". Fixing a guard without fixing the
  // field an observer keys on leaves the incidence unmeasurable.
  return data as {
    subscriptions_scanned: number;
    enqueued: number;
    serial_enqueued?: number;
    deal_pool_size?: number;
    price_pool_size?: number;
    serial_pool_size?: number;
    skipped?: string;
    deal_pool_unconfirmed?: number;
    price_pool_unconfirmed?: number;
    serial_pool_unconfirmed?: number;
  };
}

export async function dispatchTriggeredFmvAlerts(max = 200) {
  const { data, error } = await (supabase as any).rpc("dispatch_triggered_fmv_alerts", {
    p_max: max,
  });
  if (error) return { error: error.message };
  return data as { scanned: number; eligible?: number; enqueued: number; suppressed_unchanged?: number; rearmed?: number };
}

// Whole-wallet alerts (2026-12-20, Trevor: "Alerts on a whole wallet"). One
// wallet_move_alerts row per saved wallet; public.dispatch_wallet_move_alerts checks
// each at most once every 20 h against the FMV the reader was last told about, and
// enqueues ONE 'wallet_move' delivery per verified channel when anything held moved
// by move_pct or more. See supabase/migrations/*_audit_20261220_wallet_move_alerts.sql.
// p_max is small on purpose: a cold whale wallet took 11.6 s to baseline, and the
// function also stops starting new wallets after 12 s (`stopped_early`).
export async function dispatchWalletMoveAlerts(max = 3) {
  const { data, error } = await (supabase as any).rpc("dispatch_wallet_move_alerts", {
    p_max: max,
  });
  if (error) return { error: error.message };
  return data as {
    scanned: number;
    eligible?: number;
    seeded?: number;
    quiet?: number;
    fired?: number;
    enqueued: number;
    no_channel?: number;
    empty_wallet?: number;
    stopped_early?: boolean;
  };
}

// MFL squad alerts (2026-12-24). One mfl_squad_alerts row per saved wallet; the function reads the rating and
// division changes the morning jobs logged, waits an hour for the batch to settle, and enqueues ONE 'mfl_squad'
// delivery per verified channel. See supabase/migrations/*_audit_20261224_mfl_squad_alerts.sql.
export async function dispatchMflSquadAlerts(max = 50) {
  const { data, error } = await (supabase as any).rpc("dispatch_mfl_squad_alerts", { p_max: max });
  if (error) return { error: error.message };
  return data as {
    scanned: number;
    eligible?: number;
    quiet?: number;
    fired?: number;
    enqueued: number;
    no_channel?: number;
    no_squad?: number;
    stale_squad?: number;
    stopped_early?: boolean;
    skipped?: string;
  };
}

// MFL price alerts (2026-12-24). Over the listings MFL's API gave the twice-daily read; one 'mfl_listing' delivery
// per verified channel. See supabase/migrations/*_audit_20261224_mfl_listing_alerts.sql.
export async function dispatchMflListingAlerts(max = 100) {
  const { data, error } = await (supabase as any).rpc("dispatch_mfl_listing_alerts", { p_max: max });
  if (error) return { error: error.message };
  return data as {
    scanned: number;
    eligible?: number;
    quiet?: number;
    fired?: number;
    enqueued: number;
    no_channel?: number;
    stopped_early?: boolean;
    skipped?: string;
  };
}

// Atomically claim a batch of pending deliveries for one channel (status ->
// 'sending'). A per-channel sender drains this, then marks each row.
export async function claimPendingDeliveries(channel: Channel, max = 50) {
  const { data, error } = await (supabase as any).rpc("claim_pending_deliveries", {
    p_channel: channel,
    p_max: max,
  });
  // ⚠ A failed claim is NOT an empty outbox (2026-09-26). Returning `[]` here made
  // alerts-send log ok:true / sent:0 — identical to a quiet queue — for as long as
  // the RPC kept failing, so every user alert could go silent behind a green run.
  // Throw: the sender already records a thrown claim as ok=false, per channel.
  if (error) {
    throw new Error(`claim_pending_deliveries (${channel}): ${error.message}`);
  }
  return data as { channel: Channel; count: number; deliveries: Delivery[] };
}

/**
 * Returns whether the mark LANDED (2026-11-07 review). It still never throws, but
 * the sender counts a delivery as sent only when this is true — a swallowed error
 * plus an unconditional `sent++` published a failed write as a sent alert (R120).
 */
export async function markDeliverySent(id: string): Promise<boolean> {
  const { error } = await (supabase as any).rpc("mark_delivery_sent", { p_id: id });
  if (error) console.log("[alerts] mark_delivery_sent err", error.message);
  return !error;
}

export async function markDeliveryFailed(id: string, errMsg: string): Promise<boolean> {
  const { error } = await (supabase as any).rpc("mark_delivery_failed", {
    p_id: id,
    p_error: errMsg.slice(0, 500),
  });
  if (error) console.log("[alerts] mark_delivery_failed err", error.message);
  return !error;
}

// ── Shapes ───────────────────────────────────────────────────────────────────

// One `deal` payload covers BOTH deal sources the dispatcher enqueues, since
// both insert with alert_kind='deal':
//   • edition-level  — build_deal_alerts_for_subscription / cross_collection_deals_board
//   • per-serial      — topshot_serial_deal_alerts_for_subscription / topshot_underpriced_serials_board
// The shared fields are present on both; the rest are source-specific (optional).
// The formatter (lib/alerts/format.ts) resolves the headline ask/FMV/detail-url
// with per-source fallbacks rather than branching on a discriminator.
export interface DealPayload {
  subscription_id: string;
  label: string | null;
  deal: {
    // ── Shared ──
    external_id: string;
    player_name: string | null;
    set_name: string | null;
    tier: string | null;
    parallel: string | null; // formal parallel/variant (TS Galactic/Diced, Pinnacle variant); null for base
    collection_slug: string | null;
    circulation_count: number | null;
    confidence: string | null;
    discount_pct: number | null;
    discount_usd: number | null;
    thumbnail_url: string | null;

    // True when the scanner served this row from `edition_current_ask` because
    // the subscription asked ONLY for a price (max_price with min_discount 0).
    // Such rows carry fmv_usd / discount_pct NULL by design — see
    // audit_20260816_price_only_alerts. Records the scanner's INTENT; the
    // renderer discriminates on whether an FMV exists, which is a different
    // question (see `hasFmvContext` in lib/alerts/format.ts).
    price_only?: boolean | null;

    // ── Edition-level (cross_collection_deals_board) ──
    name?: string | null;
    collection_name?: string | null;
    fmv_usd?: number | null;
    low_ask?: number | null;
    detail_url?: string | null;
    ask_updated_at?: string | null;

    // ── Per-serial (topshot_underpriced_serials_board) ──
    nft_id?: string | null;
    serial_number?: number | null;
    kind?: string | null; // 'first' (#1) | 'perfect'
    ask_usd?: number | null;
    serial_fmv_usd?: number | null; // serial-adjusted FMV; discount_pct is vs this
    edition_fmv_usd?: number | null; // base-edition FMV (secondary context)
    estimate_quality?: string | null;
    listing_url?: string | null; // absolute (Dapper)
    moment_url?: string | null; // relative RPC /moment/<nft_id>
  };
}

export interface FmvPayload {
  alert_id: string | number;
  edition_key: string | null;
  player_name: string | null;
  set_name: string | null;
  alert_type: string | null;
  threshold: number | null;
  current_fmv: number | null;
  lowest_ask: number | null;
  confidence: string | null;
}

// One Moment edition in a wallet that moved since the reader was last told about it.
export interface WalletMover {
  collection_id: string;
  edition_key: string;
  player_name: string | null;
  set_name: string | null;
  tier: string | null;
  qty: number;
  from_usd: number;
  to_usd: number;
  pct: number;
  since: string | null;
}

// 'wallet_move' payload (dispatch_wallet_move_alerts). `movers` holds at most 10,
// biggest dollar move first; `movers_count` is the full count.
export interface WalletMovePayload {
  alert_id: string;
  wallet_addr: string;
  label: string | null;
  move_pct: number;
  movers_count: number;
  up_count: number;
  net_usd: number | null;
  value_usd: number | null;
  collections_held: Array<{ slug: string; moments: number }>;
  movers: WalletMover[];
}

// 'mfl_squad' payload (dispatch_mfl_squad_alerts): at most 10 Players and 10 Clubs, with the full counts.
export interface MflSquadPayload extends MflItemChanges {
  alert_id: string;
  wallet_addr: string;
  label: string | null;
  cadence: "daily" | "weekly";
  players_held: number;
  clubs_held: number;
}

// 'mfl_listing' payload (dispatch_mfl_listing_alerts): the ten cheapest, with the full count.
export interface MflListingPayload extends MflListingCriteria {
  alert_id: string;
  count: number;
  read_at: string | null;
  listings: Array<{
    listing_id: number;
    player_id: number;
    name: string | null;
    positions: string[] | null;
    overall: number;
    age: number | null;
    price_usd: number;
    listed_at: string | null;
  }>;
}

export interface Delivery {
  id: string;
  owner_key: string;
  channel: Channel;
  channel_user_id: string;
  alert_kind: "deal" | "fmv" | "pack_digest" | "wallet_move" | "mfl_squad" | "mfl_listing";
  subject_key: string | null;
  dedup_bucket: string | null;
  payload: DealPayload | FmvPayload | WalletMovePayload | MflSquadPayload | MflListingPayload | Record<string, unknown>;
  status: string;
  attempts: number;
}

