// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, fireEvent, within } from "@testing-library/react"

// PackTable — the pack boards' sortable table. Pins the Pack-audit B6 contract:
// tier sorts by RARITY RANK (common < fandom < rare < legendary < ultimate,
// with UFC tiers mapped by equivalence), never alphabetically — plus the
// null-always-last sort rule and the header-click direction toggle.

const routerState = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerState.push, prefetch: () => {} }),
}))
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}))

const trackSpy = vi.hoisted(() => vi.fn())
vi.mock("@/lib/telemetry/track", () => ({ track: (...a: unknown[]) => trackSpy(...a) }))

import PackTable, { type PackRow, depletionAgeLabel, PACK_PAGE, MOBILE_PACK_PAGE } from "@/components/packs/PackTable"

afterEach(() => {
  cleanup()
  routerState.push.mockReset()
  trackSpy.mockReset()
})

let nextId = 0
function row(o: Partial<PackRow>): PackRow {
  nextId++
  return {
    id: `pack-${nextId}`,
    title: "Pack",
    thumbnailUrl: null,
    tier: "COMMON",
    slots: 5,
    price: 10,
    grossEV: 12,
    evMarginPct: 0.2,
    fmvCoverage: 0.9,
    depletionPct: 0.5,
    ...o,
  } as PackRow
}

function renderedTitles(container: HTMLElement): string[] {
  // The title cell also carries the PackThumb's fallback INITIAL for null
  // thumbnails, so match the known pack-name word rather than raw text.
  return Array.from(container.querySelectorAll("tbody tr")).map(
    (tr) =>
      (within(tr as HTMLElement).getAllByRole("cell")[0].textContent ?? "").match(
        /(Common|Fandom|Rare|Legendary|Ultimate|Challenger|Contender|No EV|Low EV|High EV)/,
      )?.[0] ?? "",
  )
}

describe("PackTable — tier sort is rarity-ranked (audit B6)", () => {
  const rows = [
    row({ title: "Ultimate Pack", tier: "ULTIMATE" }),
    row({ title: "Fandom Pack", tier: "FANDOM" }),
    row({ title: "Legendary Pack", tier: "LEGENDARY" }),
    row({ title: "Common Pack", tier: "COMMON" }),
    row({ title: "Rare Pack", tier: "RARE" }),
  ]

  it("sorts tier asc by rarity, not alphabetically", () => {
    const { container, getByText } = render(
      <PackTable collection="nba-top-shot" rows={rows} defaultSort="tier" defaultDir="asc" />,
    )
    void getByText
    // Alphabetical would put Common < Fandom < Legendary < Rare < Ultimate —
    // rarity rank instead puts RARE between FANDOM and LEGENDARY.
    expect(renderedTitles(container)).toEqual([
      "Common",
      "Fandom",
      "Rare",
      "Legendary",
      "Ultimate",
    ])
  })

  it("maps UFC tiers by rarity equivalence into the same ordering", () => {
    const ufcRows = [
      row({ title: "Challenger Pack", tier: "CHALLENGER" }),
      row({ title: "Contender Pack", tier: "CONTENDER" }),
      row({ title: "Fandom Pack", tier: "FANDOM" }),
    ]
    const { container } = render(<PackTable collection="ufc" rows={ufcRows} defaultSort="tier" defaultDir="asc" />)
    // FANDOM(2) < CONTENDER(3) < CHALLENGER(5).
    expect(renderedTitles(container)).toEqual(["Fandom", "Contender", "Challenger"])
  })

  it("clicking the active sort header toggles direction", () => {
    const { container, getByText } = render(
      <PackTable collection="nba-top-shot" rows={rows} defaultSort="tier" defaultDir="asc" />,
    )
    // Header cells are clickable <th> elements, not buttons.
    fireEvent.click(getByText("Tier"))
    expect(renderedTitles(container)[0]).toContain("Ultimate")
  })
})

