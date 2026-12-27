// lib/analytics/ai-prompts.ts
//
// Copy-and-paste prompts that point Claude, ChatGPT or a coding agent at RPC's free public data
// (2026-12-27; the format is the one Top Shot's builder page uses). Shown on /analytics/api.
//
// ⚠ Every path named here must answer without an account, and every field must exist in the live
// response. __tests__/lib-analytics-ai-prompts.test.ts pins the paths to real routes and the
// proxy's public list. RPC's pricing confidence is internal: no prompt asks for it.

export const RPC_ORIGIN = "https://www.rippackscity.com"

export interface AiPrompt {
  id: string
  title: string
  line: string
  /** Works in an ordinary chat that can open links; false = needs to run code on a computer. */
  chatOnly: boolean
  prompt: string
}

const RULES =
  "Fetch the data with a Python script on my computer, never from a web page's own JavaScript, because most of these addresses do not answer other websites. " +
  "Save what you fetch and wait a second between requests. Show prices in US dollars. If a value is missing, say so; never show it as zero. " +
  "Add 'Data from Rip Packs City' with a link to https://www.rippackscity.com. Nothing here is investment advice, so don't tell me what to buy or sell. I don't write code, so walk me through running it."

export const AI_PROMPTS: AiPrompt[] = [
  {
    id: "edition-value",
    title: "What is this Moment worth?",
    line: "One NBA Top Shot edition, priced from recent sales.",
    chatOnly: true,
    prompt:
      `Ask me for an NBA Top Shot edition page on Rip Packs City. The link looks like ${RPC_ORIGIN}/nba-top-shot/edition/219:7421 and the part after /edition/ is the edition key. Then open ${RPC_ORIGIN}/api/fmv?edition= followed by that key. If you can't open it, give me the link and ask me to paste what it shows. Tell me the fair market value (fmv), the recent average sale price (aspUsd), how many sold in 30 days (salesCount30d) and how many days since the last sale (daysSinceSale). If the answer has an error, say the edition was not found or has no price yet. Then ask if I want a serial number checked: add &serial= and the number, and use adjustedFmv. Nothing here is investment advice, so don't tell me what to buy or sell.`,
  },
  {
    id: "price-list",
    title: "A price list for your Moments",
    line: "Up to 100 editions in one page you can open again tomorrow.",
    chatOnly: false,
    prompt:
      `Build me a price list for my NBA Top Shot Moments. Read ${RPC_ORIGIN}/analytics/api first; it documents the API you will use. ` +
      "Ask me for my edition keys (setID:playID, the part after /edition/ in a Rip Packs City edition link) and serial numbers, up to 100. " +
      `Send them in one POST to ${RPC_ORIGIN}/api/fmv. Make one HTML page with a table: edition, serial, fair market value, value for that serial, sales in 30 days, days since the last sale, and the total. ` +
      "Leave editions that come back with an error out of the total and list them underneath. " + RULES,
  },
  {
    id: "market-week",
    title: "The week in digital collectibles",
    line: "Sales and buyers across every collection RPC tracks.",
    chatOnly: false,
    prompt:
      `Build me a one-page weekly recap from ${RPC_ORIGIN}/api/public/insights/market-pulse. ` +
      "Each row is a collection. Show its name, sales and volume over 7 days, buyers over 7 days and the top sale, largest volume first. " +
      `Then add the ten biggest recent sales from ${RPC_ORIGIN}/api/public/insights/top-sales with the player, set, serial number, price and date. Convert dates to my time zone; ask me which one. ` + RULES,
  },
  {
    id: "rookie-tracker",
    title: "A rookie class tracker",
    line: "The 2025 NBA rookies on Top Shot, compared with your last visit.",
    chatOnly: false,
    prompt:
      `Build me a rookie tracker from ${RPC_ORIGIN}/api/public/insights/rookies. ` +
      "Show each player's editions, sales in 30 days, sales total in 30 days and highest sale in 30 days. Let me sort by any column and search by name. " +
      "Save each day's numbers on my computer, and on later runs show how many more or fewer sales each player has than last time. On the first run, compare nothing. " + RULES,
  },
]
