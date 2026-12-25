"use client";

// app/alerts/page.tsx
//
// Auth-gated alerts hub. Create deal subscriptions, link delivery channels
// (email / Telegram / Discord), and preview matching deals live. The client
// never sends a user id — owner_key is resolved server-side from the session.
//
// NOT in proxy.ts isPublicPath() by design — it must require login.

import PackChaseWatches from "@/components/alerts/PackChaseWatches";
import WalletMoveAlerts from "@/components/alerts/WalletMoveAlerts";
import MflSquadAlerts from "@/components/alerts/MflSquadAlerts";
import MflListingAlerts from "@/components/alerts/MflListingAlerts";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { readAlertPrefill } from "@/lib/sniper/saved-filters";
import { csvToArr, arrToCsv, toggle, alertPayloadFromForm, subscriptionFilterSummary } from "@/lib/alerts/form";
import { FMV_ALERT_LABEL, editionHref } from "@/lib/alerts/edition-link";
import { canDeliver, channelList, noLinkedChannelMessage, unlinkedChannels } from "@/lib/alerts/channel-link-status";
import {
  DEFAULT_NOTIFY_MODE,
  NOTIFY_MODES,
  NOTIFY_MODE_HINT,
  NOTIFY_MODE_LABEL,
  NOTIFY_MODE_SHORT,
  notifyModeOr,
  type NotifyMode,
} from "@/lib/alerts/notify-mode";
import SupportChatConnected from "@/components/SupportChatConnected";
import { accentText } from "@/lib/accent-text";
import { textIncludes } from "@/lib/filter-match";

const DISPLAY = "var(--font-display)";
const MONO = "var(--font-mono)";
const RED = "var(--rpc-red)";
// TEXT painted red uses the text-safe red (#FF4D40 dark / #B52A21 light); RED stays the fill.
const RED_TEXT = "var(--rpc-red-text)";

// Deal board collections (slug -> UUID). TS + Pinnacle + NFL All Day all carry
// a floor-ask-vs-FMV deal leg in cross_collection_deals_board today; the rest
// are wired for when they get a deal feed.
const COLLECTIONS: { slug: string; id: string; name: string }[] = [
  { slug: "nba_top_shot", id: "95f28a17-224a-4025-96ad-adf8a4c63bfd", name: "NBA Top Shot" },
  { slug: "nfl_all_day", id: "dee28451-5d62-409e-a1ad-a83f763ac070", name: "NFL All Day" },
  { slug: "disney_pinnacle", id: "7dd9dd11-e8b6-45c4-ac99-71331f959714", name: "Disney Pinnacle" },
];
const TS_TIERS = ["COMMON", "FANDOM", "RARE", "LEGENDARY"];
// Parallel / variant filter. Top Shot's formal parallels are rare special
// treatments (almost every TS edition is base); Disney Pinnacle's variant is its
// core concept and is the main use of this filter. Values match what's shown in
// the alert line.
const PARALLELS = [
  "Galactic", "Diced", // Top Shot
  "Silver Sparkle", "Digital Display", "Golden", "Luxe Marble", "Brushed Silver",
  "Embellished Enamel", "Colored Enamel", "Color Splash", "Radiant Chrome",
  "Apex", "Genesis", "Xenith", "Quartis", "Quinova", "Standard", // Disney Pinnacle
];
// Edition badge filters. Each slug is the NORMALIZED TITLE the dispatcher compares
// (dispatch_due_deal_alerts / build_deal_alerts_for_subscription match
// regexp_replace(lower(title), '[^a-z0-9]', '') from get_edition_badges_unified),
// so "Autographed" is `autographed` — NOT the badge id `autograph`, which would
// silently never match. Autographed covers NBA Top Shot AND NFL All Day.
const BADGES = [
  { slug: "autographed", label: "Autographed" },
  { slug: "topshotdebut", label: "Top Shot Debut" },
  { slug: "rookieyear", label: "Rookie Year" },
  { slug: "rookiemint", label: "Rookie Mint" },
  { slug: "rookiepremiere", label: "Rookie Premiere" },
  { slug: "mvpyear", label: "MVP Year" },
  { slug: "championshipyear", label: "Championship Year" },
  { slug: "allstar", label: "All-Star" },
];
type ChannelName = "email" | "telegram" | "discord";
const CHANNEL_META: { name: ChannelName; label: string }[] = [
  { name: "email", label: "Email" },
  { name: "telegram", label: "Telegram" },
  { name: "discord", label: "Discord" },
];

