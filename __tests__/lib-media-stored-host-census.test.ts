import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { walkSourceFiles, repoRelative } from "./helpers/source-files"
import { stripComments } from "../scripts/lib/strip-comments.mjs"
import {
  cspAllowsStoredHost,
  describeStoredMediaOffenders,
  judgeStoredMediaHosts,
} from "@/lib/media/stored-host-census"

// Every stored image / video host must be one the page CSP lets a browser load.
// The judgement (lib/media/stored-host-census.ts) is fed by get_stored_media_hosts() and
// run daily from /api/cron/data-integrity. Found 2026-12-04: four Candy MLB editions on
// assets.candy.io rendered blank for months because nothing compared the two lists.

const row = (o: Partial<{ src: string; kind: string; host: string | null; n: number | string | null; n_plain_http: number; sample: string }> = {}) => ({
  src: "editions.thumbnail_url", kind: "image", host: "assets.nbatopshot.com", n: 10, n_plain_http: 0, sample: "https://assets.nbatopshot.com/a.png", ...o,
})

describe("judgeStoredMediaHosts", () => {
  it("passes hosts the policy names, and counts what it inspected", () => {
    const v = judgeStoredMediaHosts([
      row(),
      row({ src: "editions.video_url", kind: "video", host: "arweave.net", n: "25" }),
      row({ src: "candy_packs.image_url", host: "abc123.arweave.net", n: 3 }),
    ])
    expect(v.offenders).toEqual([])
    expect(v.values).toBe(38)
    expect(v.sources).toBe(3)
  })

  it("flags a host outside img-src, with its column, count and a sample", () => {
    const v = judgeStoredMediaHosts([
      row(),
      row({ src: "mfl_pack_templates.image_url", host: "d3li26z37l6xaz.cloudfront.net", n: 2, sample: "https://d3li26z37l6xaz.cloudfront.net/x.png" }),
    ])
    expect(v.offenders).toEqual([
      { src: "mfl_pack_templates.image_url", kind: "image", host: "d3li26z37l6xaz.cloudfront.net", n: 2, reason: "host_not_in_policy", sample: "https://d3li26z37l6xaz.cloudfront.net/x.png" },
    ])
    expect(describeStoredMediaOffenders(v.offenders)).toBe("d3li26z37l6xaz.cloudfront.net (2 in mfl_pack_templates.image_url)")
  })

  it("a VIDEO on an image-only host is flagged; the same host as an IMAGE is not", () => {
    // assets.candy.io went into img-src only (2026-12-04). A <video> from it would be blocked.
    expect(judgeStoredMediaHosts([row({ host: "assets.candy.io" })]).offenders).toEqual([])
    const v = judgeStoredMediaHosts([row({ src: "editions.video_url", kind: "video", host: "assets.candy.io", n: 4 })])
    expect(v.offenders.map((o) => [o.host, o.kind, o.reason])).toEqual([["assets.candy.io", "video", "host_not_in_policy"]])
    expect(cspAllowsStoredHost("image", "x.supabase.co")).toBe(true)
    expect(cspAllowsStoredHost("video", "x.supabase.co")).toBe(false)
  })

  it("a lookalike of an allowed host is not allowed", () => {
    for (const bad of ["evilarweave.net", "assets.nbatopshot.com.evil.example", "notsupabase.co", "arweave.net.evil.example"]) {
      expect(cspAllowsStoredHost("image", bad), bad).toBe(false)
    }
    expect(cspAllowsStoredHost("image", "ARWEAVE.NET")).toBe(true)
  })

  it("plain http on an allowed host is flagged for the http rows only", () => {
    const v = judgeStoredMediaHosts([row({ n: 100, n_plain_http: 7 })])
    expect(v.offenders).toEqual([expect.objectContaining({ host: "assets.nbatopshot.com", n: 7, reason: "plain_http" })])
    expect(describeStoredMediaOffenders(v.offenders)).toContain("http://")
  })

  it("orders offenders by how many values they hide, and truncates the alert line honestly", () => {
    const rows = Array.from({ length: 8 }, (_, i) => row({ host: `h${i}.example`, n: i + 1 }))
    const v = judgeStoredMediaHosts(rows)
    expect(v.offenders.map((o) => o.n)).toEqual([8, 7, 6, 5, 4, 3, 2, 1])
    const line = describeStoredMediaOffenders(v.offenders, 6)
    expect(line).toContain("h7.example (8 in")
    expect(line).not.toContain("h0.example")
    expect(line).toContain("+2 more")
  })

  it("throws on a row it cannot read: an unjudgeable census is never 'no offenders'", () => {
    for (const bad of [row({ host: null }), row({ host: "" }), row({ n: null }), row({ n: "abc" }), row({ n: 0 }), row({ kind: "audio" }), row({ src: "" })]) {
      expect(() => judgeStoredMediaHosts([row(), bad as never]), JSON.stringify(bad)).toThrow(/unreadable/)
    }
  })

  it("an empty census inspects nothing, and says so in its counts", () => {
    expect(judgeStoredMediaHosts([])).toEqual({ sources: 0, values: 0, offenders: [] })
  })
})

