// __tests__/panini-collector-walk.test.ts
//
// The pure parts of scripts/panini-collector-walk.mjs (2026-09-27). The walk itself needs
// a browser and Panini; what CAN be pinned here is what decides correctness:
//   - which network response is the profile's collected-cards answer,
//   - completeness (only a known total, fully collected, with no error),
//   - the holding mapper (serial/cap from url_key's own suffix; no key → dropped),
//   - the profile state (a private or missing profile is never "public with 0 cards"),
//   - targets (a typo fails loudly; the receiver's plan merges without duplicates).

import { describe, expect, it } from "vitest"
import {
  PAGE_SIZE,
  UNOPENED_PACKS_URL,
  answerIsFor,
  namesNoUser,
  collectionDetailsUrl,
  profileUrlCandidates,
  readClubPacks,
  readCollectionList,
  reportedCardTotal,
  signedInNickname,
  findKey,
  isComplete,
  INGEST_MAX_HOLDINGS,
  ingestPayloads,
  mayStartWalk,
  pastWalkCap,
  walkDeadlineMs,
  hungWalkResult,
  thrownWalkResult,
  isDeadBrowserError,
  abortedWalkBody,
  walkOrder,
  orderSlot,
  fitCapMin,
  maxPossibleCapMin,
  mergeTargets,
  operationOf,
  parseTargets,
  profileStateOf,
  profileStateUrl,
  profileUrl,
  readCollected,
  toHolding,
} from "../scripts/panini-collector-walk.mjs"
import { MAX_HOLDINGS } from "@/lib/chains/panini/collector-walk"

describe("profileUrl", () => {
  it("opens the collected tab of the public profile (the tab the page pages on scroll)", () => {
    expect(profileUrl("Jamesdillonbond")).toBe("https://nft.paniniamerica.net/public-profile/collections.html?nickname=Jamesdillonbond&tab=collected")
    expect(PAGE_SIZE).toBe(30)
  })
})

describe("operationOf", () => {
  it("names the op from operationName or the query text, on /onepanini only", () => {
    expect(operationOf("https://nft.paniniamerica.net/onepanini", JSON.stringify({ operationName: "userCollectedNftsV2" }))).toBe("userCollectedNftsV2")
    expect(operationOf("https://nft.paniniamerica.net/onepanini", JSON.stringify({ query: "query userCollectedNftsV2 {\n userCollectedNftsV2(p:2,l:30" }))).toBe("userCollectedNftsV2")
    expect(operationOf("https://example.com/graphql", JSON.stringify({ operationName: "userCollectedNftsV2" }))).toBeNull()
    expect(operationOf("https://nft.paniniamerica.net/onepanini", "not json")).toBeNull()
  })
})

describe("readCollected", () => {
  it("reads products + total_size; a missing products list is null, not []", () => {
    const ok = readCollected({ data: { userCollectedNftsV2: { status: 200, data: { products: [{ url_key: "a" }], total_size: "146" } } } })
    expect(ok).toMatchObject({ products: [{ url_key: "a" }], total: 146 })
    const bad = readCollected({ data: { userCollectedNftsV2: { status: 400, message: "No data found" } } })
    expect(bad).toMatchObject({ products: null, total: null, message: "No data found" })
  })
})

describe("toHolding", () => {
  it("takes serial and cap from url_key's own <psku>__<serial>_<cap> suffix", () => {
    expect(
      toHolding({ url_key: "packcard-2332_486902_12491256_18__22_25", start_seq: 1, end_seq: 99, athlete: "Lionel Messi", cardset: "Base", sport_name: "Soccer", image_url: "pack/1/x.png" }),
    ).toEqual({
      url_key: "packcard-2332_486902_12491256_18__22_25",
      psku: "packcard-2332_486902_12491256_18",
      serial_number: 22,
      mint_cap: 25,
      athlete: "Lionel Messi",
      cardset: "Base",
      sport: "Soccer",
      image_url: "pack/1/x.png",
    })
  })
  it("falls back to start_seq/end_seq and the given psku", () => {
    expect(toHolding({ url_key: "odd-key", psku: "packcard-9", start_seq: "4", end_seq: "99" })).toMatchObject({ psku: "packcard-9", serial_number: 4, mint_cap: 99 })
  })
  it("a product without a key is dropped — never written under a made-up key", () => {
    expect(toHolding({ athlete: "x" })).toBeNull()
    expect(toHolding(null)).toBeNull()
  })
})