describe("PackTable — null handling + empty state", () => {
  it("null sort values sink to the end regardless of direction", () => {
    const rows = [
      row({ title: "No EV Pack", grossEV: null as never, evMarginPct: null as never }),
      row({ title: "Low EV Pack", evMarginPct: 0.05 }),
      row({ title: "High EV Pack", evMarginPct: 0.4 }),
    ]
    const desc = render(<PackTable collection="nba-top-shot" rows={rows} defaultSort="evMarginPct" defaultDir="desc" />)
    expect(renderedTitles(desc.container).at(-1)).toContain("No EV")
    cleanup()
    const asc = render(<PackTable collection="nba-top-shot" rows={rows} defaultSort="evMarginPct" defaultDir="asc" />)
    // The asc view must NOT crowd null-EV packs to the top (the old bug).
    expect(renderedTitles(asc.container)[0]).toContain("Low EV")
    expect(renderedTitles(asc.container).at(-1)).toContain("No EV")
  })

  it("renders the empty message when there are no rows", () => {
    const { getByText } = render(<PackTable collection="nba-top-shot" rows={[]} emptyMessage="No packs indexed yet." />)
    expect(getByText("No packs indexed yet.")).toBeTruthy()
  })
})

describe("PackTable — follows a changed sort prop (dropdown sync)", () => {
  it("re-sorts when defaultSort/defaultDir change after mount, not just on mount", () => {
    const rows = [
      row({ title: "Ultimate Pack", tier: "ULTIMATE", evMarginPct: 0.9 }),
      row({ title: "Common Pack", tier: "COMMON", evMarginPct: 0.1 }),
    ]
    const { container, rerender } = render(
      <PackTable collection="nba-top-shot" rows={rows} defaultSort="tier" defaultDir="asc" />,
    )
    // tier asc → Common (lowest rarity) first.
    expect(renderedTitles(container)[0]).toContain("Common")
    // Parent's Sort dropdown changes → new defaultSort/defaultDir props. Before
    // the useEffect sync this stayed tier-asc (the dropdown did nothing).
    rerender(<PackTable collection="nba-top-shot" rows={rows} defaultSort="evMarginPct" defaultDir="desc" />)
    expect(renderedTitles(container)[0]).toContain("Ultimate") // 0.9 EV first
  })
})

// ── Availability badge (2026-08-04) ────────────────────────────────────────
// The badge previously rendered "Retired" -- copy that asserts "this pack is not
// on sale and has no live secondary listing" -- for rows where availability was
// never measured. Measured live that day: the pack_ev_latest cross-tab has NO
// (false,false) cell, so 100% of the 3,883 Retired badges were unbacked.
//
// The regression this pins is subtle: AvailabilityBadge used to branch on
// `status === 'retired'`, so introducing the 'unknown' state would silently have
// dropped the marker on exactly those 3,883 rows. It now branches on
// `historical`, and the assertions below are behavioural (rendered text), not
// source greps.
describe("PackTable — availability badge never claims a check it did not run", () => {
  it("renders 'Availability unknown', not 'Retired', when both flags are null", () => {
    const { container } = render(
      <PackTable
        collection="nba-top-shot"
        rows={[row({ title: "Common Pack", primaryAvailable: null, secondaryAvailable: null })]}
        defaultSort="tier"
        defaultDir="asc"
      />,
    )
    const text = container.textContent ?? ""
    expect(text).toContain("Availability unknown")
    expect(text).not.toContain("Retired")
  })

  it("still SHOWS a badge on an unmeasured row — it must not silently vanish", () => {
    const { container } = render(
      <PackTable
        collection="nba-top-shot"
        rows={[row({ title: "Common Pack", primaryAvailable: null, secondaryAvailable: null })]}
        defaultSort="tier"
        defaultDir="asc"
      />,
    )
    // the tooltip carries the honest long form
    const badge = container.querySelector('[title*="no record"]')
    expect(badge).not.toBeNull()
  })

  it("keeps 'Retired' for a row actually measured as not buyable", () => {
    const { container } = render(
      <PackTable
        collection="nba-top-shot"
        rows={[row({ title: "Common Pack", primaryAvailable: false, secondaryAvailable: false })]}
        defaultSort="tier"
        defaultDir="asc"
      />,
    )
    expect(container.textContent ?? "").toContain("Retired")
  })

  it("renders no badge for a live primary pack, and 'Secondary only' for a secondary one", () => {
    const { container: primary } = render(
      <PackTable
        collection="nba-top-shot"
        rows={[row({ title: "Common Pack", primaryAvailable: true, secondaryAvailable: true })]}
        defaultSort="tier"
        defaultDir="asc"
      />,
    )
    const pText = primary.textContent ?? ""
    expect(pText).not.toContain("Availability unknown")
    expect(pText).not.toContain("Retired")

    cleanup()
    const { container: secondary } = render(
      <PackTable
        collection="nba-top-shot"
        rows={[row({ title: "Common Pack", primaryAvailable: false, secondaryAvailable: true })]}
        defaultSort="tier"
        defaultDir="asc"
      />,
    )
    expect(secondary.textContent ?? "").toContain("Secondary only")
  })
})