interface ChannelState {
  channel: ChannelName;
  verified: boolean;
  username: string | null;
  target: string | null;
}
interface Subscription {
  id: string;
  label: string;
  channels: ChannelName[];
  collection_ids: string[] | null;
  min_discount: number;
  min_price: number | null;
  max_price: number | null;
  tiers: string[] | null;
  parallel_names: string[] | null;
  player_names: string[] | null;
  set_names: string[] | null;
  team_names: string[] | null;
  min_serial: number | null;
  max_serial: number | null;
  require_jersey_serial: boolean;
  require_last_mint: boolean;
  require_never_sold: boolean;
  require_low_ask: boolean;
  badges: string[] | null;
  // The repeat policy the dispatcher honours. Absent on a row read before the
  // column existed → treated as the default by notifyModeOr.
  notify_mode?: NotifyMode | null;
  active: boolean;
  preview_count: number | null;
}

// Per-edition FMV alerts ("watch this edition"), created from the moment /
// edition pages and managed here. Backed by /api/alerts (fmv_alerts).
interface FmvAlert {
  id: number;
  edition_key: string;
  collection_id: string | null;
  player_name: string | null;
  set_name: string | null;
  alert_type: "price_below" | "fmv_below" | "fmv_above" | "discount_above";
  threshold: number;
  channel: string;
  active: boolean;
  fmv: number | null;
  low_ask: number | null;
  // null = a leg it depends on failed to read (unknown, not "not triggered").
  currently_triggered: boolean | null;
}


interface FormState {
  id: string | null;
  label: string;
  channels: ChannelName[];
  collection_ids: string[];
  min_discount: string;
  min_price: string;
  max_price: string;
  tiers: string[];
  parallel_names: string[];
  player_names: string;
  set_names: string;
  team_names: string;
  min_serial: string;
  max_serial: string;
  require_jersey_serial: boolean;
  require_last_mint: boolean;
  require_never_sold: boolean;
  require_low_ask: boolean;
  badges: string[];
  notify_mode: NotifyMode;
}

const EMPTY_FORM: FormState = {
  id: null,
  label: "My deal alert",
  channels: ["email"],
  collection_ids: [],
  min_discount: "25",
  min_price: "",
  max_price: "",
  tiers: [],
  parallel_names: [],
  player_names: "",
  set_names: "",
  team_names: "",
  min_serial: "",
  max_serial: "",
  require_jersey_serial: false,
  require_last_mint: false,
  require_never_sold: false,
  require_low_ask: false,
  badges: [],
  notify_mode: DEFAULT_NOTIFY_MODE,
};

// csvToArr / arrToCsv / toggle / alertPayloadFromForm extracted to
// @/lib/alerts/form (unit-tested there).

