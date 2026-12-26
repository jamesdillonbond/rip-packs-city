// app/(collections)/[collection]/character/[slug]/page.tsx
//
// Disney Pinnacle's character page (2026-10-31): the SAME page as
// /<collection>/player/<slug> under the vocabulary Pinnacle uses. One shared
// implementation (CLAUDE.md: no per-collection page forks); the layout beside this
// file 308s any non-Pinnacle collection back to /player/.

export { default, generateMetadata } from "../../player/[slug]/page"
// Rendered per request, kept 30 min by Vercel's CDN, not by ISR (2026-12-26, page cost):
// lib/routing/cdn-cached-pages.ts. ⛔ No cookies/headers/searchParams here: one copy serves everyone.
export const dynamic = "force-dynamic"
