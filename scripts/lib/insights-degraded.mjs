// scripts/lib/insights-degraded.mjs — read a served /insights page for the degraded-board notice.
//
// Pure helpers for scripts/qa/insights-degraded-census.mjs, kept here so the parsing is unit-tested
// (__tests__/qa-insights-degraded-census.test.ts) without a network.

import { readdirSync, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * The /insights boards next.config.ts PERMANENTLY redirects with no condition — a plain
 * `{ source: "/insights/<board>", …, permanent: true }` entry. Such a board is retired: its page.tsx
 * stays on disk for the guards that read it, but no visitor reaches it (2026-12-21: /insights/pack-sniper
 * 308s to the Packs tab, and the census read that 308 as a broken board, Smoke Tests red three deploys).
 * A redirect with a `has`/`missing` condition does not retire the board: the plain path still renders.
 */
export function permanentlyRedirectedBoards(nextConfigSrc) {
  const out = new Set()
  const re = /\{\s*source:\s*"\/insights\/([a-z0-9-]+)"\s*,([^{}]*)\}/g
  for (const m of nextConfigSrc.matchAll(re)) {
    if (/permanent:\s*true/.test(m[2]) && !/\b(has|missing):/.test(m[2])) out.add(m[1])
  }
  return out
}

/** Every /insights board that has a page of its own — derived from the tree, never a list — minus retired ones. */
export function discoverInsightsBoards(repoRoot) {
  const dir = join(repoRoot, "app", "insights")
  const cfg = join(repoRoot, "next.config.ts")
  const retired = existsSync(cfg) ? permanentlyRedirectedBoards(readFileSync(cfg, "utf8")) : new Set()
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("[") && !e.name.startsWith("(") && existsSync(join(dir, e.name, "page.tsx")))
    .map((e) => e.name)
    .filter((n) => !retired.has(n))
    .sort()
}

const decode = (s) =>
  s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, "").trim()

/**
 * What a served page says about its own read.
 *   notice    — the DegradedDataNotice headline (components/insights/DegradedDataNotice.tsx), or null.
 *               Matched on the ELEMENT (`<div class="rpc-ins-degraded" role="status"`), not the class
 *               name: the component's own <style> block names the class too.
 *   failedCopy — a board client's own "Couldn't load …" sentence, or null. A page can carry this
 *               without the notice (a client-fetched panel) and the notice without this.
 */
export function readDegraded(html) {
  const n = /<div class="rpc-ins-degraded" role="status"[^>]*>[\s\S]*?<p class="rpc-ins-degraded-copy">([\s\S]*?)<\/p>/.exec(html)
  const c = /(Couldn(?:&#x27;|')t load[^<]{0,200})/.exec(html)
  return { notice: n ? decode(n[1]) : null, failedCopy: c ? decode(c[1]) : null }
}

/** True when the HTML is this board's own page: it carries the board's self-canonical link. */
export function isBoardPage(html, board) {
  const m = /<link rel="canonical" href="([^"]+)"/.exec(html)
  return Boolean(m) && new URL(m[1], "https://x.invalid").pathname.replace(/\/$/, "") === `/insights/${board}`
}

/**
 * One board's verdict from its response.
 *   DEGRADED   — 200, and the HTML carries the notice or a board's failed-read sentence.
 *   ok         — 200, the HTML is this board's page (self-canonical), and it carries neither.
 *   UNREADABLE — 200, but not this board's page. A bot-challenge or error shell answers 200 with
 *                no notice in it; without this arm it would be counted as a healthy board.
 *   NOT-200    — anything else.
 */
export function boardVerdict({ board, status, html, cache, age }) {
  if (status !== 200) return { verdict: "NOT-200", status, cache, age, notice: null, failedCopy: null }
  const d = readDegraded(html)
  if (d.notice || d.failedCopy) return { verdict: "DEGRADED", status, cache, age, ...d }
  return { verdict: isBoardPage(html, board) ? "ok" : "UNREADABLE", status, cache, age, ...d }
}