// ── Row badges + EV cells (the dark interior columns) ───────────────────────
// The sort/null/availability suites above never populate the EV-cell chips, the
// Typical-Pull column, the coverage/depletion states, or the Action column, so
// those branches were entirely dark. Both the desktop table and the mobile card
// render in jsdom, so assertions read the whole container text (badges appear in
// both layouts) unless a layout-specific query is needed.
describe("PackTable — EV-cell badges", () => {
  it("renders the reality-adjusted badge when calibrationApplied is set", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Cal Pack", calibrationApplied: true })]} />,
    )
    expect(container.textContent).toContain("reality-adjusted")
  })

  // 2026-10-18 (Trevor): confidence is internal only — a thin-data EV is
  // shown PLAIN, with no "⚠ thin FMV" caveat and no rough-estimate tooltip.
  it("renders NO thin-FMV caveat when lowConfidenceEv is set", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Thin Pack", lowConfidenceEv: true })]} />,
    )
    expect(container.textContent).not.toContain("thin FMV")
    expect(container.textContent).not.toContain("from asks")
    const titles = Array.from(container.querySelectorAll("[title]")).map((el) => el.getAttribute("title") ?? "")
    expect(titles.some((t) => /rough estimate|stale or no-data FMV/i.test(t))).toBe(false)
  })

  // 2026-09-28 (#157): a Pinnacle sub-pool row names its pool and share.
  it("renders the drop-pool chip with the pool's own EV only in its title", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Summer Splash - Standard - Quinova", dropPool: { dropTitle: "Summer Splash - Standard", pools: 6, poolName: "Quinova", sharePct: 0.2, poolEv: 4050 } })]} />,
    )
    expect(container.textContent).toContain("Quinova · 0.2% of packs")
    const chip = Array.from(container.querySelectorAll("[title]")).find((el) => el.textContent === "Quinova · 0.2% of packs")
    expect(chip?.getAttribute("title")).toContain("One of 6 pools that make up Summer Splash - Standard")
    expect(chip?.getAttribute("title")).toContain("$4,050")
    // The pool's value never appears as a visible figure.
    expect(container.textContent).not.toContain("4,050")
  })

  it("drop-pool chip: whole-number share, and '1 of N pools' when the share is unknown", async () => {
    const { dropPoolChip } = await import("@/components/packs/PackTable")
    expect(dropPoolChip({ dropTitle: "D", pools: 2, poolName: "LE Standard", sharePct: 85.4, poolEv: null }).label).toBe("LE Standard · 85% of packs")
    const unknown = dropPoolChip({ dropTitle: "D", pools: 3, poolName: null, sharePct: null, poolEv: null })
    expect(unknown.label).toBe("Pool · 1 of 3 pools")
    expect(unknown.title).not.toContain("alone would be worth")
  })

  // The ask-basis FACT (Pinnacle) survives as a plain "from asks" marker —
  // a basis disclosure, not a confidence label.
  it("shows the row's ask-basis fact as a plain 'from asks' marker, never 'thin FMV'", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Ask Pack", lowConfidenceEv: true, lowConfidenceTitle: "83% of this pack's EV rests on asking prices" })]} />,
    )
    expect(container.textContent).not.toContain("thin FMV")
    const chip = Array.from(container.querySelectorAll("[title]")).find((el) => el.textContent?.includes("from asks"))
    expect(chip?.getAttribute("title")).toBe("83% of this pack's EV rests on asking prices")
  })

  it("renders the single-rare-edition badge when isRareSinglePack is set", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Grail Pack", isRareSinglePack: true })]} />,
    )
    expect(container.textContent).toContain("Single rare edition")
  })

  it("renders the pool-depletion chip and mutes the margin when the pool is ≥70% drained", () => {
    const { container } = render(
      <PackTable
        collection="nba-top-shot"
        rows={[row({ title: "Drained Pack", evMarginPct: 12, poolDepletionPct: 0.95, editionCount: 100 })]}
      />,
    )
    // depletionChip states the share of supply opened (2026-11-27 — it used to invent "5/100 remain").
    expect(container.textContent).toContain("95% opened")
    expect(container.textContent).not.toContain("remain")
    // marginClass mutes a positive margin under heavy depletion -> not emerald.
    const marginCell = container.querySelector("tbody td.font-semibold")
    expect(marginCell?.className).not.toContain("emerald")
  })

  it("drops the depletion chip and keeps the margin colour when the pool mix is measured flat", () => {
    const { container } = render(
      <PackTable
        collection="nba-top-shot"
        rows={[row({ title: "Flat Pool", evMarginPct: 12, poolDepletionPct: 0.98, editionCount: 232, poolMixFlat: true })]}
      />,
    )
    expect(container.textContent).not.toContain("% opened")
    const marginCell = container.querySelector("tbody td.font-semibold")
    expect(marginCell?.className).toContain("emerald")
  })

  it("shows the Typical Pull value and the lottery grail-premium chip when the gap is large", () => {
    const { container } = render(
      <PackTable
        collection="nba-top-shot"
        rows={[row({ title: "Lottery Pack", grossEV: 100, typicalEv: 20, grailPremium: 80 })]}
      />,
    )
    // grailPremium 80 >= 0.5 AND >= 0.15*100 -> lottery chip renders with the value.
    expect(container.textContent).toContain("🎰 +$80.00")
    expect(container.textContent).toContain("$20.00") // typical pull
  })

  it("renders an em-dash in the Typical Pull column when typicalEv is null", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "No Typical Pack", typicalEv: null })]} />,
    )
    // The Typical Pull column is the 6th cell in the desktop row.
    const cells = container.querySelectorAll("tbody tr td")
    expect((cells[5].textContent ?? "").trim()).toContain("—")
  })

  it("renders an em-dash coverage chip when fmvCoverage is null", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "No Cov Pack", fmvCoverage: null as never })]} />,
    )
    // FMV Coverage is the 8th desktop cell — the chip shows an em-dash, not 0%.
    const cells = container.querySelectorAll("tbody tr td")
    expect((cells[7].textContent ?? "")).toContain("—")
  })

  it("uses the pack-type label for the Slots cell when slots is null/0", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Bundle Pack", slots: null as never, packType: "bundle" })]} />,
    )
    expect(container.textContent).toContain("Bundle")
  })
})