export default function AlertsClient() {
  const [channels, setChannels] = useState<ChannelState[]>([]);
  // Whether `channels` holds a SUCCESSFUL read. Until it does — first load, or a
  // failed reload — the channel list makes no claim: "not linked" + a Link button
  // for a collector whose Telegram IS linked is a false statement about their own
  // account (seen live 2026-10-03: every channel read "not linked" for ~2 s on
  // load, for an account with all three linked).
  const [channelsKnown, setChannelsKnown] = useState(false);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [fmvAlerts, setFmvAlerts] = useState<FmvAlert[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  // 2026-10-24: "🔔 ALERT ME" on the Sniper lands here with its filters; seed a
  // NEW alert from them once (nothing is saved until the reader presses Save).
  // 2026-11-20: the Day-1 / weekly email's player link (from=email) lands here too.
  useEffect(() => {
    const pre = typeof window !== "undefined" ? readAlertPrefill(window.location.search) : null;
    if (!pre) return;
    setForm({
      ...EMPTY_FORM,
      label: pre.from === "email" && pre.player ? `${pre.player} deals` : "Sniper alert",
      collection_ids: [pre.collectionId],
      tiers: pre.tier ? [pre.tier] : [],
      parallel_names: pre.parallel ? [pre.parallel] : [],
      player_names: pre.player ?? "",
      team_names: pre.team ?? "",
      max_price: pre.maxPrice ?? "",
      min_discount: pre.minDiscount ?? EMPTY_FORM.min_discount,
    });
  }, []);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [linkInfo, setLinkInfo] = useState<Record<string, string>>({});
  // Per-leg read failure. Every empty state on this page is a claim about the
  // READER'S OWN account ("No alerts yet", "not linked"), so a failed read must
  // never be allowed to render as one of them.
  const [failed, setFailed] = useState({ channels: false, subs: false, fmv: false });

  const load = useCallback(async () => {
    setLoading(true);
    // Reset per-leg failure before each run, or a recovered page stays stuck on
    // the failure copy after the read starts working again.
    setFailed({ channels: false, subs: false, fmv: false });
    try {
      const [chRes, subRes, fmvRes] = await Promise.all([
        fetch("/api/alerts/channels"),
        fetch("/api/alerts/subscriptions"),
        fetch("/api/alerts"),
      ]);
      // ⚠ Each leg tracks its own failure. Leaving state at its initial [] on a
      // !ok response is what made an OUTAGE indistinguishable from "you have
      // none" — and every claim on this page is about the reader's OWN account,
      // which is the worst case for that conflation.
      if (chRes.ok) {
        setChannels((await chRes.json()).channels ?? []);
        setChannelsKnown(true);
      } else {
        setChannelsKnown(false);
        setFailed((f) => ({ ...f, channels: true }));
      }

      if (subRes.ok) setSubs((await subRes.json()).subscriptions ?? []);
      else setFailed((f) => ({ ...f, subs: true }));

      if (fmvRes.ok) {
        const j = await fmvRes.json();
        setFmvAlerts(Array.isArray(j) ? j : []);
      } else {
        setFailed((f) => ({ ...f, fmv: true }));
      }
    } catch {
      // A thrown fetch takes down all three legs of the Promise.all, so none of
      // the state below can be trusted.
      setChannelsKnown(false);
      setFailed({ channels: true, subs: true, fmv: true });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const channelStatus = useCallback(
    (name: ChannelName): ChannelState | undefined => channels.find((c) => c.channel === name),
    [channels]
  );
  // Channels the dispatcher can deliver on (verified links only) — read with channelsKnown.
  const verifiedSet = useMemo(
    () => new Set(channels.filter((c) => c.verified).map((c) => c.channel as string)),
    [channels]
  );

  async function startLink(channel: ChannelName) {
    setMsg(null);
    try {
      const res = await fetch("/api/alerts/channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg(data.error ?? "Could not start link");
        return;
      }
      if (channel === "email") {
        setLinkInfo((p) => ({ ...p, email: data.message }));
      } else {
        const detail = [data.instruction, data.deep_link ? `Open: ${data.deep_link}` : ""]
          .filter(Boolean)
          .join("  •  ");
        setLinkInfo((p) => ({ ...p, [channel]: detail }));
      }
    } catch {
      setMsg("Network error starting link");
    }
  }

  // 2026-10-11: every write below reads its result. A failed Delete / Pause /
  // Unlink used to do nothing visible (and a network throw skipped the reload).
  async function writeOrSay(input: string, init: RequestInit, what: string): Promise<boolean> {
    try {
      const res = await fetch(input, init);
      if (res.ok) return true;
      const data = await res.json().catch(() => ({}));
      setMsg(`Couldn't ${what}: ${typeof data?.error === "string" ? data.error : `HTTP ${res.status}`}`);
    } catch {
      setMsg(`Couldn't ${what}: network error`);
    }
    // The banner renders at the top of the page; the buttons sit far below it.
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
    return false;
  }

  async function unlink(channel: ChannelName) {
    if (await writeOrSay(`/api/alerts/channels?channel=${channel}`, { method: "DELETE" }, `unlink ${channel}`)) {
      setLinkInfo((p) => ({ ...p, [channel]: "" }));
    }
    load();
  }

  const payloadFromForm = () => alertPayloadFromForm(form);

  async function save() {
    if (form.channels.length === 0) {
      setMsg("Pick at least one delivery channel.");
      return;
    }
    // 2026-11-30: an alert whose channels are all unlinked can never send (the dispatcher skips
    // them silently). Say so before saving. Only when the channel read SUCCEEDED — an unknown
    // link state never blocks (the route re-checks).
    if (channelsKnown && !canDeliver(form.channels, verifiedSet)) {
      setMsg(noLinkedChannelMessage(form.channels));
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/alerts/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadFromForm()),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg(data.error ?? "Could not save");
        return;
      }
      setForm(EMPTY_FORM);
      // #207: the route stores the catalog spelling of a typed player name (alerts
      // match names exactly) — say which, so the saved alert is not a surprise.
      const renamed = Array.isArray(data.player_names_resolved) && data.player_names_resolved.length
        ? ` Saved player name${data.player_names_resolved.length === 1 ? "" : "s"} as ${data.player_names_resolved.map((r: { from: string; to: string }) => `“${r.to}” (you typed “${r.from}”)`).join(", ")}.`
        : "";
      setMsg(
        (data.subscription?.preview_count != null
          ? `Saved. ${data.subscription.preview_count} deal(s) match right now.`
          : "Saved.") + renamed
      );
      load();
    } catch {
      setMsg("Network error saving");
    } finally {
      setSaving(false);
    }
  }

  function editSub(s: Subscription) {
    setForm({
      id: s.id,
      label: s.label,
      channels: s.channels,
      collection_ids: s.collection_ids ?? [],
      min_discount: String(s.min_discount ?? 25),
      min_price: s.min_price != null ? String(s.min_price) : "",
      max_price: s.max_price != null ? String(s.max_price) : "",
      tiers: s.tiers ?? [],
      parallel_names: s.parallel_names ?? [],
      player_names: arrToCsv(s.player_names),
      set_names: arrToCsv(s.set_names),
      team_names: arrToCsv(s.team_names),
      min_serial: s.min_serial != null ? String(s.min_serial) : "",
      max_serial: s.max_serial != null ? String(s.max_serial) : "",
      require_jersey_serial: s.require_jersey_serial,
      require_last_mint: s.require_last_mint,
      require_never_sold: s.require_never_sold,
      require_low_ask: s.require_low_ask,
      badges: s.badges ?? [],
      notify_mode: notifyModeOr(s.notify_mode),
    });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function toggleActive(s: Subscription) {
    await writeOrSay("/api/alerts/subscriptions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: s.id, active: !s.active }),
    }, s.active ? "pause the alert" : "resume the alert");
    load();
  }

  async function removeSub(s: Subscription) {
    if (!confirm(`Delete "${s.label}"?`)) return;
    if (await writeOrSay(`/api/alerts/subscriptions?id=${s.id}`, { method: "DELETE" }, "delete the alert")) {
      if (form.id === s.id) setForm(EMPTY_FORM);
    }
    load();
  }

  async function removeFmvAlert(a: FmvAlert) {
    if (!confirm(`Stop watching ${a.player_name ?? a.edition_key}?`)) return;
    await writeOrSay(`/api/alerts?id=${a.id}`, { method: "DELETE" }, "stop watching");
    load();
  }

  const anyLiveListingFilter = useMemo(
    () =>
      form.require_jersey_serial ||
      form.require_last_mint ||
      form.require_never_sold ||
      form.min_serial !== "" ||
      form.max_serial !== "",
    [form]
  );

  return (
    <div style={{ minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)" }}>
      <main style={{ maxWidth: 880, margin: "0 auto", padding: "24px 16px 96px" }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <h1 style={{ fontFamily: DISPLAY, fontSize: 30, letterSpacing: "0.04em", textTransform: "uppercase", margin: 0 }}>
            Alerts
          </h1>
          <Link href="/dashboard" style={{ color: "var(--rpc-text-secondary)", fontSize: 13, textDecoration: "none" }}>
            ← Dashboard
          </Link>
        </div>
        <p style={{ color: "var(--rpc-text-secondary)", fontSize: 14, marginTop: 4, lineHeight: 1.5 }}>
          Get notified when a listing drops below FMV. Match by player, set, team, tier, price, and discount —
          delivered to email, Telegram, or Discord.
        </p>

        {msg && (
          <div style={{ marginTop: 12, padding: "10px 14px", borderRadius: 8, background: "rgba(224,58,47,0.12)", border: `1px solid ${RED}`, fontSize: 13 }}>
            {msg}
          </div>
        )}

        {/* ── Delivery channels ─────────────────────────────────────────── */}
        <section style={cardStyle}>
          <h2 style={h2Style}>Delivery channels</h2>
          {failed.channels && (
            // Without this the list below renders every channel as "not linked"
            // with a Link button — telling a collector whose Telegram IS linked
            // that it is not, and inviting them to re-link it.
            <p style={{ color: accentText("#d6a13a"), fontSize: 12, marginBottom: 10 }}>
              Couldn&apos;t load your channel status just now — this says nothing about what you have
              linked. Reload to try again.
            </p>
          )}
          <div style={{ display: "grid", gap: 10 }}>
            {CHANNEL_META.map(({ name, label }) => {
              const st = channelStatus(name);
              return (
                <div key={name} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div>
                    <span style={{ fontWeight: 700 }}>{label}</span>{" "}
                    {!channelsKnown ? (
                      <span style={{ color: "var(--rpc-text-muted)", fontSize: 12 }}>
                        {failed.channels ? "status unavailable" : "checking…"}
                      </span>
                    ) : st?.verified ? (
                      <span style={{ color: "var(--rpc-success-text)", fontSize: 12, fontFamily: MONO }}>
                        ✓ linked {st.target ? `(${st.target})` : ""}
                      </span>
                    ) : (
                      <span style={{ color: "var(--rpc-text-muted)", fontSize: 12 }}>not linked</span>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {!channelsKnown ? null : st?.verified ? (
                      <button onClick={() => unlink(name)} style={btnGhost}>Unlink</button>
                    ) : (
                      <button onClick={() => startLink(name)} style={btnGhost}>Link {label}</button>
                    )}
                  </div>
                  {linkInfo[name] && (
                    <div style={{ flexBasis: "100%", fontSize: 12, color: "var(--rpc-text-secondary)", fontFamily: MONO, wordBreak: "break-all" }}>
                      {linkInfo[name]}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* ── Subscription form ─────────────────────────────────────────── */}
        <section style={cardStyle}>
          <h2 style={h2Style}>{form.id ? "Edit alert" : "New alert"}</h2>

          <label htmlFor="alert-name" style={labelStyle}>Name</label>
          <input id="alert-name" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} style={inputStyle} />

          <div style={labelStyle}>Deliver to</div>
          <div style={chipRow}>
            {CHANNEL_META.map(({ name, label }) => (
              <Chip key={name} on={form.channels.includes(name)} onClick={() => setForm({ ...form, channels: toggle(form.channels, name) })}>
                {label}
              </Chip>
            ))}
          </div>

          <div style={labelStyle}>Collections (none = all)</div>
          <OptionTypeahead value={form.collection_ids} onChange={(v) => setForm({ ...form, collection_ids: v })} options={COLLECTIONS.map((c) => ({ value: c.id, label: c.name }))} placeholder="Type a collection…" />

          <div style={grid2}>
            <div>
              {/* 0 is a real, load-bearing value, not a degenerate one: with a
                  max price set it means "ignore FMV, just watch the price"
                  (audit_20260816). The hint says so, because nothing else on
                  this screen would tell you. */}
              <label htmlFor="alert-min-discount" style={labelStyle}>Min discount % below FMV</label>
              <input type="number" min={0} id="alert-min-discount" value={form.min_discount} onChange={(e) => setForm({ ...form, min_discount: e.target.value })} style={inputStyle} />
              <div style={{ fontSize: 11, color: "var(--rpc-text-muted)", marginTop: 4 }}>
                Set 0 with a max price to alert on price alone, ignoring FMV.
              </div>
            </div>
            <div>
              {/* audit_20261014: this was "Cadence: Instant / Daily digest /
                  Weekly digest", and nothing read it — every alert re-sent an
                  unchanged listing each evening whatever it said (beta 10792,
                  10795). These three options are exactly what the dispatcher
                  implements (lib/alerts/notify-mode.ts). */}
              <label htmlFor="alert-notify-mode" style={labelStyle}>Notify me</label>
              <select id="alert-notify-mode" value={form.notify_mode} onChange={(e) => setForm({ ...form, notify_mode: notifyModeOr(e.target.value) })} style={inputStyle}>
                {NOTIFY_MODES.map((m) => (
                  <option key={m} value={m}>{NOTIFY_MODE_LABEL[m]}</option>
                ))}
              </select>
              <div style={{ fontSize: 11, color: "var(--rpc-text-muted)", marginTop: 4 }}>
                {NOTIFY_MODE_HINT[form.notify_mode]}
              </div>
            </div>
          </div>

          <div style={grid2}>
            <div>
              <label htmlFor="alert-min-price" style={labelStyle}>Min price $</label>
              <input type="number" min={0} id="alert-min-price" value={form.min_price} onChange={(e) => setForm({ ...form, min_price: e.target.value })} style={inputStyle} />
            </div>
            <div>
              <label htmlFor="alert-max-price" style={labelStyle}>Max price $</label>
              <input type="number" min={0} id="alert-max-price" value={form.max_price} onChange={(e) => setForm({ ...form, max_price: e.target.value })} style={inputStyle} />
            </div>
          </div>

          <div style={labelStyle}>Tiers (Top Shot)</div>
          <OptionTypeahead value={form.tiers} onChange={(v) => setForm({ ...form, tiers: v })} options={TS_TIERS.map((t) => ({ value: t, label: t }))} placeholder="Type a tier…" />

          <div style={labelStyle}>Parallel / variant (Pinnacle variants · rare Top Shot parallels)</div>
          <OptionTypeahead value={form.parallel_names} onChange={(v) => setForm({ ...form, parallel_names: v })} options={PARALLELS.map((p) => ({ value: p, label: p }))} placeholder="Type a parallel or variant…" />

          <div style={grid2}>
            <div>
              <div style={labelStyle}>Players</div>
              <ChipTypeahead value={form.player_names} onChange={(v) => setForm({ ...form, player_names: v })} kind="player" collectionId={form.collection_ids[0] ?? null} placeholder="Type a player…" />
            </div>
            <div>
              <div style={labelStyle}>Sets</div>
              <ChipTypeahead value={form.set_names} onChange={(v) => setForm({ ...form, set_names: v })} kind="set" collectionId={form.collection_ids[0] ?? null} placeholder="Type a set…" />
            </div>
          </div>

          <div style={labelStyle}>Teams</div>
          <ChipTypeahead value={form.team_names} onChange={(v) => setForm({ ...form, team_names: v })} kind="team" collectionId={form.collection_ids[0] ?? null} placeholder="Type a team…" />

          {/* Live-listing-only filters — enforced by the per-serial deal feed
              (topshot_serial_deal_alerts_for_subscription / dispatch_due_deal_alerts;
              re-verified 2026-09-28 — this comment used to say "enforced once it lands") */}
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--rpc-border)" }}>
            <div style={{ fontSize: 11, letterSpacing: "0.16em", textTransform: "uppercase", color: "var(--rpc-text-muted)", fontWeight: 700 }}>
              Serial & live-listing filters
            </div>
            <div style={grid2}>
              <div>
                <label htmlFor="alert-min-serial" style={labelStyle}>Min serial</label>
                <input type="number" min={0} id="alert-min-serial" value={form.min_serial} onChange={(e) => setForm({ ...form, min_serial: e.target.value })} style={inputStyle} />
              </div>
              <div>
                <label htmlFor="alert-max-serial" style={labelStyle}>Max serial</label>
                <input type="number" min={0} id="alert-max-serial" value={form.max_serial} onChange={(e) => setForm({ ...form, max_serial: e.target.value })} style={inputStyle} />
              </div>
            </div>
            <div style={chipRow}>
              <Chip on={form.require_jersey_serial} onClick={() => setForm({ ...form, require_jersey_serial: !form.require_jersey_serial })}>Jersey serial</Chip>
              <Chip on={form.require_last_mint} onClick={() => setForm({ ...form, require_last_mint: !form.require_last_mint })}>Last mint</Chip>
              <Chip on={form.require_never_sold} onClick={() => setForm({ ...form, require_never_sold: !form.require_never_sold })}>Never sold</Chip>
            </div>
            <div style={labelStyle}>Badges</div>
            <div style={chipRow}>
              {BADGES.map((b) => (
                <Chip key={b.slug} on={form.badges.includes(b.slug)} onClick={() => setForm({ ...form, badges: toggle(form.badges, b.slug) })}>
                  {b.label}
                </Chip>
              ))}
            </div>
            {anyLiveListingFilter && (
              <p style={{ fontSize: 12, color: "var(--rpc-text-secondary)", marginTop: 8, lineHeight: 1.5 }}>
                Serial, jersey, last-mint and badge filters apply to every match. On an edition deal the serial
                tested is that edition&apos;s cheapest listing, so a single-serial alert fires only when that serial
                is the lowest ask. Never-sold applies to the per-serial underpriced-deals feed only. The jersey
                filter matches the number worn in that specific moment (Top Shot&apos;s own jersey-match), indexed
                for ~6 in 10 editions today.
              </p>
            )}
          </div>

          <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
            <button onClick={save} disabled={saving} style={btnPrimary}>
              {saving ? "Saving…" : form.id ? "Update alert" : "Create alert"}
            </button>
            {form.id && (
              <button onClick={() => setForm(EMPTY_FORM)} style={btnGhost}>Cancel</button>
            )}
          </div>
        </section>

        {/* ── Existing subscriptions ────────────────────────────────────── */}
        <section style={{ marginTop: 24 }}>
          <h2 style={h2Style}>Your alerts</h2>
          {loading ? (
            <p style={{ color: "var(--rpc-text-muted)" }}>Loading…</p>
          ) : failed.subs ? (
            // Ordering is what makes this non-inert: the failure branch must
            // precede the empty branch, or a failed read still renders "No
            // alerts yet" and invites a duplicate of an alert that already exists.
            <p style={{ color: accentText("#d6a13a") }}>
              Couldn&apos;t load your alerts just now — this says nothing about what you have set up.
              Reload before creating a new one.
            </p>
          ) : subs.length === 0 ? (
            <p style={{ color: "var(--rpc-text-muted)" }}>No alerts yet. Create one above.</p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {subs.map((s) => (
                <div key={s.id} style={{ ...cardStyle, marginTop: 0, opacity: s.active ? 1 : 0.55 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 16 }}>{s.label}</div>
                      <div style={{ fontSize: 12, color: "var(--rpc-text-secondary)", fontFamily: MONO, marginTop: 2 }}>
                        {subscriptionFilterSummary(s)} · {s.channels.join(", ")} · {NOTIFY_MODE_SHORT[notifyModeOr(s.notify_mode)]}
                        {s.preview_count != null && ` · ${s.preview_count} match now`}
                      </div>
                      {channelsKnown && s.active && unlinkedChannels(s.channels, verifiedSet).length > 0 ? (
                        <div data-testid="alert-unlinked-channels" style={{ fontSize: 12, marginTop: 4, color: canDeliver(s.channels, verifiedSet) ? "var(--rpc-text-muted)" : accentText("#d6a13a") }}>
                          {canDeliver(s.channels, verifiedSet)
                            ? `${channelList(unlinkedChannels(s.channels, verifiedSet))} isn't linked, so this alert sends on its other channel${s.channels.length - unlinkedChannels(s.channels, verifiedSet).length === 1 ? "" : "s"} only.`
                            : `Not sending: ${channelList(s.channels)} ${s.channels.length === 1 ? "isn't" : "aren't"} linked. Link ${s.channels.length === 1 ? "it" : "one"} under Delivery channels above.`}
                        </div>
                      ) : null}
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button onClick={() => editSub(s)} style={btnGhost}>Edit</button>
                      <button onClick={() => toggleActive(s)} style={btnGhost}>{s.active ? "Pause" : "Resume"}</button>
                      <button onClick={() => removeSub(s)} style={{ ...btnGhost, color: RED_TEXT }}>Delete</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ── Watched editions (per-edition FMV alerts) ─────────────────── */}
        <section style={{ marginTop: 24 }}>
          <h2 style={h2Style}>Watched editions</h2>
          <p style={{ color: "var(--rpc-text-secondary)", fontSize: 13, marginTop: -6, marginBottom: 12, lineHeight: 1.5 }}>
            Watch a specific edition for a target price or FMV. Add one from any moment or edition page
            with the “Watch this edition” button.
          </p>
          {loading ? (
            <p style={{ color: "var(--rpc-text-muted)" }}>Loading…</p>
          ) : failed.fmv ? (
            <p style={{ color: accentText("#d6a13a") }}>
              Couldn&apos;t load your watched editions just now — this says nothing about what you are
              watching. Reload to try again.
            </p>
          ) : fmvAlerts.length === 0 ? (
            <p style={{ color: "var(--rpc-text-muted)" }}>No watched editions yet.</p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {fmvAlerts.map((a) => (
                <div key={a.id} style={{ ...cardStyle, marginTop: 0, opacity: a.active ? 1 : 0.55 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 15 }}>
                        {a.player_name ?? a.edition_key}
                        {a.set_name ? <span style={{ color: "var(--rpc-text-muted)", fontWeight: 500 }}>{" "}· {a.set_name}</span> : null}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--rpc-text-secondary)", fontFamily: MONO, marginTop: 2 }}>
                        {FMV_ALERT_LABEL[a.alert_type](a.threshold)} · {a.channel}
                        {a.fmv != null && <> · FMV ${a.fmv}</>}
                        {a.low_ask != null && <> · ask ${a.low_ask}</>}
                        {a.currently_triggered && (
                          <span style={{ color: "var(--rpc-success-text)", fontWeight: 700 }}> · triggered now</span>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {(() => {
                        const href = editionHref(a);
                        return href ? <Link href={href} style={{ ...btnGhost, textDecoration: "none" }}>View</Link> : null;
                      })()}
                      <button onClick={() => removeFmvAlert(a)} style={{ ...btnGhost, color: RED_TEXT }}>Delete</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ── Pack chase watches (Top Shot, 2026-11-02) ─────────────────── */}
        <PackChaseWatches />

        {/* ── Wallet alerts (whole saved wallet, 2026-12-20) ────────────── */}
        <WalletMoveAlerts />

        {/* ── MFL squad alerts (only for a saved wallet that holds MFL, 2026-12-24) ── */}
        <MflSquadAlerts />

        {/* ── MFL price alerts (only for someone who set one on the MFL Market, 2026-12-24) ── */}
        <MflListingAlerts page="alerts" />
      </main>
      <SupportChatConnected />
    </div>
  );
}

// ── Styles + small components ─────────────────────────────────────────────
const cardStyle: React.CSSProperties = {
  marginTop: 20,
  padding: 20,
  // Theme-aware card (2026-10-11): was an always-dark #18181b slab with its
  // text pinned light; now it follows the theme like the rest of the site.
  background: "var(--rpc-surface)",
  border: "1px solid var(--rpc-border)",
  borderRadius: 14,
};
const h2Style: React.CSSProperties = {
  fontFamily: DISPLAY,
  fontSize: 18,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  margin: "0 0 14px 0",
};
const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 12,
  color: "var(--rpc-text-secondary)",
  margin: "12px 0 4px",
};
const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "10px 12px",
  background: "var(--rpc-surface-raised)",
  border: "1px solid var(--rpc-border)",
  borderRadius: 8,
  color: "var(--rpc-text-primary)",
  fontSize: 14,
  fontFamily: MONO,
  boxSizing: "border-box",
};
const grid2: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(2, minmax(0,1fr))", gap: 12 };
const chipRow: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 4 };
const btnPrimary: React.CSSProperties = {
  padding: "11px 22px",
  background: RED,
  // brand-exception: dark label on the solid --rpc-red button, by design
  color: "#0a0a0a",
  border: "none",
  borderRadius: 8,
  fontWeight: 800,
  letterSpacing: "0.04em",
  textTransform: "uppercase",
  fontSize: 13,
  cursor: "pointer",
};
const btnGhost: React.CSSProperties = {
  padding: "8px 14px",
  background: "transparent",
  color: "var(--rpc-text-secondary)",
  border: "1px solid var(--rpc-border-hover)",
  borderRadius: 8,
  fontSize: 13,
  cursor: "pointer",
};

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: "7px 14px",
        borderRadius: 999,
        border: `1px solid ${on ? RED : "var(--rpc-border-hover)"}`,
        background: on ? "rgba(224,58,47,0.15)" : "transparent",
        color: on ? "var(--rpc-text-primary)" : "var(--rpc-text-secondary)",
        fontSize: 13,
        fontWeight: on ? 700 : 500,
        cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}

const removableChip: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "6px 10px",
  borderRadius: 999,
  border: `1px solid ${RED}`,
  background: "rgba(224,58,47,0.15)",
  color: "var(--rpc-text-primary)",
  fontSize: 13,
  fontWeight: 700,
};
const chipX: React.CSSProperties = {
  background: "transparent",
  border: "none",
  color: "var(--rpc-text-secondary)",
  cursor: "pointer",
  fontSize: 16,
  lineHeight: 1,
  padding: 0,
};
const suggestBox: React.CSSProperties = {
  position: "absolute",
  zIndex: 30,
  left: 0,
  right: 0,
  top: "100%",
  marginTop: 4,
  // Opaque surface (not the translucent surface-raised): it overlays the form.
  background: "var(--rpc-surface)",
  border: "1px solid var(--rpc-border)",
  borderRadius: 8,
  maxHeight: 220,
  overflowY: "auto",
  boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
};
const suggestItem: React.CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  padding: "9px 12px",
  background: "transparent",
  border: "none",
  color: "var(--rpc-text-primary)",
  fontSize: 14,
  fontFamily: MONO,
  cursor: "pointer",
};

// Type-to-fill chip picker for player / set / team names. Stores the selection as
// the SAME comma-separated string the form already used (csvToArr/arrToCsv), so the
// save/edit path is unchanged. Free-text entries are still allowed (Enter adds the
// typed value even if it doesn't match a suggestion).
function OptionTypeahead({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const labelFor = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const q = query.trim().toLowerCase();
  const suggestions = options.filter(
    (o) => !value.includes(o.value) && (q === "" || textIncludes(o.label, q)),
  );
  function add(v: string) {
    if (!value.includes(v)) onChange([...value, v]);
    setQuery("");
    setOpen(false);
  }
  function remove(v: string) {
    onChange(value.filter((x) => x !== v));
  }
  return (
    <div style={{ position: "relative" }}>
      {value.length > 0 && (
        <div style={{ ...chipRow, marginBottom: 6 }}>
          {value.map((v) => (
            <span key={v} style={removableChip}>
              {labelFor(v)}
              <button type="button" onClick={() => remove(v)} style={chipX} aria-label={"Remove " + labelFor(v)}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <input aria-label={placeholder ?? "Search options"}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (suggestions[0]) add(suggestions[0].value);
          } else if (e.key === "Backspace" && query === "" && value.length > 0) {
            remove(value[value.length - 1]);
          }
        }}
        placeholder={placeholder}
        style={inputStyle}
      />
      {open && suggestions.length > 0 && (
        <div style={suggestBox}>
          {suggestions.map((o) => (
            <button
              key={o.value}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                add(o.value);
              }}
              style={suggestItem}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ChipTypeahead({
  value,
  onChange,
  kind,
  collectionId,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  kind: "player" | "set" | "team";
  collectionId: string | null;
  placeholder?: string;
}) {
  const chips = csvToArr(value);
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ kind, q });
        if (collectionId) params.set("collection", collectionId);
        const res = await fetch(`/api/alerts/suggest?${params.toString()}`);
        const data = await res.json();
        if (!cancelled) {
          const have = new Set(chips.map((c) => c.toLowerCase()));
          setSuggestions((data.suggestions ?? []).filter((s: string) => !have.has(s.toLowerCase())));
        }
      } catch {
        if (!cancelled) setSuggestions([]);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // value is included so removing a chip re-filters the live suggestion list
  }, [query, kind, collectionId, value]);

  function add(name: string) {
    const v = name.trim();
    if (!v) return;
    if (!chips.some((c) => c.toLowerCase() === v.toLowerCase())) {
      onChange(arrToCsv([...chips, v]));
    }
    setQuery("");
    setSuggestions([]);
    setOpen(false);
  }
  function remove(name: string) {
    onChange(arrToCsv(chips.filter((c) => c !== name)));
  }

  return (
    <div style={{ position: "relative" }}>
      {chips.length > 0 && (
        <div style={{ ...chipRow, marginBottom: 6 }}>
          {chips.map((c) => (
            <span key={c} style={removableChip}>
              {c}
              <button type="button" onClick={() => remove(c)} style={chipX} aria-label={`Remove ${c}`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <input aria-label={placeholder ?? "Search"}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add(suggestions[0] ?? query);
          } else if (e.key === "Backspace" && query === "" && chips.length > 0) {
            remove(chips[chips.length - 1]);
          }
        }}
        placeholder={placeholder}
        style={inputStyle}
      />
      {open && suggestions.length > 0 && (
        <div style={suggestBox}>
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                add(s);
              }}
              style={suggestItem}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