describe("isComplete", () => {
  it("needs a known total, every card of it, and no error", () => {
    expect(isComplete(146, 146, null)).toBe(true)
    expect(isComplete(120, 146, null)).toBe(false)
    expect(isComplete(146, null, null)).toBe(false)
    expect(isComplete(146, 146, "stopped")).toBe(false)
    expect(isComplete(0, 0, null)).toBe(true)
  })
})

describe("profileStateOf", () => {
  it("a redirect to /usernotfound, or userExists:false, is not_found", () => {
    expect(profileStateOf({ url: "https://nft.paniniamerica.net/usernotfound?nickname=x", profileInfo: null, collectedSeen: false })).toBe("not_found")
    expect(profileStateOf({ url: "", profileInfo: { data: { bcProfileInfo: { data: { userExists: false } } } }, collectedSeen: true })).toBe("not_found")
  })
  it("a private visibility is private, even with an (empty) collected answer", () => {
    expect(profileStateOf({ url: "", profileInfo: { data: { x: { profile_visibility: "Private" } } }, collectedSeen: true })).toBe("private")
  })
  it("public only when the collected answer arrived; otherwise unknown", () => {
    expect(profileStateOf({ url: "", profileInfo: null, collectedSeen: true })).toBe("public")
    expect(profileStateOf({ url: "", profileInfo: null, collectedSeen: false })).toBe("unknown")
  })
})

describe("profileStateUrl", () => {
  const LIST = "https://nft.paniniamerica.net/@sdb/profile/collections.html?tab=collected"
  const BOUNCED = "https://nft.paniniamerica.net/usernotfound"
  it("a later tab bouncing to /usernotfound does not make a profile whose list answered not_found (11-16: sdb 63/63)", () => {
    const url = profileStateUrl({ listUrl: LIST, finalUrl: BOUNCED })
    expect(url).toBe(LIST)
    expect(profileStateOf({ url, profileInfo: null, collectedSeen: true })).toBe("public")
  })
  it("with no list answer the final URL still decides, so a real missing user stays not_found", () => {
    const url = profileStateUrl({ listUrl: "", finalUrl: BOUNCED })
    expect(profileStateOf({ url, profileInfo: null, collectedSeen: false })).toBe("not_found")
  })
})

describe("findKey", () => {
  it("finds a key at any depth", () => {
    expect(findKey({ data: { UnopenedPacksStats: { data: { unopenedpacks_total_count: 12 } } } }, "unopenedpacks_total_count")).toBe(12)
    expect(findKey({ a: [1, { b: 2 }] }, "b")).toBe(2)
    expect(findKey({ a: 1 }, "zzz")).toBeUndefined()
  })
})

describe("targets", () => {
  it("parses a comma/semicolon list and fails loudly on a bad name", () => {
    expect(parseTargets("Jamesdillonbond, adlcards;@x_y")).toEqual(["Jamesdillonbond", "adlcards", "x_y"])
    expect(parseTargets("")).toEqual([])
    expect(() => parseTargets("0x1234567890abcdef1234")).toThrow(/bad PANINI_COLLECTOR_TARGETS/)
  })
  it("merges the receiver's plan without walking a folded name twice", () => {
    expect(mergeTargets(["Jamesdillonbond"], [{ nickname: "jamesdillonbond" }, { nickname: "AdlCards" }, { nickname: "bad name!" }, null])).toEqual(["Jamesdillonbond", "AdlCards"])
  })
  it("puts the rotation AFTER the explicit and linked names, so the budget cuts the rotation first", () => {
    const withPlan = mergeTargets(["Jamesdillonbond"], [{ nickname: "AdlCards" }])
    expect(mergeTargets(withPlan, [{ nickname: "CBark" }, { nickname: "adlcards" }])).toEqual(["Jamesdillonbond", "AdlCards", "CBark"])
  })
})