describe("PackTable — Action column", () => {
  it("renders an Analyze button and fires onAction when clicked", () => {
    const onAction = vi.fn()
    const { getAllByText } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Act Pack", onAction, actionLabel: "Inspect" })]} />,
    )
    const btns = getAllByText("Inspect")
    fireEvent.click(btns[0])
    expect(onAction).toHaveBeenCalled()
  })

  it("renders a Buy link when a buyUrl is present (and no onAction)", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Buy Pack", buyUrl: "https://market/buy" })]} />,
    )
    const buy = Array.from(container.querySelectorAll("a")).find(
      (a) => a.getAttribute("href") === "https://market/buy",
    )
    expect(buy).toBeTruthy()
    expect(buy?.textContent).toContain("Buy")
  })

  // Inverted 2026-11-12 (Trevor): a pack click opens the DETAIL page; the rip simulator is
  // linked only from that page, never from the table.
  it("the Action cell links the pack DETAIL page, never the simulator, when there is no Buy link", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Sim Pack", detailHref: "/nba-top-shot/pack/dist/1" })]} />,
    )
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "")
    expect(hrefs.some((h) => h.includes("/packs/simulator/"))).toBe(false)
    const details = Array.from(container.querySelectorAll("a")).filter((a) => a.textContent?.trim() === "Details")
    expect(details.length).toBeGreaterThan(0)
    for (const d of details) expect(d.getAttribute("href")).toBe("/nba-top-shot/pack/dist/1")
  })

  it("renders an em-dash Action cell when there is no action, buy, or detail target", () => {
    const { container } = render(<PackTable collection="nba-top-shot" rows={[row({ title: "Inert Pack" })]} />)
    const cells = container.querySelectorAll("tbody tr td")
    // Action is the last (10th) desktop cell.
    expect((cells[9].textContent ?? "").trim()).toBe("—")
  })
})

