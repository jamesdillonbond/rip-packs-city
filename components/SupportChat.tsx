"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { track } from "@/lib/telemetry/track";
import { getFunnelContext } from "@/lib/track-funnel";
import { tierColorAlpha } from "@/lib/tier-color";
import { parseRichText, parseRichBlocks, isExternalHref, isOffSiteHref } from "@/lib/concierge/rich-text";
import { proxyIpfsImageUrl } from "@/lib/ipfs-media";
import { trackOutboundClick } from "@/lib/track-click";
import { accentText } from "@/lib/accent-text"
import { formatCurrency } from "@/lib/format";

interface MomentCard {
  playerName: string; setName?: string; tier?: string; series?: string;
  price: number; fmv?: number; discountPct?: number; badgeNames?: string[];
  serialNumber?: number; mintCount?: number; thumbnailUrl?: string;
  buyUrl?: string; source?: string; editionKey?: string;
  /** Registry id or long-form slug of the card's collection. */
  collection?: string | null;
}

interface ChatMessage {
  id: string; dbId?: number;
  role: "user" | "assistant" | "system";
  text: string; escalated?: boolean;
  momentCards?: MomentCard[];
  feedback?: "up" | "down" | null;
  // 2026-10-11: a failed send. Not an answer — no rating buttons, and never
  // replayed to the model as an earlier assistant turn.
  isError?: boolean;
  timestamp: Date;
}

// One constructor for every failed-send bubble (rate limit, refused request,
// network error): marked isError, so it gets no rating buttons and is never
// replayed to the model as an earlier assistant turn.
function errorBubble(text: string): ChatMessage {
  const now = new Date();
  return { id: `e_${now.getTime()}`, role: "assistant", text, isError: true, timestamp: now };
}

// Categories the route stamps on a reply that is an outage / limit / error line
// rather than an answer (classifyCategory + the degradation paths).
const QUIET_MS = 8_000;
const ERROR_CATEGORIES = new Set(["concierge_unavailable", "rate_limit", "daily_limit_reached", "error", "concierge_refused"]);
export function isErrorCategory(category: unknown): boolean {
  return typeof category === "string" && ERROR_CATEGORIES.has(category);
}

