import { describe, it, expect } from "vitest"
import {
  mapStageRow,
  STAGE_QUERY_ID,
  mapFlowArrivalRow,
  FLOW_ARRIVAL_QUERY_ID,
  mapWalletChainHistoryRow,
  WALLET_CHAIN_HISTORY_QUERY_ID,
  mapWalletChainMintRow,
  WALLET_CHAIN_MINTS_QUERY_ID,
} from "@/lib/dune/topshot-acquisition-stage"

const good = {
  wallet: "0x75b51fecb785006f",
  nft_id: "17474038",
  acquired_at: "2021-03-01 12:34:56.000 UTC",
  tx_hash: "abc123",
  price: 42.5,
  market: "A.c1e4f4f4c4257510.TopShotMarketV3.MomentPurchased",
  seller: "0x0123456789abcdef",
}

describe("mapStageRow (#190 stage)", () => {
  it("maps a Dune buy row and stamps the query and execution", () => {
    expect(mapStageRow(good, "EXEC1")).toEqual({
      wallet: "0x75b51fecb785006f",
      nft_id: "17474038",
      acquired_at: "2021-03-01T12:34:56.000Z",
      tx_hash: "abc123",
      price_usd: 42.5,
      market: good.market,
      seller: "0x0123456789abcdef",
      dune_query_id: STAGE_QUERY_ID,
      dune_execution_id: "EXEC1",
    })
  })

  it("does not fold a non-canonical wallet into a valid one — it skips it", () => {
    expect(mapStageRow({ ...good, wallet: "0x75B51FECB785006F" }, "E")).toBeNull()
    expect(mapStageRow({ ...good, wallet: "75b51fecb785006f" }, "E")).toBeNull()
  })

  it("never stages a row without a real price as a $0 cost", () => {
    expect(mapStageRow({ ...good, price: null }, "E")).toBeNull()
    expect(mapStageRow({ ...good, price: "12" }, "E")).toBeNull()
    expect(mapStageRow({ ...good, price: -1 }, "E")).toBeNull()
  })

  it("skips a non-numeric moment id and an unparseable time", () => {
    expect(mapStageRow({ ...good, nft_id: "2934cb96-057d-471a" }, "E")).toBeNull()
    expect(mapStageRow({ ...good, acquired_at: "yesterday" }, "E")).toBeNull()
  })

  it("keeps the row but drops a malformed seller to null", () => {
    expect(mapStageRow({ ...good, seller: "nope" }, "E")?.seller).toBeNull()
  })
})

describe("app/api/cron/stage-topshot-acquisitions-dune/route.ts", () => {
  it("refuses an unauthenticated caller before touching Dune or the DB", async () => {
    const { GET } = await import("@/app/api/cron/stage-topshot-acquisitions-dune/route")
    const { NextRequest } = await import("next/server")
    const res = await GET(new NextRequest("https://example.test/api/cron/stage-topshot-acquisitions-dune"))
    expect(res.status).toBe(401)
  })
})

describe("mapProvenanceStageRow (#190 provenance lane)", () => {
  const raw = {
    id: "309780",
    w: "0x26ae10d4d65856f", // Dune strips the leading zero
    dt: "2021-02-01",
    h: 12345,
    tx: "a".repeat(64),
    k: "P",
    p: null,
    f: "0xe1f2a091f7bb5245",
  }
  it("restores the stripped leading zero and stamps the execution", async () => {
    const { mapProvenanceStageRow } = await import("@/lib/dune/topshot-acquisition-stage")
    const row = mapProvenanceStageRow(raw, "EXEC9")
    expect(row?.wallet).toBe("0x026ae10d4d65856f")
    expect(row?.kind).toBe("P")
    expect(row?.price).toBeNull()
    expect(row?.dune_execution_id).toBe("EXEC9")
  })
  it("rejects an unknown kind rather than guessing one", async () => {
    const { mapProvenanceStageRow } = await import("@/lib/dune/topshot-acquisition-stage")
    expect(mapProvenanceStageRow({ ...raw, k: "Q" }, "E")).toBeNull()
  })
})