describe("pastWalkCap", () => {
  const t0 = 5_000_000
  it("is past the cap once the walk has run that many minutes", () => {
    expect(pastWalkCap(t0, t0 + 11 * 60_000, "12")).toBe(false)
    expect(pastWalkCap(t0, t0 + 12 * 60_000, "12")).toBe(true)
  })
  it("no cap set is never past, however long the walk", () => {
    for (const c of [undefined, null, "", "0", "-1", "abc"]) expect(pastWalkCap(t0, t0 + 999 * 60_000, c)).toBe(false)
  })
})

describe("walkOrder", () => {
  const list = Array.from({ length: 128 }, (_, i) => i)
  it("keeps every collection exactly once, whatever the day", () => {
    for (const d of [0, 1, 20_364, -3, Number.NaN]) expect([...walkOrder(list, d)].sort((a, b) => a - b)).toEqual(list)
  })
  it("a capped walk reaching only its first 30 does not re-read the same 30 every day", () => {
    const seen = new Set<number>()
    for (let d = 20_364; d < 20_364 + 10; d++) for (const c of walkOrder(list, d).slice(0, 30)) seen.add(c)
    expect(seen.size).toBe(128)
  })
  it("an empty list stays empty", () => {
    expect(walkOrder([], 5)).toEqual([])
  })
})

// 2026-12-06 (inbox 2026-12-06T2019Z): 32 of 331 linked walks completed in 72 h. A 4-min cap
// reads ~4-8 collections at 36-46 s each, and twelve batches a day all started at the same one.
describe("linked batch: rotate by slot, and let a profile that fits finish", () => {
  const HOUR = 3_600_000
  it("the linked batch (cap <= 5) rotates every 2 h by 3; the daily walk keeps day / 7919", () => {
    expect(orderSlot(0, "4", {})).toEqual({ index: 0, stride: 3 })
    expect(orderSlot(2 * HOUR, "4", {})).toEqual({ index: 1, stride: 3 })
    expect(orderSlot(2 * HOUR, "10", {})).toEqual({ index: 0, stride: 7919 })
    expect(orderSlot(24 * HOUR, "10", {})).toEqual({ index: 1, stride: 7919 })
    expect(orderSlot(HOUR, "4", { PANINI_COLLECTOR_ORDER_SLOT_MIN: "60", PANINI_COLLECTOR_ORDER_STRIDE: "2" })).toEqual({ index: 1, stride: 2 })
  })
  it("one day of linked batches, each reading only its first 4, covers a 25-collection profile", () => {
    const list = Array.from({ length: 25 }, (_, i) => i)
    const seen = new Set<number>()
    for (let b = 0; b < 12; b++) {
      const { index, stride } = orderSlot(b * 2 * HOUR, "4", {})
      for (const c of walkOrder(list, index, stride).slice(0, 4)) seen.add(c)
    }
    expect(seen.size).toBe(25)
    // …and the old day key re-read the same 4 all day.
    const old = new Set<number>()
    for (let b = 0; b < 12; b++) for (const c of walkOrder(list, Math.floor((b * 2 * HOUR) / 86_400_000)).slice(0, 4)) old.add(c)
    expect(old.size).toBe(4)
  })
  it("walkOrder keeps every collection once at any stride", () => {
    const list = Array.from({ length: 22 }, (_, i) => i)
    for (const k of [1, 3, 7919, 0, Number.NaN]) expect([...walkOrder(list, 5, k)].sort((a, b) => a - b)).toEqual(list)
  })
  it("a profile that fits the batch's remaining budget gets the time to finish", () => {
    // 15 collections x 45 s = 11.25 min + 0.5 -> 12
    expect(fitCapMin({ capMin: "4", fitMaxMin: "20", budgetMin: "36", elapsedMin: 0, collections: 15 })).toBe(12)
  })
  it("never past the budget: the same profile late in the batch keeps the short cap", () => {
    expect(fitCapMin({ capMin: "4", fitMaxMin: "20", budgetMin: "36", elapsedMin: 30, collections: 15 })).toBe(4)
  })
  it("a profile too big for fitMax keeps the short cap (59, 69, 130 collections)", () => {
    for (const n of [59, 69, 130]) expect(fitCapMin({ capMin: "4", fitMaxMin: "20", budgetMin: "36", elapsedMin: 0, collections: n })).toBe(4)
  })
  it("a profile the short cap already covers is not extended", () => {
    expect(fitCapMin({ capMin: "4", fitMaxMin: "20", budgetMin: "36", elapsedMin: 0, collections: 3 })).toBe(4)
  })
  it("off unless configured: no fitMax, no budget, or the daily walk's 0", () => {
    expect(fitCapMin({ capMin: "10", fitMaxMin: "0", budgetMin: "40", elapsedMin: 0, collections: 15 })).toBe(10)
    expect(fitCapMin({ capMin: "4", fitMaxMin: "20", budgetMin: undefined, elapsedMin: 0, collections: 15 })).toBe(4)
    expect(fitCapMin({ capMin: undefined, fitMaxMin: "20", budgetMin: "36", elapsedMin: 0, collections: 15 })).toBeNull()
  })
  it("the hang deadline allows for the longest cap the walk could get, and start + cap stays inside the budget", () => {
    expect(maxPossibleCapMin({ capMin: "4", fitMaxMin: "20", budgetMin: "36", elapsedMin: 0 })).toBe(20)
    expect(maxPossibleCapMin({ capMin: "4", fitMaxMin: "20", budgetMin: "36", elapsedMin: 30 })).toBe(6)
    expect(maxPossibleCapMin({ capMin: "4", fitMaxMin: "20", budgetMin: "36", elapsedMin: 35 })).toBe(4)
    for (let e = 0; e <= 36; e += 0.5) {
      const c = maxPossibleCapMin({ capMin: "4", fitMaxMin: "20", budgetMin: "36", elapsedMin: e }) as number
      // the linked .bat's HARD watchdog is 42: deadline = cap + 2.5, from a start at e
      if (e + 4 <= 36) expect(e + c).toBeLessThanOrEqual(36)
      expect(e + c + 2.5).toBeLessThanOrEqual(42.5)
    }
  })
})