describe("PackTable — row navigation + header sort", () => {
  it("navigates to detailHref on a row click away from a link/button", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Nav Pack", detailHref: "/nba-top-shot/pack/dist/1" })]} />,
    )
    // Click the Slots cell (3rd cell) — not inside an <a> or <button>.
    const cells = container.querySelectorAll("tbody tr td")
    fireEvent.click(cells[2])
    expect(routerState.push).toHaveBeenCalledWith("/nba-top-shot/pack/dist/1")
  })

  it("does NOT navigate when the click lands on a link inside the row", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ title: "Guard Pack", detailHref: "/nba-top-shot/pack/dist/2" })]} />,
    )
    const titleLink = container.querySelector("tbody a") as HTMLElement
    fireEvent.click(titleLink)
    expect(routerState.push).not.toHaveBeenCalled()
  })

  // 2026-11-30 (activity review): the packs board is a member's start page and logged only the
  // page-view. A pack opened — by row or by link, counted ONCE — and a sort pick are now events.
  it("logs one pack-detail-open per open, by row or by link, never twice", () => {
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={[row({ id: "dist-9", title: "Ev Pack", detailHref: "/nba-top-shot/pack/dist/9" })]} />,
    )
    fireEvent.click(container.querySelectorAll("tbody tr td")[2])
    fireEvent.click(container.querySelector("tbody a") as HTMLElement)
    const opens = trackSpy.mock.calls.filter((c) => c[0] === "pack-detail-open")
    expect(opens).toHaveLength(2)
    expect(opens[0][1]).toMatchObject({ collection: "nba-top-shot", pack: "dist-9" })
  })

  it("switching to a NEW sort column sets that column's default direction", () => {
    const rows = [
      row({ title: "Low", tier: "COMMON", grossEV: 5 }),
      row({ title: "High", tier: "ULTIMATE", grossEV: 500 }),
    ]
    const { container } = render(
      <PackTable collection="nba-top-shot" rows={rows} defaultSort="tier" defaultDir="asc" />,
    )
    // Click the (inactive) "Actual EV" table header -> sorts grossEV desc.
    // Scope to <th> — the mobile card also renders an "Actual EV" label.
    const evHeader = Array.from(container.querySelectorAll("th")).find((th) =>
      (th.textContent ?? "").includes("Actual EV"),
    ) as HTMLElement
    fireEvent.click(evHeader)
    const firstTitleCell = container.querySelector("tbody tr td")?.textContent ?? ""
    expect(firstTitleCell).toContain("High") // 500 EV first
  })

  // pack-ev.md Next 4 (2026-10-18): a depletion figure carries the age of its read.
  // All Day's supply stamps had a median of 06-29 on 10-18, so an undated
  // percentage read as current when it was months old.
  it("every rendered depletion figure states its age, and a missing stamp says 'age unknown', never 'just now'", () => {
    const now = Date.now()
    const old = new Date(now - 111 * 86_400_000).toISOString()
    const { container } = render(
      <PackTable collection="nfl-all-day" rows={[
        row({ title: "Old Pack", depletionPct: 0.4, depletionAsOf: old }),
        row({ title: "Unstamped Pack", depletionPct: 0.3, depletionAsOf: null }),
        row({ title: "Empty Pack", depletionPct: null, depletionAsOf: old }),
      ]} />,
    )
    const ages = Array.from(container.querySelectorAll('[data-testid="depletion-as-of"]')).map((e) => e.textContent)
    expect(ages).toHaveLength(2)
    expect(ages).toContain("age unknown")
    expect(ages.some((a) => /^as of 11[01]d ago$/.test(a ?? ""))).toBe(true)
    expect(depletionAgeLabel(null)).toBe("age unknown")
    expect(depletionAgeLabel(undefined)).toBe("age unknown")
  })
})