describe("stage route lanes", () => {
  it("refuses an unknown lane", async () => {
    process.env.CRON_SECRET = process.env.CRON_SECRET || "test-cron-secret"
    const { GET } = await import("@/app/api/cron/stage-topshot-acquisitions-dune/route")
    const { NextRequest } = await import("next/server")
    const res = await GET(
      new NextRequest("https://example.test/api/cron/stage-topshot-acquisitions-dune?lane=bogus", {
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      }),
    )
    expect(res.status).toBe(400)
  })
})

describe("mapHopRow (#190 transfer hop v2)", () => {
  const raw = {
    id: "16791499",
    f: "0x97168ff5c33d01f", // Dune strips the leading zero
    hh: 12345678,
    hdt: "2022-03-04",
    htx: "B".repeat(64),
    hk: "MP",
    hp: "12.5",
    hf: "0x1234",
  }
  it("pads the sender and the hop source, and parses the sender's price", async () => {
    const { mapHopRow } = await import("@/lib/dune/topshot-acquisition-stage")
    const r = mapHopRow(raw, "E1")
    expect(r?.sender).toBe("0x097168ff5c33d01f")
    expect(r?.hop_tx).toBe("b".repeat(64))
    expect(r?.hop_height).toBe(12345678)
    expect(r?.hop_price).toBe(12.5)
    expect(r?.hop_from).toBe("0x0000000000001234")
  })
  it("rejects a row with no sender rather than inventing one", async () => {
    const { mapHopRow } = await import("@/lib/dune/topshot-acquisition-stage")
    expect(mapHopRow({ ...raw, f: null }, "E1")).toBeNull()
  })
})

describe("mapFlowArrivalRow (#261 arrival dates)", () => {
  const ok = {
    c: "Pinnacle",
    id: "62672162801629",
    w: "0x8bc1c0249e2ebb3e",
    at: "2024-02-16 07:34:17.070 UTC",
    tx: "368FAA20C56DCC961FDA0AB6340AF80AF578064272BA31334389E2BCAC98D539",
  }

  it("maps a Dune row to the stage shape with the collection slug and an ISO time", () => {
    expect(mapFlowArrivalRow(ok, "EXEC1")).toEqual({
      collection_slug: "disney_pinnacle",
      wallet: "0x8bc1c0249e2ebb3e",
      nft_id: "62672162801629",
      arrived_at: "2024-02-16T07:34:17.070Z",
      arrival_tx: "368faa20c56dcc961fda0ab6340af80af578064272ba31334389e2bcac98d539",
      dune_query_id: FLOW_ARRIVAL_QUERY_ID,
      dune_execution_id: "EXEC1",
    })
  })

  it("names each of the four contracts by its collections.slug", () => {
    expect(mapFlowArrivalRow({ ...ok, c: "AllDay" }, "E")?.collection_slug).toBe("nfl_all_day")
    expect(mapFlowArrivalRow({ ...ok, c: "Golazos" }, "E")?.collection_slug).toBe("laliga_golazos")
    expect(mapFlowArrivalRow({ ...ok, c: "UFC_NFT" }, "E")?.collection_slug).toBe("ufc_strike")
  })

  it("restores the leading zeros Dune strips from a Flow address", () => {
    expect(mapFlowArrivalRow({ ...ok, w: "0x26ae10d4d65856f" }, "E")?.wallet).toBe("0x026ae10d4d65856f")
  })

  it("does not map a contract it does not know, rather than guessing a collection", () => {
    expect(mapFlowArrivalRow({ ...ok, c: "TopShot" }, "E")).toBeNull()
    expect(mapFlowArrivalRow({ ...ok, c: "toString" }, "E")).toBeNull()
  })

  it("skips rows whose id, tx, wallet or time is not the expected shape", () => {
    expect(mapFlowArrivalRow({ ...ok, id: "12a" }, "E")).toBeNull()
    expect(mapFlowArrivalRow({ ...ok, tx: "abc" }, "E")).toBeNull()
    expect(mapFlowArrivalRow({ ...ok, w: "not-an-address" }, "E")).toBeNull()
    expect(mapFlowArrivalRow({ ...ok, at: "yesterday" }, "E")).toBeNull()
  })
})