describe("mayStartWalk", () => {
  const t0 = 1_000_000
  it("stops STARTING walks once the budget has elapsed", () => {
    expect(mayStartWalk(t0, t0 + 39 * 60_000, "40")).toBe(true)
    expect(mayStartWalk(t0, t0 + 40 * 60_000, "40")).toBe(false)
  })
  it("no budget set means no budget, never 'budget of 0 minutes'", () => {
    for (const b of [undefined, null, "", "0", "-5", "abc"]) expect(mayStartWalk(t0, t0 + 999 * 60_000, b)).toBe(true)
  })
})

describe("profileUrlCandidates", () => {
  it("tries Panini's own /@<u>/profile/collections.html first, then the public-profile form", () => {
    expect(profileUrlCandidates("jamesdillonbond")).toEqual([
      "https://nft.paniniamerica.net/@jamesdillonbond/profile/collections.html?tab=collected",
      "https://nft.paniniamerica.net/public-profile/collections.html?nickname=jamesdillonbond&tab=collected",
      "https://nft.paniniamerica.net/@jamesdillonbond/profile/collections.html",
    ])
    expect(UNOPENED_PACKS_URL("jamesdillonbond")).toBe("https://nft.paniniamerica.net/@jamesdillonbond/profile/unopened-packs.html")
  })
})

