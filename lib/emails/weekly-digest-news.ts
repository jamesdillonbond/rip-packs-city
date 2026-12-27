// lib/emails/weekly-digest-news.ts
//
// "New on Rip Packs City" (2026-11-17): features members asked for, shipped, and then did not find
// (zero human use in the week after each shipped). Each item drops out of the email by itself
// NEW_ITEM_DAYS after it shipped, so a stale "new" line cannot linger.
// 2026-11-30: the SAME list feeds the dashboard's "New on RPC" strip (components/dashboard/
// NewOnRpcStrip.tsx) — the email brought ~4 clicks a week, so the news also goes where members are.

import { emailLink } from "./email-link"

const NEW_ITEM_DAYS = 28;
export type NewItem = { shipped: string; title: string; line: string; path: string; campaign: string };
export const NEW_ITEMS: NewItem[] = [
  { shipped: "2026-11-14", title: "Serial search", line: "Find every listed copy of a serial number across all editions.", path: "/nba-top-shot/sniper?serialNo=1", campaign: "new_serial_search" },
  // ↑ 2026-12-06 (onboarding audit, finding 6): the bare /sniper link opened the ordinary deals
  //   board, not the serial search the line promised; ?serialNo=1 opens every listed #1.
  { shipped: "2026-11-14", title: "Your open offers", line: "See every offer you have out and which ones have been outbid.", path: "/nba-top-shot/analytics", campaign: "new_open_offers" },
  { shipped: "2026-11-16", title: "Compare collections", line: "Put two collections side by side before you trade.", path: "/trades/compare", campaign: "new_compare" },
  // 2026-11-30 (activity review): every page-view of these in their first days was internal.
  { shipped: "2026-11-26", title: "Interactive slab", line: "Open any Moment, Pin or Card to tilt and flip it — that season's stats are on the back.", path: "/nba-top-shot/collection", campaign: "new_slab" },
  { shipped: "2026-11-27", title: "Top Collector Leaderboard", line: "See who holds the most of every team and player, on each team hub.", path: "/teams", campaign: "new_top_collectors" },
  { shipped: "2026-11-28", title: "MFL and Ballerz", line: "Two more Flow collections: binders, markets and values for MFL and Ballerz.", path: "/mfl/overview", campaign: "new_mfl_ballerz" },
  { shipped: "2026-12-06", title: "MFL listings", line: "Newly listed MFL Players priced under what similar ones sold for, and any MFL Player by name.", path: "/mfl/market", campaign: "new_mfl_listings" },
  { shipped: "2026-12-27", title: "Your Moments in today's games", line: "See today's NBA games with the Top Shot Moments you hold of players on each team.", path: "/my-teams", campaign: "new_todays_games" },
];
export function currentNewItems(now: Date): NewItem[] {
  return NEW_ITEMS.filter((i) => {
    const age = (now.getTime() - Date.parse(`${i.shipped}T12:00:00-08:00`)) / 86_400_000;
    return age >= 0 && age <= NEW_ITEM_DAYS;
  });
}
const escHtml = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The "New on Rip Packs City" block for the weekly email: HTML and plain-text lines (empty when nothing is current). */
export function buildNewItemsBlock(origin: string, now: Date): { html: string; text: string[] } {
  const news = currentNewItems(now).map((i) => ({ ...i, url: emailLink(`${origin}${i.path}`, "weekly_digest", i.campaign) }))
  if (!news.length) return { html: "", text: [] }
  const html = `<div style="border:1px solid rgba(255,255,255,0.1);border-radius:12px;padding:16px 20px;margin-bottom:20px">
      <div style="font-size:11px;color:rgba(255,255,255,0.5);text-transform:uppercase;letter-spacing:.12em;margin-bottom:8px">New on Rip Packs City</div>
      ${news.map((i) => `<div style="font-size:13px;line-height:1.5;margin-top:6px"><a href="${escHtml(i.url)}" style="color:#fff;font-weight:700">${escHtml(i.title)}</a> <span style="color:rgba(255,255,255,0.65)">· ${escHtml(i.line)}</span></div>`).join("")}
    </div>`
  const text = ["", "New on Rip Packs City:", ...news.map((i) => `- ${i.title}: ${i.line} ${i.url}`)]
  return { html, text }
}