describe("mapPackRevealRow (#263 pack reveals)", () => {
  const tsMoment = {
    collection: "ts",
    pack_nft_id: "1234567",
    item_kind: "moment",
    item_id: "53186932",
    reveal_tx: "0xABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789",
    reveal_block: 21000000,
    set_id: 84,
    play_id: 4321,
    subedition_id: 0,
    edition_key: null,
    serial_number: 777,
  }

  it("maps a Top Shot moment row to pack_reveal_import with the collection uuid and source dune", async () => {
    const { mapPackRevealRow, PACK_REVEAL_COLLECTIONS } = await import("@/lib/dune/topshot-acquisition-stage")
    expect(mapPackRevealRow(tsMoment, "EXEC1")).toEqual({
      collection_id: PACK_REVEAL_COLLECTIONS.ts,
      pack_nft_id: "1234567",
      item_kind: "moment",
      item_id: "53186932",
      reveal_tx: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
      reveal_block: 21000000,
      set_id: 84,
      play_id: 4321,
      subedition_id: 0,
      edition_key: null,
      serial_number: 777,
      source: "dune",
      dune_execution_id: "EXEC1",
    })
  })

  it("maps an All Day row to its uuid and keeps the editionID as edition_key", async () => {
    const { mapPackRevealRow, PACK_REVEAL_COLLECTIONS } = await import("@/lib/dune/topshot-acquisition-stage")
    const m = mapPackRevealRow(
      { ...tsMoment, collection: "ad", set_id: null, play_id: null, subedition_id: null, edition_key: "2345", serial_number: "12" },
      "E",
    )
    expect(m?.collection_id).toBe(PACK_REVEAL_COLLECTIONS.ad)
    expect(m?.edition_key).toBe("2345")
    expect(m?.serial_number).toBe(12)
    expect(m?.set_id).toBeNull()
  })

  it("keeps a row with no mint data as unnamed (nulls), never as zeros", async () => {
    const { mapPackRevealRow } = await import("@/lib/dune/topshot-acquisition-stage")
    const m = mapPackRevealRow(
      { ...tsMoment, reveal_tx: null, reveal_block: null, set_id: null, play_id: null, subedition_id: null, serial_number: null },
      "E",
    )
    expect(m).not.toBeNull()
    expect([m?.reveal_tx, m?.reveal_block, m?.set_id, m?.play_id, m?.serial_number]).toEqual([null, null, null, null, null])
  })

  it("does not set loaded_at or load_outcome, so re-staging cannot reset a loaded row", async () => {
    const { mapPackRevealRow } = await import("@/lib/dune/topshot-acquisition-stage")
    const m = mapPackRevealRow(tsMoment, "E") as Record<string, unknown>
    expect("loaded_at" in m).toBe(false)
    expect("load_outcome" in m).toBe(false)
  })

  it("maps a box's inner pack as item_kind pack", async () => {
    const { mapPackRevealRow } = await import("@/lib/dune/topshot-acquisition-stage")
    expect(mapPackRevealRow({ ...tsMoment, item_kind: "pack", item_id: "999" }, "E")?.item_kind).toBe("pack")
  })

  it("skips an unknown collection, an unknown kind and non-numeric ids rather than guessing", async () => {
    const { mapPackRevealRow } = await import("@/lib/dune/topshot-acquisition-stage")
    expect(mapPackRevealRow({ ...tsMoment, collection: "gl" }, "E")).toBeNull()
    expect(mapPackRevealRow({ ...tsMoment, collection: "toString" }, "E")).toBeNull()
    expect(mapPackRevealRow({ ...tsMoment, item_kind: "box" }, "E")).toBeNull()
    expect(mapPackRevealRow({ ...tsMoment, pack_nft_id: "12a" }, "E")).toBeNull()
    expect(mapPackRevealRow({ ...tsMoment, item_id: "" }, "E")).toBeNull()
  })

  it("drops a malformed tx or edition key to null instead of writing it", async () => {
    const { mapPackRevealRow } = await import("@/lib/dune/topshot-acquisition-stage")
    const m = mapPackRevealRow({ ...tsMoment, reveal_tx: "abc", edition_key: "A.123", set_id: 1.5 }, "E")
    expect(m?.reveal_tx).toBeNull()
    expect(m?.edition_key).toBeNull()
    expect(m?.set_id).toBeNull()
  })
})