describe("per-collection walk (the profile page stopped paging cards, 2026-09-27)", () => {
  const list = (collections: unknown[], total_size: unknown) => ({ data: { collectionList: { status: 200, data: { collections, total_size } } } })
  const row = (cname: string, year: number, sport_name: string, collected_count: string) => ({ cname, year, sport_name, collected_count, c_image: "x" })

  it("builds the collection-details URL Panini's own Collection View links to", () => {
    expect(collectionDetailsUrl("jamesdillonbond", { sport: "BASKETBALL", year: 2022, cname: "2022 Panini NFT Hoops Basketball", count: 42 })).toBe(
      "https://nft.paniniamerica.net/collection-details?sport=BASKETBALL&year=2022&cname=2022%20Panini%20NFT%20Hoops%20Basketball&tab=collected&nickname=jamesdillonbond&show_collected=true&sortBy=new",
    )
  })

  it("reads collectionList rows; total is the number of COLLECTIONS, not cards", () => {
    expect(readCollectionList(list([row("A", 2024, "BASKETBALL", "5"), row("B", 2025, "FOOTBALL", "141")], 2))).toEqual({
      collections: [
        { cname: "A", year: 2024, sport: "BASKETBALL", count: 5 },
        { cname: "B", year: 2025, sport: "FOOTBALL", count: 141 },
      ],
      total: 2,
    })
  })

  it("one unreadable row makes the whole list unreadable — never a total summed around a gap", () => {
    expect(readCollectionList(list([row("A", 2024, "BASKETBALL", "5"), row("B", 2025, "FOOTBALL", "")], 2))).toEqual({ collections: null, total: null })
    expect(readCollectionList({ data: { collectionList: { status: 400 } } })).toEqual({ collections: null, total: null })
  })

  it("the card total is known only once every collection row was read", () => {
    const cols = [
      { cname: "A", year: 2024, sport: "BASKETBALL", count: 5 },
      { cname: "B", year: 2025, sport: "FOOTBALL", count: 141 },
    ]
    expect(reportedCardTotal(cols, 2)).toBe(146)
    expect(reportedCardTotal(cols, 3)).toBeNull()
    expect(reportedCardTotal(cols, null)).toBeNull()
    expect(reportedCardTotal(null, 2)).toBeNull()
    expect(reportedCardTotal([], 0)).toBe(0)
  })
})

describe("unopened packs — answered for the SIGNED-IN viewer, so attributed only to that account", () => {
  it("reads the signed-in nickname from profileInfo's blockchain_name attribute", () => {
    const pi = (attrs: unknown) => ({ data: { profileInfo: { email: "x", custom_attributes: attrs } } })
    expect(signedInNickname(pi([{ attribute_code: "kyc_status", value: "DONE" }, { attribute_code: "blockchain_name", value: "jamesdillonbond" }]))).toBe("jamesdillonbond")
    expect(signedInNickname(pi([{ attribute_code: "kyc_status", value: "DONE" }]))).toBeNull()
    expect(signedInNickname({ data: {} })).toBeNull()
  })

  it("sums pack_count only when every row arrived", () => {
    const club = (data: unknown, total_count: unknown) => ({ data: { clubSimilarPacks: { data, total_count } } })
    const rows = [1, 2, 1, 1, 7].map((pack_count, i) => ({ pack_count, pack_id: i }))
    expect(readClubPacks(club(rows, 5))).toBe(12)
    expect(readClubPacks(club(rows.slice(0, 3), 5))).toBeNull()
    expect(readClubPacks(club(rows, null))).toBeNull()
    expect(readClubPacks(club([{ pack_count: null }], 1))).toBeNull()
    expect(readClubPacks(club([], 0))).toBe(0)
  })
})