// ── The census function's own claims ─────────────────────────────────────────
describe("get_stored_media_hosts(): each label names the column it reads", () => {
  const file = fs.readdirSync(path.join(process.cwd(), "supabase/migrations")).filter((f) => f.endsWith("_audit_20261204_stored_media_host_census.sql"))
  const sql = file.length === 1 ? fs.readFileSync(path.join(process.cwd(), "supabase/migrations", file[0]), "utf8") : ""
  const legs = [...sql.matchAll(/SELECT '([a-z_]+)\.([a-z_]+)'(?:::text AS src)?, '(image|video)'(?:::text AS kind)?, ([a-z_]+)(?: AS v)? FROM public\.([a-z_]+) WHERE ([a-z_]+) IS NOT NULL/g)]

  it("finds the migration and all of its source legs", () => {
    expect(file).toHaveLength(1)
    // 19 on 2026-12-04; the count of UNION ALL + 1 is the function's own number of legs
    expect(legs.length).toBe(sql.split("UNION ALL").length)
    expect(legs.length).toBeGreaterThanOrEqual(19)
  })

  it("label table = FROM table, label column = selected column = filtered column", () => {
    for (const [, lt, lc, kind, col, table, filt] of legs) {
      expect([table, col, filt], `${lt}.${lc}`).toEqual([lt, lc, lc])
      expect(kind, `${lt}.${lc}`).toBe(/video/.test(lc) ? "video" : "image")
    }
    expect(new Set(legs.map((l) => `${l[1]}.${l[2]}`)).size).toBe(legs.length)
  })

  // The census leaves this column out. Two test templates there sit on d3li26z37l6xaz.cloudfront.net, a
  // host outside img-src. Since 2026-12-24 one reader selects it (MFL's Pack types), and it checks every
  // URL's host with the census's own rule before a page may draw it (showableArt; behaviour pinned in
  // lib-flow-items-mfl-browse.test.ts). A SECOND reader fails here: route it through that one, or add the
  // column to the census (a new migration).
  it("mfl_pack_templates.image_url has one reader, and it checks the host itself (the reason it is left out)", () => {
    expect(legs.some((l) => l[1] === "mfl_pack_templates")).toBe(false)
    const files = ["app", "lib", "components"].flatMap((d) => walkSourceFiles(d, (n) => /\.(ts|tsx)$/.test(n))).map(repoRelative)
    expect(files.length).toBeGreaterThan(1500)
    const readers = files.filter((f) => {
      const src = stripComments(fs.readFileSync(f, "utf8"))
      const i = src.indexOf('"mfl_pack_templates"')
      if (i < 0) return false
      // every read of the table in this file: does its select list name image_url (or take *)?
      return [...src.matchAll(/from\("mfl_pack_templates"\)\s*\.select\(\s*(["'`])([^"'`]*)\1/g)].some((m) => /(^|,|\s)(image_url|\*)(,|\s|$)/.test(m[2]))
    })
    expect(readers).toEqual(["lib/flow-items/mfl-browse.ts"])
    const src = stripComments(fs.readFileSync("lib/flow-items/mfl-browse.ts", "utf8"))
    expect(src).toMatch(/imageUrl: [^\n]*showableArt\(r\.image_url\)/)
    expect(src).toMatch(/cspAllowsStoredHost\("image"/)
  })
})