describe("buildRevealExtraTokens (#263 follow-up)", () => {
  it("keeps numeric Top Shot / All Day pulls once each, sorted, and drops anything else", async () => {
    const { buildRevealExtraTokens, PACK_REVEAL_COLLECTIONS } = await import("@/lib/dune/topshot-acquisition-stage")
    expect(
      buildRevealExtraTokens([
        { collection_id: PACK_REVEAL_COLLECTIONS.ts, pack_nft_id: "9", nft_id: "1" },
        { collection_id: PACK_REVEAL_COLLECTIONS.ad, pack_nft_id: "8", nft_id: "2" },
        { collection_id: PACK_REVEAL_COLLECTIONS.ts, pack_nft_id: "9", nft_id: "1" },
        { collection_id: "06248cc4-b85f-47cd-af67-1855d14acd75", pack_nft_id: "7", nft_id: "3" },
        { collection_id: PACK_REVEAL_COLLECTIONS.ts, pack_nft_id: "9", nft_id: "A.1" },
        { collection_id: "toString", pack_nft_id: "9", nft_id: "1" },
      ]),
    ).toEqual(["ad:8:2", "ts:9:1"])
  })
})

describe("mapWalletChainHistoryRow (2026-12-14 wallet chain ledger)", () => {
  const tx = "0ae647b48eae65dca395fa230513fd67cc98c96c1e58ee09148dd6b1f7b27d9a"
  const buy = {
    c: "TopShot", id: "17091116", w: "0xf77bf547fccf6656", dir: "in",
    at: "2021-10-19 00:35:59.942 UTC", h: 19401476, li: 8, tx, k: "MP", p: "7", cp: "0x6318640ac16fca5",
  }

  it("maps a settled buy, pads the counterparty Dune stripped, and stamps query + execution", () => {
    expect(mapWalletChainHistoryRow(buy, "EXEC9")).toEqual({
      collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd",
      wallet: "0xf77bf547fccf6656",
      nft_id: "17091116",
      direction: "in",
      occurred_at: "2021-10-19T00:35:59.942Z",
      block_height: 19401476,
      log_index: 8,
      tx_hash: tx,
      kind: "MP",
      price_usd: 7,
      counterparty: "0x06318640ac16fca5",
      dune_query_id: WALLET_CHAIN_HISTORY_QUERY_ID,
      dune_execution_id: "EXEC9",
    })
  })

  it("maps All Day to its collection", () => {
    expect(mapWalletChainHistoryRow({ ...buy, c: "AllDay" }, "E")?.collection_id).toBe("dee28451-5d62-409e-a1ad-a83f763ac070")
  })

  it("never stores a price on an unsettled kind (a pull, a transfer, a non-USD buy)", () => {
    for (const k of ["P", "T", "X", "S", "N"]) {
      expect(mapWalletChainHistoryRow({ ...buy, k, p: "7" }, "E")?.price_usd).toBeNull()
    }
  })

  it("keeps a missing counterparty NULL (a mint or burn), never a fabricated address", () => {
    expect(mapWalletChainHistoryRow({ ...buy, k: "N", cp: null }, "E")?.counterparty).toBeNull()
  })

  it("skips rows it cannot place: unknown contract, direction or kind, bad id, tx, log index, time, or a settled kind with no price", () => {
    expect(mapWalletChainHistoryRow({ ...buy, c: "Pinnacle" }, "E")).toBeNull()
    expect(mapWalletChainHistoryRow({ ...buy, dir: "sideways" }, "E")).toBeNull()
    expect(mapWalletChainHistoryRow({ ...buy, k: "ZZ" }, "E")).toBeNull()
    expect(mapWalletChainHistoryRow({ ...buy, id: "12a" }, "E")).toBeNull()
    expect(mapWalletChainHistoryRow({ ...buy, tx: "abc" }, "E")).toBeNull()
    expect(mapWalletChainHistoryRow({ ...buy, li: null }, "E")).toBeNull()
    expect(mapWalletChainHistoryRow({ ...buy, at: "not a time" }, "E")).toBeNull()
    expect(mapWalletChainHistoryRow({ ...buy, p: null }, "E")).toBeNull()
    expect(mapWalletChainHistoryRow({ ...buy, p: "-1" }, "E")).toBeNull()
  })
})

