/**
 * app/api/og/share/top9/route.tsx — the "Top 9" card (1200×630) for /share/<wallet>/top9.
 *
 * Added 2026-12-20 (Trevor: "Yes do it all" on the Rare Candy intel — its "My Top 9" posts).
 * Nine tiles, most valuable first, each with its art, name, serial and value today. No total and
 * no address: the collector is named by @handle when one resolves, else the shortened wallet.
 *
 * Honesty: a FAILED read draws "COULDN'T LOAD THIS COLLECTION" and is cached for a minute, never
 * an empty grid; a wallet with nothing we can name says so in words. A tile whose art failed to
 * load shows its name on a plain tile, and the card is then cached briefly (degraded).
 */
import { ImageResponse } from "next/og"
import { NextRequest } from "next/server"
import { brandFonts, brandFamilies, ogCacheHeaders } from "@/lib/og/brand-fonts"
import { ogImageDataUriSlots } from "@/lib/og/img-data"
import { fetchTopNine, serialLabel, topNineMoney } from "@/lib/share/top-nine"
import { nameList } from "@/lib/share/name-list"
import { isSupportedAddress, normalizeAddress, truncateAddressForDisplay } from "@/lib/address"
import { resolveUsernames, nameKey } from "@/lib/flowty-username"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// brand-exception: OG cards are rendered by satori, which cannot read CSS variables.
const RED = "#E03A2F"
const TILE_W = 244
const TILE_H = 176
const GAP = 12

async function ownerLabel(wallet: string): Promise<string> {
  try {
    const names = await resolveUsernames([wallet])
    const h = names.get(nameKey(wallet))
    if (h) return `@${h.replace(/^@/, "")}`
  } catch {
    /* fall through to the address */
  }
  return truncateAddressForDisplay(wallet)
}

export async function GET(req: NextRequest) {
  const fonts = await brandFonts()
  const fam = brandFamilies(fonts)
  const rawWallet = (req.nextUrl.searchParams.get("wallet") || "").trim()
  const wallet = isSupportedAddress(rawWallet) ? normalizeAddress(rawWallet) : ""

  const [res, who] = wallet
    ? await Promise.all([fetchTopNine(wallet), ownerLabel(wallet)])
    : [{ ok: false as const }, ""]
  const items = res.ok ? res.items : []
  const art = items.length ? await ogImageDataUriSlots(items.map((i) => i.image), { timeoutMs: 4_000 }) : []
  const artless = items.filter((it, i) => it.image && !art[i]).length
  const unread = res.ok ? res.unread : []
  const degraded = !res.ok || artless > 0 || unread.length > 0

  const message = !wallet
    ? "NO WALLET GIVEN"
    : !res.ok
      ? "COULDN'T LOAD THIS COLLECTION"
      : items.length === 0
        ? "NOTHING VALUED TO SHOW YET"
        : null

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "linear-gradient(135deg, #0A0A0A 0%, #151515 100%)", padding: "36px 40px", fontFamily: fam.display }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 360, paddingRight: 24 }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", gap: 8, fontSize: 22, fontWeight: 900, letterSpacing: 4 }}>
              <span style={{ color: "#fff" }}>RIP PACKS</span>
              <span style={{ color: RED }}>CITY</span>
            </div>
            <div style={{ display: "flex", marginTop: 40, fontSize: 112, fontWeight: 900, color: "#fff", lineHeight: 0.9 }}>TOP 9</div>
            <div style={{ display: "flex", marginTop: 18, fontSize: 34, fontWeight: 900, color: RED, maxWidth: 330, overflow: "hidden" }}>{who || " "}</div>
            <div style={{ display: "flex", marginTop: 10, fontSize: 16, fontFamily: fam.mono, color: "rgba(255,255,255,0.55)", letterSpacing: 1 }}>
              {unread.length > 0 ? "MOST VALUABLE SO FAR" : "MOST VALUABLE · AT TODAY'S PRICES"}
            </div>
            {unread.length > 0 && (
              <div style={{ display: "flex", marginTop: 10, fontSize: 16, fontFamily: fam.mono, color: "rgba(255,255,255,0.55)", maxWidth: 330 }}>
                {`Not counted yet: ${nameList(unread)}`}
              </div>
            )}
          </div>
          <div style={{ display: "flex", fontSize: 14, fontFamily: fam.mono, color: "rgba(255,255,255,0.4)", letterSpacing: 2 }}>RIPPACKSCITY.COM</div>
        </div>

        {message ? (
          <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center", border: "1px dashed rgba(255,255,255,0.15)", borderRadius: 12, color: "rgba(255,255,255,0.45)", fontSize: 24, fontFamily: fam.mono, letterSpacing: 3 }}>
            {message}
          </div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: GAP, width: TILE_W * 3 + GAP * 2, alignContent: "flex-start" }}>
            {items.map((it, i) => (
              <div key={i} style={{ display: "flex", flexDirection: "column", width: TILE_W, height: TILE_H, borderRadius: 10, overflow: "hidden", background: "#1C1C1C", border: "1px solid rgba(255,255,255,0.08)" }}>
                <div style={{ display: "flex", width: TILE_W, height: 128, alignItems: "center", justifyContent: "center", background: "#111" }}>
                  {art[i] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={art[i] as string} width={128} height={128} style={{ objectFit: "contain" }} alt="" />
                  ) : (
                    <div style={{ display: "flex", color: "rgba(255,255,255,0.25)", fontSize: 40, fontWeight: 900 }}>{i + 1}</div>
                  )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", padding: "6px 8px" }}>
                  <div style={{ display: "flex", color: "#fff", fontSize: 17, fontWeight: 900, overflow: "hidden", whiteSpace: "nowrap" }}>
                    {it.name.length > 24 ? `${it.name.slice(0, 23)}…` : it.name}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontFamily: fam.mono, fontSize: 12, color: "rgba(255,255,255,0.6)" }}>
                    <span>{serialLabel(it) ?? ""}</span>
                    <span style={{ color: "#fff" }}>{topNineMoney(it.fmv_usd) ?? ""}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    ),
    {
      width: 1200,
      height: 630,
      ...(fonts ? { fonts } : {}),
      headers: ogCacheHeaders(degraded),
    },
  )
}