describe("answerIsFor — never file one account's cards under another username", () => {
  const body = (query: string) => JSON.stringify({ query })
  it("accepts a request naming the username (argument or forwarded filters), any case", () => {
    expect(answerIsFor(body('query userCollectedNftsV2 { userCollectedNftsV2(p:1,l:30,applied_filters:"",nickname:"JamesDillonBond") {'), "jamesdillonbond")).toBe(true)
    expect(answerIsFor(body('query userCollectedNftsV2 { userCollectedNftsV2(p:2,l:30,applied_filters:"?tab=collected&nickname=jamesdillonbond&full_name=jamesdillonbond&reqFrom=x",nickname:"") {'), "Jamesdillonbond")).toBe(true)
  })
  it("rejects the signed-in fallback (no username named) and a different or longer username", () => {
    expect(answerIsFor(body('query userCollectedNftsV2 { userCollectedNftsV2(p:1,l:30,applied_filters:"?tab=collected&reqFrom=x",nickname:"") {'), "jamesdillonbond")).toBe(false)
    expect(answerIsFor(body('userCollectedNftsV2(p:1,l:30,applied_filters:"",nickname:"adlcards")'), "jamesdillonbond")).toBe(false)
    expect(answerIsFor(body('userCollectedNftsV2(p:1,l:30,applied_filters:"",nickname:"jamesdillonbond2")'), "jamesdillonbond")).toBe(false)
    expect(answerIsFor("not json", "jamesdillonbond")).toBe(false)
  })
})

// 2026-10-10: a capped walk that read 6,568 cards posted them in ONE call, the receiver 400'd it
// ("at most 5000 holdings per walk"), and the whole read was lost. Chunking is safe only if no
// chunk can retire, i.e. no chunk claims complete.
describe("ingestPayloads", () => {
  const hs = (n: number) => Array.from({ length: n }, (_, i) => ({ url_key: "k" + i }))
  const base = { op: "ingest", username: "spinotron", complete: false, error: "per-walk cap of 10 min reached" }

  it("uses the receiver's own limit", () => {
    expect(INGEST_MAX_HOLDINGS).toBe(MAX_HOLDINGS)
  })

  it("posts a walk at the limit as ONE body, exactly as read", () => {
    const one = ingestPayloads({ ...base, complete: true, error: null }, hs(5000))
    expect(one).toHaveLength(1)
    expect(one[0]).toMatchObject({ complete: true, error: null })
    expect(one[0].holdings).toHaveLength(5000)
  })

  it("splits an over-limit walk into chunks that cover every card once, none over the limit", () => {
    const parts = ingestPayloads(base, hs(6568))
    expect(parts).toHaveLength(2)
    for (const p of parts) expect(p.holdings.length).toBeLessThanOrEqual(MAX_HOLDINGS)
    const keys = parts.flatMap((p) => p.holdings.map((h: { url_key: string }) => h.url_key))
    expect(keys).toHaveLength(6568)
    expect(new Set(keys).size).toBe(6568)
    // The walk's own error survives, with the reason this walk retires nothing.
    expect(parts[1].error).toContain("per-walk cap of 10 min reached")
    expect(parts[1].error).toContain("chunk 2/2")
  })

  it("never lets a chunk claim complete, even when the walk read the whole profile", () => {
    const parts = ingestPayloads({ ...base, complete: true, error: null }, hs(12001))
    expect(parts).toHaveLength(3)
    expect(parts.map((p) => p.complete)).toEqual([false, false, false])
    for (const p of parts) expect(p.error).toMatch(/retires nothing/)
  })
})

// #244 (2026-11-09): the owner’s own profile page sends collectionList with NO nickname; the
// walk credits such an answer only when the signed-in account IS the walked username.
describe("namesNoUser — an answer for the signed-in viewer, never for a named other user", () => {
  const body = (query: string, variables?: unknown) => JSON.stringify({ query, variables })
  it("a query naming no user at all is the viewer’s own", () => {
    expect(namesNoUser(body("query collectionList { collectionList(p:1,l:30,sport:\"All\") { total } }", {}))).toBe(true)
  })
  it("any nickname or full_name — even empty — is NOT unnamed (stays on answerIsFor)", () => {
    expect(namesNoUser(body("query collectionList { collectionList(nickname:\"blazers\") { total } }"))).toBe(false)
    expect(namesNoUser(body("query userCollectedNftsV2 { userCollectedNftsV2(nickname:\"\") { x } }"))).toBe(false)
    expect(namesNoUser(body("query q { q { x } }", { full_name: "crottykid" }))).toBe(false)
  })
  it("an unparseable body is not credited", () => {
    expect(namesNoUser("not json")).toBe(false)
  })
})