describe("stage route: history lane", () => {
  it("is registered against query 9304903, the wallet_chain_history table and its loader", async () => {
    const fs = await import("node:fs")
    const src = fs.readFileSync("app/api/cron/stage-topshot-acquisitions-dune/route.ts", "utf8")
    const block = src.slice(src.indexOf("  history: {"), src.indexOf("} as const"))
    expect(block).toContain("WALLET_CHAIN_HISTORY_QUERY_ID")
    expect(block).toContain('table: "wallet_chain_history"')
    expect(block).toContain('onConflict: "collection_id,wallet,tx_hash,nft_id,direction,log_index"')
    expect(block).toContain('loader: "load_wallet_chain_history"')
    const lib = await import("@/lib/dune/topshot-acquisition-stage")
    expect(lib.WALLET_CHAIN_HISTORY_QUERY_ID).toBe("9304903")
  })
})

describe("mapWalletChainMintRow (2026-12-14 wallet chain mints)", () => {
  it("maps a Top Shot mint to set/play/subedition/serial and stamps query + execution", () => {
    expect(mapWalletChainMintRow({ c: "TopShot", id: "36272043", s: "26", p: "1157", sub: "0", ed: null, sn: "4021" }, "EX")).toEqual({
      collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd",
      nft_id: "36272043",
      set_id: 26,
      play_id: 1157,
      subedition_id: 0,
      edition_key: null,
      serial_number: 4021,
      dune_query_id: WALLET_CHAIN_MINTS_QUERY_ID,
      dune_execution_id: "EX",
    })
  })

  it("maps an All Day mint to its edition id", () => {
    const r = mapWalletChainMintRow({ c: "AllDay", id: "1638871", s: null, p: null, sub: null, ed: "657", sn: "336" }, "EX")
    expect(r?.collection_id).toBe("dee28451-5d62-409e-a1ad-a83f763ac070")
    expect(r?.edition_key).toBe("657")
    expect(r?.set_id).toBeNull()
    expect(r?.serial_number).toBe(336)
  })

  it("skips a mint that cannot name an edition, or an unknown contract", () => {
    expect(mapWalletChainMintRow({ c: "TopShot", id: "1", s: null, p: "2", sn: "1" }, "E")).toBeNull()
    expect(mapWalletChainMintRow({ c: "AllDay", id: "1", ed: null, sn: "1" }, "E")).toBeNull()
    expect(mapWalletChainMintRow({ c: "Pinnacle", id: "1", ed: "3", sn: "1" }, "E")).toBeNull()
    expect(mapWalletChainMintRow({ c: "TopShot", id: "x1", s: "1", p: "2" }, "E")).toBeNull()
  })

  it("is registered as the mints lane against query 9305074 and its loader", async () => {
    const fs = await import("node:fs")
    const src = fs.readFileSync("app/api/cron/stage-topshot-acquisitions-dune/route.ts", "utf8")
    const block = src.slice(src.indexOf("  mints: {"), src.indexOf("} as const"))
    expect(block).toContain("WALLET_CHAIN_MINTS_QUERY_ID")
    expect(block).toContain('table: "wallet_chain_mints"')
    expect(block).toContain('onConflict: "collection_id,nft_id"')
    expect(block).toContain('loader: "load_wallet_chain_mints"')
    expect(WALLET_CHAIN_MINTS_QUERY_ID).toBe("9305074")
  })
})
