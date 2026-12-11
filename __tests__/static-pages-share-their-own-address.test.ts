// 2026-12-10 — a link-preview sweep of 258 pages found the static pages sharing
// badly in two ways:
//   * /about, /help, /help/new-to-collecting, /market, /sniper, /privacy and /terms
//     set their own og:title but no twitter block and no og:url. Next merges
//     metadata at the top-level key, so twitter:title was the ROOT's: pasted on
//     X, /about showed the homepage's title. Their image was also the un-versioned
//     /api/og/default, a different cached card from the one every other page uses.
//   * /blog and /legal/fmv-methodology set no share block at all, so everything
//     was the homepage's.
// Each now spreads pageShareMetadata. This pins the result per page, not the
// helper: the page's own title in og AND twitter, its own og:url, the current card.

import { describe, it, expect } from "vitest"
import type { Metadata } from "next"
import { ROOT_OG_IMAGE, ROOT_OG_CONTENT } from "@/lib/seo"

type Og = { title?: string; description?: string; url?: string; siteName?: string; images?: { url: string }[] }
type Tw = { title?: string; description?: string; card?: string; site?: string; images?: { url: string }[] }

const PAGES: Array<{ mod: string; path: string; ogTitle: RegExp }> = [
  { mod: "@/app/about/page", path: "/about", ogTitle: /^About — Rip Packs City$/ },
  { mod: "@/app/help/page", path: "/help", ogTitle: /^Help & Contact — Rip Packs City$/ },
  { mod: "@/app/help/new-to-collecting/page", path: "/help/new-to-collecting", ogTitle: /^New to Digital Collectibles\? Start Here — Rip Packs City$/ },
  { mod: "@/app/market/page", path: "/market", ogTitle: /^Market — Rip Packs City$/ },
  { mod: "@/app/sniper/page", path: "/sniper", ogTitle: /^Sniper — Rip Packs City$/ },
  { mod: "@/app/privacy/page", path: "/privacy", ogTitle: /^Privacy Policy — Rip Packs City$/ },
  { mod: "@/app/terms/page", path: "/terms", ogTitle: /^Terms of Service — Rip Packs City$/ },
  { mod: "@/app/blog/page", path: "/blog", ogTitle: /^Blog \| Rip Packs City$/ },
  { mod: "@/app/legal/fmv-methodology/page", path: "/legal/fmv-methodology", ogTitle: /^FMV Methodology \| Rip Packs City$/ },
]

async function metaOf(mod: string): Promise<Metadata> {
  const m = (await import(/* @vite-ignore */ mod)) as { metadata?: Metadata; generateMetadata?: () => Metadata | Promise<Metadata> }
  if (m.generateMetadata) return await m.generateMetadata()
  if (m.metadata) return m.metadata
  throw new Error(`${mod} exports neither metadata nor generateMetadata`)
}

describe("static pages share their own address, title and the current card", () => {
  it.each(PAGES)("$path", async ({ mod, path, ogTitle }) => {
    const m = await metaOf(mod)
    const og = m.openGraph as Og
    const tw = m.twitter as Tw
    expect(og, "openGraph").toBeTruthy()
    expect(tw, "twitter").toBeTruthy()
    expect(og.title).toMatch(ogTitle)
    expect(og.url).toBe(`https://www.rippackscity.com${path}`)
    expect(og.siteName).toBe("Rip Packs City")
    expect(og.images?.[0]?.url).toBe(ROOT_OG_IMAGE)
    // The X card says the same thing as the Facebook one, and neither is the homepage's.
    expect(tw.title).toBe(og.title)
    expect(tw.title).not.toBe(ROOT_OG_CONTENT.title)
    expect(tw.description).toBe(og.description)
    expect(tw.card).toBe("summary_large_image")
    expect(tw.site).toBe("@RipPacksCity")
    expect(tw.images?.[0]?.url).toBe(ROOT_OG_IMAGE)
    expect(String(og.description).length).toBeGreaterThan(20)
    // The search canonical is untouched by the share block.
    expect((m.alternates as { canonical?: string } | undefined)?.canonical).toBe(`https://www.rippackscity.com${path}`)
  })

  // The blog's description named five Flow collections; the site prices Solana
  // and Panini collections too. It reads the registry now.
  it("/blog describes the catalogue from the registry, not a hand list that stops at Flow", async () => {
    const m = await metaOf("@/app/blog/page")
    expect(String(m.description)).toMatch(/Candy/)
    expect(String(m.description)).toMatch(/Panini/)
    expect(String(m.description)).not.toMatch(/Flow blockchain collectibles/)
  })

  it("/about no longer describes the site as Flow-only in its search description", async () => {
    const m = await metaOf("@/app/about/page")
    expect(String(m.description)).not.toMatch(/for the Flow blockchain/)
  })
})