// 2026-11-27: a walk that never returns (joesplosion, 3:52 and 5:20 PM PT) is abandoned at a deadline and
// posted as an incomplete read, so the run moves on instead of the batch watchdog killing everything.
describe("walkDeadlineMs / hungWalkResult", () => {
  it("gives a walk its cap plus 2.5 min — past every measured overrun, inside both runners' watchdogs", () => {
    expect(walkDeadlineMs("4")).toBe(6.5 * 60_000)
    expect(walkDeadlineMs("10")).toBe(12.5 * 60_000)
    expect(walkDeadlineMs(undefined)).toBe(12.5 * 60_000)
    // daily runner: last start at BUDGET 40 + deadline < HARD 55 (scripts/panini-collector-walk.bat)
    expect(40 * 60_000 + walkDeadlineMs("10")).toBeLessThan(55 * 60_000)
    // a normal capped walk (measured max 298 s on a 4-min cap) is never abandoned
    expect(298_000).toBeLessThan(walkDeadlineMs("4"))
  })

  it("an abandoned walk posts INCOMPLETE with nothing read and says why — never a complete empty profile", () => {
    const r = hungWalkResult(walkDeadlineMs("4"))
    expect(r.holdings).toEqual([])
    expect(r.profileState).toBe("unknown")
    expect(isComplete(r.holdings.length, r.total, r.error)).toBe(false)
    expect(r.error).toMatch(/did not finish within 6\.5 min/)
    expect(r.error).toMatch(/nothing retired/)
    expect([...r.names]).toEqual([])
  })
})

// 2026-11-27: a walk that THROWS used to escape the per-walk loop and end the whole batch with no run row
// (walkProfile is try/finally with no catch). It is now that walk's incomplete read, and its reason names
// the throw — the only way to see the cause off Trevor's box.
describe("thrownWalkResult / abortedWalkBody", () => {
  it("a thrown walk is INCOMPLETE, empty, and names the error and its first frame", () => {
    const e = new TypeError("Cannot read properties of null (reading 'x')")
    const r = thrownWalkResult(e)
    expect(r.holdings).toEqual([])
    expect(r.profileState).toBe("unknown")
    expect(isComplete(r.holdings.length, r.total, r.error)).toBe(false)
    expect(r.error).toMatch(/^walk threw: Cannot read properties of null/)
    expect(r.error).toMatch(/\(at /) // the first stack frame, so the line is findable
    expect(r.error).toMatch(/nothing retired/)
  })

  it("a non-Error throw still yields a readable reason", () => {
    expect(thrownWalkResult("boom").error).toMatch(/^walk threw: boom; /)
  })

  it("the watchdog/fatal body is an incomplete ingest with no holdings — it cannot retire anything", () => {
    const b = abortedWalkBody("someone", "2026-11-27T00:00:00.000Z", "WATCHDOG: x")
    expect(b).toMatchObject({ op: "ingest", username: "someone", complete: false, profile_state: "unknown", holdings: [], error: "WATCHDOG: x" })
    // the same shape the receiver takes from a normal walk (ingestPayloads keeps it as ONE body)
    expect(ingestPayloads(b, [])).toHaveLength(1)
  })
})

describe("isDeadBrowserError — a dead shared browser is not one profile's failure", () => {
  it("recognises the 11-29 Playwright message and its siblings", () => {
    expect(isDeadBrowserError(new Error("browserContext.newPage: Target page, context or browser has been closed"))).toBe(true)
    expect(isDeadBrowserError(new Error("page.goto: Target closed"))).toBe(true)
    expect(isDeadBrowserError("Browser has been closed")).toBe(true)
  })
  it("does not treat an ordinary walk failure as a dead browser", () => {
    expect(isDeadBrowserError(new Error("page.goto: Timeout 30000ms exceeded"))).toBe(false)
    expect(isDeadBrowserError(new Error("net::ERR_NAME_NOT_RESOLVED"))).toBe(false)
    expect(isDeadBrowserError(undefined)).toBe(false)
  })
})