// 2026-10-20: the board loads up to 500 packs and rendered every one twice (the
// desktop table AND the hidden mobile cards) — ~30,600 elements on Top Shot. Both
// layouts now page by PACK_PAGE, like the Sniper.
describe("PackTable — rows render a page at a time", () => {
  const many = () => Array.from({ length: 250 }, (_, i) => row({ title: `Pack ${i}`, evMarginPct: (250 - i) / 1000 }))

  it("renders the first page in each layout, not all of them (desktop PACK_PAGE, phone MOBILE_PACK_PAGE)", () => {
    const { container } = render(<PackTable rows={many()} collection="nba-top-shot" />)
    expect(container.querySelectorAll("tbody tr")).toHaveLength(PACK_PAGE)
    expect(container.querySelectorAll("[data-testid='pack-cards-mobile'] > div")).toHaveLength(MOBILE_PACK_PAGE)
    expect(container.textContent).toContain(`SHOWING ${PACK_PAGE} OF 250`)
    expect(container.textContent).toContain(`${MOBILE_PACK_PAGE} OF 250 PACKS`)
  })

  // 2026-11-28 (Trevor, on a phone): 100 cards ran ~17,500px; a phone pages by 20.
  it("the phone list grows by MOBILE_PACK_PAGE and resets with the rows", () => {
    const { container, getByRole, rerender } = render(<PackTable rows={many()} collection="nba-top-shot" />)
    fireEvent.click(getByRole("button", { name: `SHOW ${MOBILE_PACK_PAGE} MORE PACKS` }))
    expect(container.querySelectorAll("[data-testid='pack-cards-mobile'] > div")).toHaveLength(2 * MOBILE_PACK_PAGE)
    expect(container.querySelectorAll("tbody tr")).toHaveLength(PACK_PAGE) // desktop untouched
    rerender(<PackTable rows={many()} collection="nba-top-shot" />)
    expect(container.querySelectorAll("[data-testid='pack-cards-mobile'] > div")).toHaveLength(MOBILE_PACK_PAGE)
  })

  it("SHOW MORE adds the next page, and the last page names only what is left", () => {
    const { container, getByRole } = render(<PackTable rows={many()} collection="nba-top-shot" />)
    fireEvent.click(getByRole("button", { name: `SHOW ${PACK_PAGE} MORE` }))
    expect(container.querySelectorAll("tbody tr")).toHaveLength(2 * PACK_PAGE)
    fireEvent.click(getByRole("button", { name: "SHOW 50 MORE" }))
    expect(container.querySelectorAll("tbody tr")).toHaveLength(250)
    expect(container.querySelector("[data-testid='pack-table-pager']")).toBeNull()
  })

  it("a new row set starts again at the first page", () => {
    const { container, getByRole, rerender } = render(<PackTable rows={many()} collection="nba-top-shot" />)
    fireEvent.click(getByRole("button", { name: `SHOW ${PACK_PAGE} MORE` }))
    rerender(<PackTable rows={many()} collection="nba-top-shot" />)
    expect(container.querySelectorAll("tbody tr")).toHaveLength(PACK_PAGE)
  })

  it("a board of MOBILE_PACK_PAGE or fewer shows no pager in either layout", () => {
    const { container } = render(<PackTable rows={many().slice(0, MOBILE_PACK_PAGE)} collection="nba-top-shot" />)
    expect(container.textContent).not.toContain("SHOW")
  })

  it("a board of PACK_PAGE or fewer shows no desktop pager", () => {
    const { container } = render(<PackTable rows={many().slice(0, 40)} collection="nba-top-shot" />)
    expect(container.querySelectorAll("tbody tr")).toHaveLength(40)
    expect(container.querySelector("[data-testid='pack-table-pager']")).toBeNull()
  })
})

describe("PackTable — an EV above the ask that rests on old sales (2026-12-30)", () => {
  it("is marked, says why, and loses the green margin; a normal one keeps it", () => {
    const { container, rerender } = render(<PackTable collection="nba-top-shot" rows={[row({ title: "High EV", evMarginPct: 40, oldSalePct: 98 })]} />)
    const chip = Array.from(container.querySelectorAll("[title]")).find((el) => el.textContent?.trim() === "old sales")
    expect(chip?.getAttribute("title")).toBe("98% of this EV rests on Moments that haven't sold in over 60 days.")
    expect(container.innerHTML).not.toContain("text-emerald-400")
    rerender(<PackTable collection="nba-top-shot" rows={[row({ title: "High EV", evMarginPct: 40 })]} />)
    expect(container.textContent).not.toContain("old sales")
    expect(container.innerHTML).toContain("text-emerald-400")
  })
})