function getOrCreateSessionId(): string {
  // Cryptographically-random session id. It doubles as the capability token for
  // reading this anon conversation back (support_conversations RLS keys on it),
  // so it MUST be unguessable — the old Date.now()+Math.random() id was both.
  const gen = () =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `rpc_${crypto.randomUUID()}`
      : `rpc_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  if (typeof window === "undefined") return gen();
  const key = "rpc_chat_session";
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = gen();
    sessionStorage.setItem(key, id);
  }
  return id;
}

// Reads the shared `--tier-*` tokens. Until 2026-08-02 legendary/ultimate were
// the RETIRED #f59e0b / #ec4899, so a concierge moment card showed an Ultimate
// as pink while /dashboard and /packs showed it orange. rare/uncommon happened
// to already equal their tokens; they now READ them so a palette edit can't
// desync again. NOTE: the return value is alpha-composed by both call sites, so
// it must go through tierColorAlpha -- `var(--tier-ultimate)33` is invalid CSS
// and Chrome drops the declaration silently.
function tierColor(tier?: string): string {
  switch (tier?.toLowerCase()) {
    case "legendary": return "var(--tier-legendary)";
    case "rare": return "var(--tier-rare)";
    case "uncommon": return "var(--tier-uncommon)";
    case "ultimate": return "var(--tier-ultimate)";
    default: return "var(--rpc-text-muted)";
  }
}
// brand-exception: return value is concatenated with an alpha suffix (`${sourceColor()}18`) in a CSS background — must be a literal hex
function sourceColor(source?: string): string { return source === "flowty" ? "#06b6d4" : "#E03A2F"; }
function badgeIconUrl(name: string): string { return `https://nbatopshot.com/img/momentTags/static/${name}.svg`; }

function MomentCardUI({ card }: { card: MomentCard }) {
  return (
    <div style={{ background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: 12, overflow: "hidden", marginTop: 6, marginBottom: 4 }}>
      <div style={{ display: "flex", gap: 10, padding: "10px 12px 8px" }}>
        {card.thumbnailUrl ? (
          <img src={proxyIpfsImageUrl(card.thumbnailUrl, 160) ?? undefined} alt={card.playerName} style={{ width: 52, height: 52, borderRadius: 8, objectFit: "cover", background: "var(--rpc-surface-hover)", flexShrink: 0 }} onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
        ) : (
          <div style={{ width: 52, height: 52, borderRadius: 8, background: `linear-gradient(135deg, ${tierColorAlpha(tierColor(card.tier), 20)}, var(--rpc-surface-hover))`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, flexShrink: 0 }}>🏀</div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--rpc-text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{card.playerName}</div>
          <div style={{ fontSize: 11, color: "var(--rpc-text-secondary)", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{card.setName || ""}{card.series ? ` · ${card.series}` : ""}</div>
          {card.badgeNames && card.badgeNames.length > 0 && (
            <div style={{ display: "flex", gap: 3, marginTop: 4, flexWrap: "wrap" }}>
              {card.badgeNames.slice(0, 4).map((b) => (<img key={b} src={badgeIconUrl(b)} alt={b} title={b} style={{ width: 16, height: 16, opacity: 0.85 }} onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />))}
            </div>
          )}
        </div>
        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: "var(--rpc-text-primary)" }}>{formatCurrency(card.price)}</div>
          {card.fmv && card.discountPct && card.discountPct > 0 ? (
            <div style={{ fontSize: 11, color: "var(--rpc-success-text)", fontWeight: 600, marginTop: 2 }}>{card.discountPct}% below FMV</div>
          ) : card.fmv ? (<div style={{ fontSize: 11, color: "var(--rpc-text-secondary)", marginTop: 2 }}>FMV {formatCurrency(card.fmv)}</div>) : null}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 12px 10px", gap: 6 }}>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          {card.tier && <span style={{ fontSize: 10, fontWeight: 600, color: accentText(tierColor(card.tier)), background: tierColorAlpha(tierColor(card.tier), 9), padding: "2px 7px", borderRadius: 4, textTransform: "uppercase" }}>{card.tier}</span>}
          {card.source && <span style={{ fontSize: 10, fontWeight: 600, color: sourceColor(card.source), background: `${sourceColor(card.source)}18`, padding: "2px 7px", borderRadius: 4 }}>{card.source === "flowty" ? "Flowty" : "TopShot"}</span>}
          {card.serialNumber && <span style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>#{card.serialNumber}{card.mintCount ? `/${card.mintCount}` : ""}</span>}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {card.buyUrl && <a
            href={card.buyUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackOutboundClick({
              surface: "concierge_card",
              // ⚠ null when the card carries none — never a guess. NO server
              // path emits `momentCards` today (grep app/api +
              // lib for momentCards/moment_cards: 0 hits, 2026-09-30) — so
              // there is no builder to add one to. Whoever revives the card must
              // add `collection` to it and pass it here. Never default to Top Shot.
              collection: card.collection ?? null,
              linkKind: "listing",
              destination: card.source ? `${card.source}_listing` : "native_listing",
              editionKey: card.editionKey ?? null,
              playerName: card.playerName,
              setName: card.setName ?? null,
              tier: card.tier ?? null,
              serial: card.serialNumber ?? null,
              askPrice: card.price ?? null,
              fmv: card.fmv ?? null,
              discount: card.discountPct ?? null,
              buyUrl: card.buyUrl,
            })}
            style={{ fontSize: 11, fontWeight: 600, color: "var(--rpc-text-primary)", background: "var(--rpc-surface-hover)", border: "1px solid var(--rpc-border)", padding: "4px 10px", borderRadius: 6, textDecoration: "none", cursor: "pointer" }}>Buy →</a>}
        </div>
      </div>
    </div>
  );
}

// Renders a concierge message as text + clickable links instead of one inert
// string. The tokenizer lives in lib/ (measured by the primary coverage gate)
// and returns TOKENS, never markup — see the security note in that file. There
// is deliberately no dangerouslySetInnerHTML here: the message quotes tool
// results, which carry values RPC does not control.
function InlineText({ text }: { text: string }) {
  const tokens = parseRichText(text);
  return (
    <>
      {tokens.map((t, i) => {
        if (t.type === "bold") return <strong key={i} style={{ fontWeight: 700 }}>{t.text}</strong>;
        if (t.type === "link") {
          const external = isExternalHref(t.href);
          // An off-site destination is marked so a reader can tell a marketplace
          // / explorer link from an RPC page before clicking (2026-10-03).
          const offSite = isOffSiteHref(t.href);
          let offSiteHost: string | null = null;
          if (offSite) { try { offSiteHost = new URL(t.href).host; } catch { offSiteHost = null; } }
          return (
            <a
              key={i}
              href={t.href}
              {...(external ? { target: "_blank", rel: "noopener noreferrer", "aria-label": `${t.text} (opens in a new tab)` } : {})}
              {...(offSite ? { title: offSiteHost ? `Opens ${offSiteHost} (leaves Rip Packs City)` : "Leaves Rip Packs City", "data-offsite": "1" } : {})}
              style={{ color: "var(--rpc-red-text)", textDecoration: "underline", textUnderlineOffset: 2, wordBreak: "break-word" }}
            >
              {t.text}
              {offSite ? <span aria-hidden="true" style={{ fontSize: "0.85em", marginLeft: 2 }}>↗</span> : null}
            </a>
          );
        }
        return <span key={i}>{t.text}</span>;
      })}
    </>
  );
}

// 2026-10-24: replies arrive as light markdown (headings, rules, bullets, pipe
// tables) and were shown as raw "##" and "|" text. Blocks come from
// lib/concierge/rich-text.ts parseRichBlocks; every line still renders through
// InlineText, so nothing here builds markup from model text.
function MessageText({ text }: { text: string }) {
  const blocks = parseRichBlocks(text);
  return (
    <>
      {blocks.map((b, i) => {
        const gap = i === 0 ? 0 : 8;
        if (b.type === "heading") return <div key={i} style={{ marginTop: gap, fontWeight: 700, fontSize: "1em" }}><InlineText text={b.text} /></div>;
        if (b.type === "rule") return <hr key={i} style={{ margin: "10px 0", border: 0, borderTop: "1px solid var(--rpc-border-subtle)" }} />;
        if (b.type === "list") {
          const Tag = b.ordered ? "ol" : "ul";
          return (
            <Tag key={i} style={{ margin: `${gap}px 0 0`, paddingLeft: 18, whiteSpace: "normal" }}>
              {b.items.map((it, j) => <li key={j} style={{ marginTop: j ? 3 : 0 }}><InlineText text={it} /></li>)}
            </Tag>
          );
        }
        if (b.type === "table") {
          return (
            <div key={i} style={{ marginTop: gap, overflowX: "auto", whiteSpace: "normal" }}>
              <table style={{ borderCollapse: "collapse", fontSize: "0.92em", width: "100%" }}>
                {b.header ? (
                  <thead>
                    <tr>{b.header.map((h, j) => <th key={j} scope="col" style={{ textAlign: "left", padding: "4px 8px 4px 0", borderBottom: "1px solid var(--rpc-border)", fontWeight: 700, whiteSpace: "nowrap" }}><InlineText text={h} /></th>)}</tr>
                  </thead>
                ) : null}
                <tbody>
                  {b.rows.map((r, j) => (
                    <tr key={j}>{r.map((c, k) => <td key={k} style={{ padding: "4px 8px 4px 0", borderBottom: "1px solid var(--rpc-border-subtle)", verticalAlign: "top" }}><InlineText text={c} /></td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return <div key={i} style={{ marginTop: gap }}><InlineText text={b.text} /></div>;
      })}
    </>
  );
}

function FeedbackButtons({ sessionId, dbId, feedback: initialFeedback }: { messageId: string; sessionId: string; dbId?: number; feedback?: "up" | "down" | null }) {
  const [feedback, setFeedback] = useState<"up" | "down" | null>(initialFeedback || null);
  const [sent, setSent] = useState(false);
  const sendFeedback = async (value: "up" | "down") => {
    if (sent) return;
    setFeedback(value); setSent(true);
    try {
      await fetch("/api/support-chat/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId: dbId ?? null, sessionId, feedback: value }),
      });
    } catch { /* silent */ }
  };
  return (
    <div style={{ display: "flex", gap: 4, marginTop: 6, opacity: sent ? 0.5 : 1 }}>
      <button onClick={() => sendFeedback("up")} disabled={sent} style={{ background: feedback === "up" ? "rgba(52,211,153,0.15)" : "transparent", border: feedback === "up" ? "1px solid rgba(52,211,153,0.3)" : "1px solid var(--rpc-border)", borderRadius: 6, padding: "3px 8px", cursor: sent ? "default" : "pointer", fontSize: 13, color: feedback === "up" ? "var(--rpc-success-text)" : "var(--rpc-text-muted)" }} aria-label="Helpful">👍</button>
      <button onClick={() => sendFeedback("down")} disabled={sent} style={{ background: feedback === "down" ? "rgba(224,58,47,0.15)" : "transparent", border: feedback === "down" ? "1px solid rgba(224,58,47,0.3)" : "1px solid var(--rpc-border)", borderRadius: 6, padding: "3px 8px", cursor: sent ? "default" : "pointer", fontSize: 13, color: feedback === "down" ? "var(--rpc-red-text)" : "var(--rpc-text-muted)" }} aria-label="Not helpful">👎</button>
    </div>
  );
}

// Beta-flavored quick-suggestion pills. The dominant feel is feedback intake;
// one or two deal-flavored prompts remain so users can still escape into the
// concierge when they need it.
// ⚠ NO NARRATIVE-SEARCH DISCOVERY PILL HERE — one was added and REMOVED the
// same night, and the reason must not be re-discovered the hard way.
//
// "Find a game winner" looked like the perfect demo of narrative catalog
// search. It is the opposite: measured against production, the query returns a
// roster of the "For The Win" SET (including Blocks, which are not game
// winners) and does NOT return either of the two most famous Blazers game
// winners — Lillard's 2014 0.9-second series winner (Archive Set, `48:1652`)
// or the 2019 37-footer (Run It Back: Legacies, `121:4255`) — even though BOTH
// carry descriptions and one literally contains the word "game-winning".
//
// ⚠ THE "LENGTH-NORMALIZED TRIGRAM RANKING" EXPLANATION THAT USED TO SIT HERE
// WAS WRONG, and so was the fix built on it. Root cause, found on the third
// attempt (2026-08-14): rpc_search_catalog required EVERY query token, so one
// word the prose never uses annihilated the query. The prose says
// "game-winning" and "buzzer"; it never says "winner" or "beater".
//
// Fixed at the DB layer: a 3-or-more-token query may now miss one token, so
// "lillard buzzer beater" reaches `121:4255` at rank 6 and "lillard game
// winner" reaches `48:1652` at rank 20. A one- or two-word query still must
// match every word — relaxing there would degrade "lillard buzzer" into every
// Lillard moment.
//
// The pill STAYS OUT, because it would fire a bare two-word phrase and that is
// exactly the shape still unreachable: `game winner` cannot reach a moment
// whose prose says "game-winning", and there is no stemming to bridge it. The
// honest discovery hint is "player name + a distinctive word", which lives in
// the search empty-state copy and the concierge prompt instead. Re-add a
// narrative pill only if a phrase query is verified against BOTH slugs.
// ⚠ NO PILL MAY ASK FOR A BUY / SELL / INVEST CALL (2026-10-11). The prompt bans
// them and answers "should I buy?" with "I don't make buy/sell calls" — so a pill
// like "Best investment sets?" or "Skip or buy?" made a stranger's FIRST tap end
// in a refusal. Every pill asks for data a tool can return. Pinned by
// __tests__/concierge-pills-ask-for-data-not-a-call.test.ts.
const PAGE_DEFAULTS: Record<string, string[]> = {
  "sniper (nba-top-shot)": ["Bug on this page?", "Confusing on this page?", "Best deals right now", "Find me a LeBron deal"],
  "badges (nba-top-shot)": ["Bug on this page?", "How does X work?", "Most valuable badges?", "Check badges for Wembanyama"],
  "collection (nba-top-shot)": ["Bug with my collection view?", "Suggest a feature", "Analyze my portfolio", "Sets I'm close to completing?"],
  "sets (nba-top-shot)": ["Bug on this page?", "Confusing on this page?", "Cheapest set to complete?", "Which sets are most locked up?"],
  "packs (nba-top-shot)": ["Pack EV looks wrong?", "Suggest a feature", "Best value pack right now?", "How does Pack EV work?"],
  "overview (nba-top-shot)": ["Report a bug", "Suggest a feature", "Top sales today", "Where do I start?"],
  "market (nba-top-shot)": ["Bug on this page?", "Confusing filter?", "Show everything under $20", "Cheapest legendary right now"],
  "analytics (nba-top-shot)": ["A number looks off?", "Suggest a feature", "Top sales this week", "Hottest player this month"],

  "sniper (nfl-all-day)": ["Bug on this page?", "Suggest a feature", "Best All Day deals", "Find me a Mahomes deal"],
  "collection (nfl-all-day)": ["Bug with my collection view?", "Suggest a feature", "Analyze my All Day wallet", "Set completion progress"],
  "packs (nfl-all-day)": ["Pack EV looks wrong?", "Suggest a feature", "All Day pack EV", "What did All Day packs actually return?"],
  "sets (nfl-all-day)": ["Bug on this page?", "Confusing on this page?", "Cheapest All Day set", "Set bottlenecks"],
  "badges (nfl-all-day)": ["Bug on this page?", "How does X work?", "Rookie badges", "First Touchdown moments"],
  "overview (nfl-all-day)": ["Report a bug", "Suggest a feature", "Top All Day sales", "Where do I start?"],
  "market (nfl-all-day)": ["Bug on this page?", "Confusing filter?", "Show everything under $20", "Cheapest legendary right now"],
  "analytics (nfl-all-day)": ["A number looks off?", "Suggest a feature", "Top sales this week", "Hottest player this month"],

  "sniper (laliga-golazos)": ["Bug on this page?", "Suggest a feature", "Best Golazos deals", "Find me a Messi moment"],
  "collection (laliga-golazos)": ["Bug with my collection view?", "Suggest a feature", "Analyze my Golazos wallet", "Set completion"],
  "packs (laliga-golazos)": ["Pack EV looks wrong?", "Suggest a feature", "Golazos pack EV", "How does Pack EV work?"],
  "sets (laliga-golazos)": ["Bug on this page?", "Confusing on this page?", "Cheapest Golazos set", "Ídolos sets"],
  "overview (laliga-golazos)": ["Report a bug", "Suggest a feature", "Top Golazos sales", "Where do I start?"],
  "market (laliga-golazos)": ["Bug on this page?", "Confusing filter?", "Show everything under $20", "Cheapest legendary right now"],
  "analytics (laliga-golazos)": ["A number looks off?", "Suggest a feature", "Top sales this week", "Hottest player this month"],

  "sniper (disney-pinnacle)": ["Bug on this page?", "Suggest a feature", "Best Pinnacle deals", "Star Wars pins under $10"],
  "collection (disney-pinnacle)": ["Bug with my collection view?", "Suggest a feature", "Analyze my Pinnacle wallet", "Variant breakdown"],
  "overview (disney-pinnacle)": ["Report a bug", "Suggest a feature", "Top Pinnacle sales", "What is Pinnacle?"],
  "market (disney-pinnacle)": ["Bug on this page?", "Confusing filter?", "Show everything under $20", "Cheapest legendary right now"],
  "analytics (disney-pinnacle)": ["A number looks off?", "Suggest a feature", "Top sales this week", "Hottest player this month"],

  "sniper (ufc)": ["Bug on this page?", "Suggest a feature", "Best UFC deals", "Find me a McGregor moment"],
  "collection (ufc)": ["Bug with my collection view?", "Suggest a feature", "Analyze my UFC wallet", "What about the Aptos migration?"],
  "overview (ufc)": ["Report a bug", "Suggest a feature", "UFC Strike status", "Aptos migration"],

  sniper: ["Bug on this page?", "Suggest a feature", "Best deals right now", "Find me a deal"],
  badges: ["Bug on this page?", "How does X work?", "Most valuable badges?", "Badge premiums"],
  collection: ["Bug with my collection view?", "Suggest a feature", "Analyze my portfolio", "Set progress"],
  sets: ["Bug on this page?", "Confusing on this page?", "Cheapest set to complete?", "How is cost-to-complete priced?"],
  packs: ["Pack EV looks wrong?", "Suggest a feature", "Best value pack right now?", "How does Pack EV work?"],
  overview: ["Report a bug", "Suggest a feature", "Top sales today", "Where do I start?"],
  market: ["Bug on this page?", "Confusing filter?", "Show everything under $20", "Cheapest legendary right now"],
  analytics: ["A number looks off?", "Suggest a feature", "Top sales this week", "Hottest player this month"],

  // Entity pages (2026-09-13). The chat now receives the page's entity, so
  // "this one" resolves — these pills demonstrate it rather than describe it.
  edition: ["What's this one worth right now?", "Is this one listed, and at what?", "What badges does this carry?", "How has it traded over the past year?"],
  player: ["What's this player's most valuable moment?", "Which of their moments are rookies?", "Any of their moments listed under FMV?", "Bug on this page?"],
  team: ["Which rookies does this team have?", "What's most locked up for this team?", "What sold for this team today?", "Bug on this page?"],
  set: ["What would it cost me to finish this set?", "What's the floor across this set?", "Bug on this page?", "Suggest a feature"],
  series: ["What's the most valuable edition in this series?", "How does this series compare to the others?", "Bug on this page?", "Suggest a feature"],
  moment: ["What's this moment worth?", "Is this edition listed right now?", "What badges does it carry?", "Bug on this page?"],
};
const DEFAULT_SUGGESTIONS = ["Report a bug", "Suggest a feature", "Something looks off", "How does FMV work?"];

// ⚠ PUBLIC-SURFACE PILLS — added 2026-09-02 with the /insights + home mounts.
// The sets above were written for signed-in beta testers and they LEAD WITH
// FEEDBACK INTAKE: DEFAULT_SUGGESTIONS is three-quarters "report a bug /
// suggest a feature / something looks off". That is the right ask of a tester
// and the wrong first thing to show a stranger who arrived from Google on a
// public board and has never used the product — it asks them to report a bug in
// something they have not tried yet. These sets demonstrate a capability
// instead, which is what a first-time visitor needs in order to have a question
// at all. Feedback intake is still one tap away in the input and still priority
// #3 in the system prompt; it just does not lead.
const INSIGHTS_DEFAULTS = ["What is this board telling me?", "Biggest sales this week", "Anything listed under FMV right now?", "How is FMV calculated?"];

// Per-board overrides for the boards with the most traffic. Keyed by the board
// segment, matched against the "<board> (insights)" label.
const INSIGHTS_BOARD_DEFAULTS: Record<string, string[]> = {
  squeeze: ["What does squeeze % mean?", "Most squeezed editions right now", "How is locked supply counted?", "What's my wallet's exposure?"],
  "set-squeeze": ["What does squeeze % mean?", "Which sets are most locked up?", "Cheapest set for me to finish?", "How is this counted?"],
  "first-mint": ["Why is a #1 serial worth more?", "Who holds the grails?", "Is any #1 listed right now?", "How much premium does #1 carry?"],
  "underpriced-serials": ["What makes a serial special?", "Best value special serial right now", "How current is this feed?", "Find me a rookie special serial"],
  "top-sales": ["Biggest sales this week", "What drove that sale?", "Is that player heating up?", "How is FMV calculated?"],
  deals: ["How is a deal picked?", "Best deals right now", "Show me deals under $10", "How current is this feed?"],
  "pack-sniper": ["How does pack EV work?", "Best value pack right now", "Which packs beat their retail price?", "What did packs actually return?"],
  "pack-reality": ["What did packs actually return?", "How is realized EV different from EV?", "Best value pack right now", "Which packs returned more than they cost?"],
  rookies: ["How's the rookie market?", "Which rookies are moving?", "Cheapest rookie moments", "What is a Rookie Year badge?"],
  "account-value": ["What's my collection worth?", "How is FMV calculated?", "How do I check a wallet?", "What's liquid in my bag?"],
};

const PUBLIC_PAGE_DEFAULTS: Record<string, string[]> = {
  // 2026-11-10: the signed-in dashboard fell through to DEFAULT_SUGGESTIONS
  // ("Report a bug", "Suggest a feature", …). In the 11-03..11-10 week three of
  // six concierge opens closed without a message, all on the dashboard or home
  // with those pills showing. A member on their dashboard is looking at their
  // own collection — lead with that.
  dashboard: ["What's my collection worth?", "My most valuable moments", "Sets I'm close to completing?", "How is FMV calculated?"],
  home: ["What is Rip Packs City?", "What's my collection worth?", "Biggest sales this week", "Show me deals under $10"],
  about: ["How is FMV calculated?", "Which collections do you cover?", "Where does the data come from?", "Is it free?"],
  blog: ["What is Rip Packs City?", "How is FMV calculated?", "Biggest sales this week", "What's my collection worth?"],
  "early-access": ["What do I get with an account?", "Is it free?", "What's my collection worth?", "How is FMV calculated?"],
};

export default function SupportChat({ pageContext, pageEntity, collectionId, userWallet, ownerKey, walletConnected, signedInLabel }: {
  pageContext?: string; pageEntity?: { kind: string; slug: string } | null; collectionId?: string | null; userWallet?: string | null; ownerKey?: string | null; walletConnected?: boolean; signedInLabel?: string | null;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // "delete my history" (2026-10-03): DELETE /api/support-chat/history is
  // cookie-scoped — nothing in the request selects rows — and the widget only
  // offers it to a signed-in reader. The local transcript is cleared on
  // success so the panel does not keep showing turns the server no longer has.
  const [historyDeleteState, setHistoryDeleteState] = useState<"idle" | "working" | "done" | "failed">("idle");
  const deleteMyHistory = async () => {
    if (historyDeleteState === "working") return;
    const ok = typeof window !== "undefined"
      ? window.confirm("Delete your concierge chat history from RPC? Bug reports and feature requests you logged stay in the team's queue with your account detached from them. This cannot be undone.")
      : false;
    if (!ok) return;
    setHistoryDeleteState("working");
    try {
      const res = await fetch("/api/support-chat/history", { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setMessages([]);
      setHistoryDeleteState("done");
    } catch {
      setHistoryDeleteState("failed");
    }
  };
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId] = useState(() => getOrCreateSessionId());
  const [hasNewMessage, setHasNewMessage] = useState(false);
  const [contextLoaded, setContextLoaded] = useState(false);
  const [quickSuggestions, setQuickSuggestions] = useState<string[]>([]);
  const [inputFocused, setInputFocused] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // In-flight request, so the reader can stop a long answer (2026-10-24).
  const abortRef = useRef<AbortController | null>(null);
  // A quiet stretch (8 s with no new text) says "Still working on it…" — the
  // model can pause for up to ~30 s mid-answer (2026-12-21).
  const [quiet, setQuiet] = useState(false);
  const quietTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchQuiet = useCallback((on: boolean) => {
    if (quietTimer.current) clearTimeout(quietTimer.current);
    quietTimer.current = on ? setTimeout(() => setQuiet(true), QUIET_MS) : null;
    setQuiet(false);
  }, []);
  useEffect(() => () => { if (quietTimer.current) clearTimeout(quietTimer.current); }, []);

  const panelRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  // Did this mount ever send a user message? Drives concierge_closed_without_send.
  // A ref, not state: it must not re-render anything and must survive the close.
  const sentAnyRef = useRef(false);

  useEffect(() => {
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    messagesEndRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
  }, [messages]);
  useEffect(() => { if (isOpen) { setTimeout(() => inputRef.current?.focus(), 300); setHasNewMessage(false); } }, [isOpen]);

  // ── Funnel instrumentation ────────────────────────────────────────────────
  // Until 2026-09-02 the ONLY event this component emitted was
  // chat-message-sent, so a period with no conversations was ambiguous between
  // "nobody ever saw the launcher" and "people opened it and could not think of
  // a question" — which need opposite fixes. Open and abandon are the two reads
  // that separate them. Cheap: `track` coalesces by feature name per debounce
  // window, and failures are silent by design.
  //
  // ⛔ TRANSITIONS ONLY (2026-10-04). This effect also depends on pageContext /
  // collectionId / walletConnected, and the widget is mounted in LAYOUTS that
  // survive client-side navigation ((collections), teams, my-teams). Until this
  // date the effect fired on every run, so a panel left open while the reader
  // clicked team → edition → team re-emitted concierge_opened per page (webz_80,
  // 10-01: 10 "opens" in 15 min, one open panel), and after a close every
  // navigation re-emitted concierge_closed_without_send. R73's exit/falsifier
  // read those counts as reach. An event now fires only when isOpen CHANGES; the
  // page props are read at that moment, so an open is attributed to the page it
  // happened on.
  const prevOpenRef = useRef(false);
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = isOpen;
    if (isOpen === wasOpen) return; // a page/context change, not an open or a close
    if (isOpen) {
      track("concierge_opened", { page: pageContext ?? null, collection: collectionId ?? null, signed_in: !!walletConnected });
      return;
    }
    // Only an actual close counts as an abandon — the initial closed render is
    // not a transition (prevOpenRef starts false), so it never reaches here.
    if (!sentAnyRef.current) {
      track("concierge_closed_without_send", { page: pageContext ?? null, collection: collectionId ?? null, suggestions_shown: quickSuggestions.length });
    }
    // quickSuggestions is read, not depended on: re-firing this effect when the
    // pills arrive would emit a spurious abandon while the panel is still shut.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, pageContext, collectionId, walletConnected]);

  // One close path for Escape, the header ✕ and the launcher (2026-10-24): the ✕
  // used to drop focus on <body>, because the launcher hides while an input is
  // focused and a hidden element cannot take focus — clear that flag first.
  const closePanel = useCallback(() => {
    setIsOpen(false);
    setInputFocused(false);
    setTimeout(() => launcherRef.current?.focus(), 0);
  }, []);

  // Escape closes the panel and returns focus to the launcher. Every other
  // overlay on the site already does this (MomentDetailModal, PaywallModal,
  // GlobalSearch); the chat was the outlier, so a keyboard user who opened it
  // had no way back out and lost their place in the page.
  useEffect(() => {
    if (!isOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      // Don't steal Escape from a nested overlay that is handling it.
      if (!panelRef.current?.contains(document.activeElement)) return;
      e.stopPropagation();
      // The launcher hides itself (display:none) whenever an input is focused —
      // a mobile-keyboard affordance — and a hidden element cannot take focus.
      // Escape is almost always pressed FROM the input, so closePanel clears that
      // flag first; without it focus falls to <body> and a keyboard user is
      // dumped at the top of the page.
      closePanel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, closePanel]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    function handleFocusIn(e: FocusEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") {
        if (timer) clearTimeout(timer);
        setInputFocused(true);
      }
    }
    function handleFocusOut(e: FocusEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") {
        timer = setTimeout(() => setInputFocused(false), 150);
      }
    }
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleFocusOut);
    return () => {
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleFocusOut);
      if (timer) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!isOpen || contextLoaded || messages.length > 0) return;
    setContextLoaded(true);

    const fullKey = (pageContext || "").trim().toLowerCase();
    const pageName = fullKey.split("(")[0].trim();
    // Public surfaces resolve FIRST: an insights board's own name can collide
    // with a collection tab key ("market" is both), so the "(insights)" suffix
    // has to win before PAGE_DEFAULTS is consulted at all.
    const defaultSuggestions = fullKey.endsWith("(insights)")
      ? (INSIGHTS_BOARD_DEFAULTS[pageName] || INSIGHTS_DEFAULTS)
      : PUBLIC_PAGE_DEFAULTS[fullKey]
        || PAGE_DEFAULTS[fullKey]
        || PAGE_DEFAULTS[pageName]
        || DEFAULT_SUGGESTIONS;
    setQuickSuggestions(defaultSuggestions);

    // ⚠ Discovery for narrative search lives in the PILLS, not here. An earlier
    // pass added a sentence to both variants explaining that you can describe a
    // moment rather than name it; it was the right instinct in the wrong place.
    // This is the first thing a user reads, the prompt's own guidance is "one
    // tight, human line, not a menu dump", and most users are on mobile — every
    // clause added here is read by everyone and acted on by almost nobody. A
    // pill costs no reading, is one tap, and DEMONSTRATES the capability by
    // running it, which is strictly better teaching than describing it.
    const instantWelcome = ownerKey
      ? `Hey ${ownerKey} — RPC is in free beta, so I'm mostly here to help you get unstuck, answer how-things-work questions, and pass feedback to the team. I can also pull deals, check FMV, break down a wallet, and surface live market data — biggest sales, what's moving, rookies, scarcity — whenever you want.\n\nWhat's up?`
      : `Welcome to Rip Packs City. Ask me anything about Flow collectibles — what a moment is worth and why, what's listed under FMV right now, what a wallet holds, what packs actually return, the biggest sales this week. I can also explain anything on this page.\n\nWe're in free beta, so if something looks wrong or missing, tell me and it goes straight to the team.\n\nWhat can I help with?`;

    setMessages([{ id: "welcome", role: "system", text: instantWelcome, timestamp: new Date() }]);

    (async () => {
      try {
        const params = new URLSearchParams({ sessionId });
        if (pageContext) params.set("pageContext", pageContext);
        if (collectionId) params.set("collectionId", collectionId);
        if (ownerKey) params.set("ownerKey", ownerKey);
        const res = await fetch(`/api/support-chat/context?${params}`);
        if (!res.ok) return;
        const ctx = await res.json();

        // ⚠ The server's list is GENERIC ("Report a bug", "Suggest a feature",
        // …) and it is returned on every open, so assigning it straight over
        // the page defaults made the 35-entry PAGE_DEFAULTS map dead on every
        // session: a user on /packs never saw "Best value pack right now?",
        // they saw the same four pills as everyone else about 200ms after
        // opening. Page-specific prompts lead — they are what this screen
        // actually affords — and the server's contribution fills the tail.
        if (ctx.pageSuggestions && ctx.pageSuggestions.length > 0) {
          setQuickSuggestions((prev) => {
            const merged = [...prev];
            for (const s of ctx.pageSuggestions as string[]) {
              if (!merged.includes(s)) merged.push(s);
            }
            return merged.slice(0, 6);
          });
        }

        // Returning beta tester: rewrite the welcome with a warmer, status-aware message.
        if (ctx.returningBetaTester) {
          const open = ctx.lastOpenFeedback;
          const nameLine = ownerKey ? `Welcome back, ${ownerKey}.` : "Welcome back.";
          let statusLine: string | null = null;
          // 2026-10-03: what shipped SINCE THEY WERE LAST HERE outranks the
          // status of the single newest row. `null` = the read failed (unknown),
          // so it falls through to the last-row line, never to "nothing shipped".
          const rs = ctx.recentlyShipped as { count?: number; items?: { feedback_summary?: string }[] } | null | undefined;
          if (rs && typeof rs.count === "number" && rs.count > 0) {
            const named = (rs.items ?? []).map((i) => i.feedback_summary).filter((t): t is string => typeof t === "string" && t.length > 0).map((t) => `"${t}"`);
            const more = rs.count - named.length;
            const list = named.length ? `: ${named.join(", ")}${more > 0 ? ` (+${more} more)` : ""}` : "";
            statusLine = `Since your last visit, ${rs.count} of your request${rs.count === 1 ? "" : "s"} shipped${list}. Ask me "what shipped?" for the full list.`;
          } else if (open?.feedback_summary && !(String(open.feedback_status ?? "") === "shipped" && rs && typeof rs.count === "number")) {
            // ⚠ A shipped row is news ONCE: when recentlyShipped read OK and
            // found nothing since the last visit, the newest shipped row is old
            // and already announced (a July ship was re-announced on 10-24).
            const status = String(open.feedback_status ?? "new");
            if (status === "shipped") {
              statusLine = `Your last feedback ("${open.feedback_summary}") shipped — thanks for the catch.`;
            } else if (status === "in_progress") {
              statusLine = `Your last feedback ("${open.feedback_summary}") is in progress — the team is on it.`;
            } else if (status === "wontfix" || status === "duplicate") {
              statusLine = `Your last feedback ("${open.feedback_summary}") was triaged as ${status}.`;
            } else {
              statusLine = `Your last feedback ("${open.feedback_summary}") is still in the queue.`;
            }
          } else if (typeof ctx.conversationCount === "number" && ctx.conversationCount > 0) {
            statusLine = `${ctx.conversationCount} prior session${ctx.conversationCount === 1 ? "" : "s"} on file.`;
          }
          const text = [nameLine, statusLine, "What's up today?"].filter(Boolean).join(" ");
          setMessages((prev) => {
            const updated = [...prev];
            if (updated[0]?.id === "welcome") {
              updated[0] = { ...updated[0], text };
            }
            return updated;
          });
        } else if (ctx.returningUser && ctx.lastTopics?.length > 0) {
          setMessages((prev) => {
            const updated = [...prev];
            if (updated[0]?.id === "welcome") {
              updated[0] = {
                ...updated[0],
                text: `Welcome back! Last time we touched on ${ctx.lastTopics.join(", ")}. What's up today?`,
              };
            }
            return updated;
          });
        }

        // Beta posture: do NOT auto-fire a market-pulse / dailyDeal follow-up
        // after the greeting. The first thing the user sees is the personalized
        // welcome plus quick-suggestion pills, full stop. The bot can fetch
        // live market context via search_live_deals / get_fmv when the user
        // asks (e.g. clicks the "Pull live deals" pill or asks for a player).
      } catch { /* context fetch failed silently — static welcome already shown */ }
    })();
  }, [isOpen, contextLoaded, messages.length, walletConnected, ownerKey, sessionId, pageContext, collectionId]);


  const sendMessage = useCallback(async (overrideText?: string) => {
    const trimmed = (overrideText || input).trim();
    if (!trimmed || isLoading) return;
    track("chat-message-sent", { length: trimmed.length });
    sentAnyRef.current = true;
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: "user", text: trimmed, timestamp: new Date() }]);
    setInput(""); setIsLoading(true); watchQuiet(true);
    const history = messages
      .filter((m) => m.id !== "typing" && m.text !== "..." && !m.isError)
      .map((m) => ({
        role: (m.role === "system" ? "user" : m.role) as "user" | "assistant",
        content: m.role === "system" ? `[system] ${m.text}` : m.text,
      }));
    setMessages((prev) => [...prev, { id: "typing", role: "system", text: "...", timestamp: new Date() }]);
    const visit = getFunnelContext();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/support-chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          message: trimmed,
          sessionId,
          ownerKey: ownerKey || null,
          userWallet: userWallet || null,
          pageContext: pageContext || null,
          pageEntity: pageEntity ?? null,
          collectionId: collectionId || null,
          walletConnected: !!walletConnected,
          conversationHistory: history,
          stream: true,
          // Joins this chat to the visit's other beacons (page views, funnel
          // events, outbound clicks) — lib/concierge/visit-link.ts.
          visitSessionId: visit.sessionId,
          visitReferrer: visit.referrer,
        }),
      });
      if (res.status === 429) {
        // The server's own copy names WHICH limit (hourly, daily quota, global
        // budget); the generic line is only the fallback.
        const body429: { response?: unknown } = await res.json().catch(() => ({}));
        const msg429 = typeof body429.response === "string" && body429.response.trim() && body429.response.length < 400
          ? body429.response
          : "You’ve sent a lot of messages — I need a short break. Come back in an hour and I’ll be ready to help again.";
        setMessages((prev) => prev.filter((m) => m.id !== "typing"));
        setMessages((prev) => [...prev, errorBubble(msg429)]);
        return;
      }
      // A refused request (400 / 403 / 413) carries `{ error }`, not an answer.
      // Say what happened and hand the user's text back instead of rendering
      // "Sorry, try again?" as if the concierge had replied.
      if (!res.ok) {
        const errBody: { error?: unknown } = await res.json().catch(() => ({}));
        const reason = typeof errBody.error === "string" && errBody.error.length < 200 ? errBody.error : `the request failed (HTTP ${res.status})`;
        setMessages((prev) => prev.filter((m) => m.id !== "typing"));
        setMessages((prev) => [...prev, errorBubble(`That message didn’t go through: ${reason}. Your text is back in the box — edit it and try again.`)]);
        setInput((cur) => cur || trimmed);
        return;
      }

      const isStream = res.headers.get("x-rpc-stream") === "1" && res.body;
      if (!isStream) {
        const data = await res.json();
        setMessages((prev) => prev.filter((m) => m.id !== "typing"));
        // Coerce escalated || escalate so the concierge_unavailable case
        // (server emits escalate=true, escalated=false) reuses the existing
        // "Flagged for Trevor" banner and suppresses thumbs-up/down on a
        // message the bot didn't actually answer.
        setMessages((prev) => [...prev, { id: `b_${Date.now()}`, dbId: data.messageId, role: "assistant", text: data.response || "Sorry, try again?", isError: !data.response || isErrorCategory(data.category), escalated: !!(data.escalated || data.escalate), momentCards: data.momentCards, feedback: null, timestamp: new Date() }]);
        if (!isOpen) setHasNewMessage(true);
        return;
      }

      const msgId = `b_${Date.now()}`;
      setMessages((prev) => prev.filter((m) => m.id !== "typing"));
      setMessages((prev) => [...prev, { id: msgId, role: "assistant", text: "", feedback: null, timestamp: new Date() }]);

      const reader = (res.body as ReadableStream).getReader();
      const decoder = new TextDecoder();
      let textSoFar = "";
      let metaJson = "";
      let metaSeen = false;
      let meta: any = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        watchQuiet(true);
        const chunk = decoder.decode(value, { stream: true });
        if (metaSeen) {
          metaJson += chunk;
          continue;
        }
        const sep = chunk.indexOf("\x1e");
        if (sep === -1) {
          textSoFar += chunk;
          setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, text: textSoFar } : m));
        } else {
          textSoFar += chunk.slice(0, sep);
          setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, text: textSoFar } : m));
          metaJson = chunk.slice(sep + 1);
          metaSeen = true;
        }
      }
      if (metaSeen && metaJson.trim()) {
        try { meta = JSON.parse(metaJson); } catch { meta = null; }
      }
      if (meta) {
        // A streamed error/outage line (category concierge_* / rate_limit / error)
        // is not an answer: no thumbs, and never replayed to the model as one.
        setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, dbId: meta.messageId, escalated: !!(meta.escalated || meta.escalate), momentCards: meta.momentCards, isError: isErrorCategory(meta.category) || undefined } : m));
      }
      if (!isOpen) setHasNewMessage(true);
    } catch (err) {
      // The reader pressed Stop: keep what arrived, add nothing alarming.
      if ((err as { name?: string })?.name === "AbortError") {
        setMessages((prev) => prev.filter((m) => m.id !== "typing" && !(m.role === "assistant" && m.text === "" && !m.isError)));
        return;
      }
      setMessages((prev) => prev.filter((m) => m.id !== "typing"));
      setMessages((prev) => [...prev, errorBubble("Connection issue — your message may not have sent. Your text is back in the box; try again in a moment.")]);
      setInput((cur) => cur || trimmed);
    } finally {
      abortRef.current = null;
      setIsLoading(false);
      watchQuiet(false);
      // The input is readOnly (not disabled) while loading so it keeps focus;
      // restore it explicitly for the suggestion-pill path, which moves focus.
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [input, isLoading, sessionId, ownerKey, userWallet, pageContext, pageEntity, collectionId, walletConnected, isOpen, messages, watchQuiet]);

  useEffect(() => {
    function handleAsk(e: Event) {
      const detail = (e as CustomEvent).detail as { text?: string } | undefined;
      const text = detail?.text?.trim();
      if (!text) return;
      setIsOpen(true);
      setTimeout(() => { sendMessage(text); }, 80);
    }
    window.addEventListener("rpc-concierge-ask", handleAsk);
    return () => window.removeEventListener("rpc-concierge-ask", handleAsk);
  }, [sendMessage]);

  const handleKeyDown = (e: React.KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } };

  return (
    <>
      <style>{`
        @keyframes rpc-chat-slide-up { from { opacity: 0; transform: translateY(16px) scale(0.95); } to { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes rpc-chat-fade-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes rpc-pulse { 0%, 80%, 100% { opacity: 0.3; transform: scale(0.8); } 40% { opacity: 1; transform: scale(1); } }
        @keyframes rpc-badge-pop { 0% { transform: scale(0); } 70% { transform: scale(1.2); } 100% { transform: scale(1); } }
        .rpc-chat-panel { animation: rpc-chat-slide-up 0.25s ease-out; bottom: calc(88px + env(safe-area-inset-bottom, 0px)); height: min(580px, calc(100vh - 120px)); height: min(580px, calc(100dvh - 120px - env(safe-area-inset-bottom, 0px))); }
        .rpc-chat-input { resize: none; font-family: inherit; line-height: 1.4; max-height: 120px; }
        @media (pointer: coarse) { .rpc-chat-iconbtn { min-width: 44px; min-height: 44px; } }
        .rpc-msg-enter { animation: rpc-chat-fade-in 0.2s ease-out; }
        .rpc-typing-dot { width: 6px; height: 6px; border-radius: 50%; background: #888; display: inline-block; margin: 0 2px; }
        .rpc-typing-dot:nth-child(1) { animation: rpc-pulse 1.2s infinite 0s; }
        .rpc-typing-dot:nth-child(2) { animation: rpc-pulse 1.2s infinite 0.2s; }
        .rpc-typing-dot:nth-child(3) { animation: rpc-pulse 1.2s infinite 0.4s; }
        .rpc-badge-new { animation: rpc-badge-pop 0.3s ease-out; }
        .rpc-chat-input:focus { outline: none; box-shadow: 0 0 0 2px rgba(224, 58, 47, 0.4); }
        .rpc-chat-scrollbar::-webkit-scrollbar { width: 4px; }
        .rpc-chat-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .rpc-chat-scrollbar::-webkit-scrollbar-thumb { background: #333; border-radius: 2px; }
        .rpc-hide-scrollbar::-webkit-scrollbar { display: none; }
        @media (max-width: 768px) {
          .rpc-chat-bubble { bottom: 68px !important; right: 10px !important; width: 44px !important; height: 44px !important; font-size: 19px !important; border-radius: 12px !important; }
          .rpc-chat-panel { bottom: calc(124px + env(safe-area-inset-bottom, 0px)) !important; height: min(580px, calc(100vh - 150px)) !important; height: min(580px, calc(100dvh - 150px - env(safe-area-inset-bottom, 0px))) !important; }
          /* iOS zooms the page when a focused field is under 16px. */
          .rpc-chat-input { font-size: 16px !important; }
        }
      `}</style>

      {isOpen && (
        <div
          ref={panelRef}
          className="rpc-chat-panel"
          role="dialog"
          aria-modal="false"
          aria-label="RPC Concierge chat"
          style={{ position: "fixed", right: 16, width: "min(400px, calc(100vw - 32px))", background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: 16, display: "flex", flexDirection: "column", overflow: "hidden", zIndex: 9998, boxShadow: "var(--shadow-elevated, 0 24px 80px rgba(0,0,0,0.6))" }}>
          <div style={{ padding: "14px 16px", background: "linear-gradient(135deg, var(--rpc-red-bg) 0%, var(--rpc-surface) 100%)", borderBottom: "1px solid var(--rpc-border-subtle)", display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: "linear-gradient(135deg, var(--rpc-red) 0%, #b82e25 100%)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, flexShrink: 0 }}>🏙️</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: "var(--rpc-text-primary)", letterSpacing: "-0.01em" }}>RPC Concierge</div>
              <div style={{ fontSize: 11, color: "var(--rpc-text-muted)", marginTop: 1 }}>
                {signedInLabel ? `Signed in as ${signedInLabel}` : "AI concierge · Powered by Claude"}
                {signedInLabel ? (
                  <>
                    {" · "}
                    <button
                      type="button"
                      onClick={deleteMyHistory}
                      disabled={historyDeleteState === "working"}
                      aria-label="Delete my chat history"
                      title="Deletes your past concierge conversations from RPC. Bug reports and feature requests you logged are kept, with your account detached from them."
                      style={{ background: "none", border: "none", padding: 0, font: "inherit", color: "var(--rpc-text-muted)", textDecoration: "underline", textUnderlineOffset: 2, cursor: historyDeleteState === "working" ? "default" : "pointer" }}
                    >
                      {historyDeleteState === "working" ? "deleting…" : historyDeleteState === "done" ? "history deleted" : historyDeleteState === "failed" ? "delete failed — try again" : "delete my history"}
                    </button>
                  </>
                ) : null}
              </div>
            </div>
            <button type="button" onClick={closePanel} aria-label="Close chat" className="rpc-chat-iconbtn" style={{ background: "none", border: "none", color: "var(--rpc-text-muted)", cursor: "pointer", padding: 4, fontSize: 18, lineHeight: 1, borderRadius: 6 }}>✕</button>
          </div>

          {/* role=log is a polite live region. While an answer streams the log is
              aria-busy, so a screen reader waits and reads the finished reply
              once instead of re-reading partial sentences on every chunk
              (2026-10-24). */}
          <div
            className="rpc-chat-scrollbar"
            role="log"
            aria-live="polite"
            aria-busy={isLoading}
            aria-label="Conversation"
            style={{ flex: 1, overflowY: "auto", padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10 }}>
            {messages.map((msg, i) => {
              // The bubble being written now. The server sends headers at once, so
              // it exists (empty) well before the first word: show the dots in it.
              const live = isLoading && i === messages.length - 1 && msg.role !== "user";
              const waiting = msg.id === "typing" || (live && !msg.text);
              return (
              <div key={msg.id} className="rpc-msg-enter" style={{ display: "flex", flexDirection: "column", alignItems: msg.role === "user" ? "flex-end" : "flex-start" }}>
                <div style={{
                  maxWidth: "88%", padding: "10px 14px",
                  borderRadius: msg.role === "user" ? "14px 14px 4px 14px" : "14px 14px 14px 4px",
                  background: msg.role === "user" ? "linear-gradient(135deg, var(--rpc-red-fill) 0%, #c43028 100%)" : msg.role === "system" ? "var(--rpc-success-bg, rgba(52,211,153,0.08))" : "var(--rpc-surface-raised)",
                  // brand-exception: white text on the red user bubble
                  color: msg.role === "user" ? "#fff" : "var(--rpc-text-primary)", fontSize: 13.5, lineHeight: 1.5,
                  whiteSpace: "pre-wrap", wordBreak: "break-word",
                  border: msg.role === "system" ? "1px solid rgba(52,211,153,0.22)" : msg.role !== "user" ? "1px solid var(--rpc-border-subtle)" : "none",
                }}>
                  {waiting ? (
                    <span style={{ display: "inline-flex", alignItems: "center", padding: "4px 0" }}>
                      <span className="sr-only">Concierge is typing</span>
                      <span aria-hidden="true" className="rpc-typing-dot" /><span aria-hidden="true" className="rpc-typing-dot" /><span aria-hidden="true" className="rpc-typing-dot" />
                    </span>
                  ) : msg.role === "user" ? (
                    // The user's own text is never marked up — echoing their
                    // input back through a linkifier would be surprising.
                    msg.text
                  ) : (
                    <MessageText text={msg.text} />
                  )}
                  {live && quiet && (
                    <div role="status" style={{ marginTop: 6, fontSize: 12, color: "var(--rpc-text-secondary)" }}>Still working on it…</div>
                  )}
                  {msg.escalated && (
                    <div style={{ marginTop: 8, padding: "6px 10px", background: "rgba(224,58,47,0.1)", border: "1px solid rgba(224,58,47,0.25)", borderRadius: 8, fontSize: 12, color: "var(--rpc-red-text)" }}>📋 Flagged for the team — we&apos;ll follow up</div>
                  )}
                </div>
                {msg.momentCards && msg.momentCards.length > 0 && (
                  <div style={{ maxWidth: "88%", width: "100%", marginTop: 4 }}>
                    {msg.momentCards.map((card, i) => (<MomentCardUI key={`${msg.id}_c${i}`} card={card} />))}
                  </div>
                )}
                {msg.role === "assistant" && !msg.escalated && !msg.isError && !waiting && (
                  <FeedbackButtons messageId={msg.id} sessionId={sessionId} dbId={msg.dbId} feedback={msg.feedback} />
                )}
              </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {quickSuggestions.length > 0 && (
            <div style={{ overflowX: "auto", whiteSpace: "nowrap", padding: "8px 12px", display: "flex", gap: 6, scrollbarWidth: "none", flexShrink: 0 }} className="rpc-hide-scrollbar">
              {quickSuggestions.map((suggestion) => (
                <button key={suggestion} onClick={() => { track("concierge_suggestion_clicked", { suggestion }); sendMessage(suggestion); }} disabled={isLoading} style={{ fontSize: 12, color: "var(--rpc-text-secondary)", background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", padding: "6px 12px", borderRadius: 20, cursor: isLoading ? "default" : "pointer", transition: "border-color 0.15s, color 0.15s", whiteSpace: "nowrap", flexShrink: 0 }}
                  onMouseEnter={(e) => { (e.target as HTMLElement).style.borderColor = "var(--rpc-red)"; (e.target as HTMLElement).style.color = "var(--rpc-text-primary)"; }}
                  onMouseLeave={(e) => { (e.target as HTMLElement).style.borderColor = "var(--rpc-border)"; (e.target as HTMLElement).style.color = "var(--rpc-text-secondary)"; }}>
                  {suggestion}
                </button>
              ))}
            </div>
          )}

          <div style={{ padding: "10px 14px 14px", borderTop: "1px solid var(--rpc-border-subtle)", background: "var(--rpc-bg-elev)", flexShrink: 0 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {/* A textarea, so Shift+Enter really adds a line (the old type="text"
                  input made that branch unreachable); it grows to ~5 lines. */}
              <textarea ref={inputRef} className="rpc-chat-input" rows={1} value={input}
                onChange={(e) => { setInput(e.target.value); const el = e.currentTarget; el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 120)}px`; }}
                onKeyDown={handleKeyDown}
                aria-label="Message the RPC concierge"
                // 2026-12-06: one short line. The two longer ones wrapped in a
                // one-row box at phone width and the second line was cut off.
                placeholder="Ask a question or report a bug…"
                maxLength={2000} readOnly={isLoading} aria-busy={isLoading}
                style={{ flex: 1, padding: "10px 14px", background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: 10, color: "var(--rpc-text-primary)", fontSize: 13.5, transition: "box-shadow 0.15s" }} />
              {isLoading ? (
                <button type="button" onClick={() => abortRef.current?.abort()} aria-label="Stop the answer" title="Stop"
                  style={{ width: 38, height: 38, borderRadius: 10, border: "1px solid var(--rpc-border-hover)", background: "var(--rpc-surface-hover)", color: "var(--rpc-text-primary)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, flexShrink: 0 }}>■</button>
              ) : (
              <button onClick={() => sendMessage()} disabled={!input.trim() || isLoading} aria-label="Send"
                style={{ /* brand-exception: white arrow on the red send button */ width: 38, height: 38, borderRadius: 10, border: "none", background: input.trim() && !isLoading ? "linear-gradient(135deg, var(--rpc-red-fill) 0%, #c43028 100%)" : "var(--rpc-surface-hover)", color: input.trim() && !isLoading ? "#fff" : "var(--rpc-text-ghost)", cursor: input.trim() && !isLoading ? "pointer" : "not-allowed", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, flexShrink: 0 }}>↑</button>
              )}
            </div>
            <div style={{ marginTop: 6, fontSize: 10, color: "var(--rpc-text-muted)", textAlign: "center" }}>AI assistant, it can be wrong · Messages go to Anthropic and are kept 90 days · Not financial advice</div>
          </div>
        </div>
      )}

      {/* The launcher and the panel's header ✕ are two different controls, so
          they must not share an accessible name — "Close chat" on both left a
          screen-reader user with two identical targets and no way to tell them
          apart. */}
      <button ref={launcherRef} onClick={() => setIsOpen((o) => !o)} aria-label={isOpen ? "Close RPC concierge" : "Open RPC concierge"}
        aria-expanded={isOpen}
        data-tour-anchor="chatbot-launcher"
        className={`rpc-chat-bubble${inputFocused ? " hidden" : ""}`}
        style={{ /* brand-exception: white glyph on the red launcher (surface token when open) */ position: "fixed", bottom: 20, right: 16, width: 52, height: 52, borderRadius: 14, border: "none", background: isOpen ? "var(--rpc-surface-hover)" : "linear-gradient(135deg, var(--rpc-red-fill) 0%, #b82e25 100%)", color: isOpen ? "var(--rpc-text-primary)" : "#fff", cursor: "pointer", display: inputFocused ? "none" : "flex", alignItems: "center", justifyContent: "center", fontSize: 22, zIndex: 9999, boxShadow: isOpen ? "0 4px 20px rgba(0,0,0,0.3)" : "0 4px 24px rgba(224,58,47,0.35), 0 0 0 1px rgba(224,58,47,0.15)", transition: "transform 0.15s, background 0.2s, box-shadow 0.2s" }}
        onMouseEnter={(e) => { (e.target as HTMLElement).style.transform = "scale(1.06)"; }}
        onMouseLeave={(e) => { (e.target as HTMLElement).style.transform = "scale(1)"; }}>
        {isOpen ? "✕" : "💬"}
        {hasNewMessage && !isOpen && (<span className="rpc-badge-new" style={{ position: "absolute", top: -4, right: -4, width: 14, height: 14, borderRadius: "50%", background: "var(--rpc-success)", border: "2px solid var(--rpc-surface)" }} />)}
      </button>
    </>
  );
}
