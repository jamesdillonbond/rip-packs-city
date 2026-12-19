// 2026-12-19 — the Panini runner retries the walk-order GET before it falls back to shuffle.
//
// On 12-18 16:00 PT one walk-order GET failed and the run had nothing to fall back on but the old
// shuffle: order_mode "shuffled (walk-order endpoint unavailable)", known_complete false, and, with no
// run_mode answer, a FULL run in a WALK slot that walked 141 cards. A walk-only run writes ~1,000+.
// post() already retried 3 times; the GET that decides the whole run's order tried once. The runner
// drives a live browser and fetchWalkOrder is not exported, so this is a SOURCE pin.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const src = stripComments(readFileSync(join(process.cwd(), "scripts/ingest-panini-runner.mjs"), "utf8"))
const body = (() => {
  const i = src.indexOf("async function fetchWalkOrder(")
  expect(i, "fetchWalkOrder must exist").toBeGreaterThan(-1)
  return src.slice(i, src.indexOf("\n}\n", i))
})()

describe("panini runner: walk-order GET is retried before the shuffle fallback", () => {
  it("fetches inside a loop of up to 3 attempts", () => {
    expect(body).toMatch(/for \(let attempt = 1; attempt <= 3 && j === null; attempt\+\+\)/)
    // the fetch of the walk order is inside that loop, not before it
    const loop = body.indexOf("for (let attempt = 1;")
    const get = body.indexOf("await fetch(getUrl")
    expect(loop).toBeGreaterThan(-1)
    expect(get).toBeGreaterThan(loop)
  })

  it("waits between attempts and does not retry a 401/403", () => {
    expect(body).toMatch(/if \(attempt < 3\) await new Promise\(\(res\) => setTimeout\(res, attempt \* \d+\)\);/)
    expect(body).toMatch(/if \(r\.status === 401 \|\| r\.status === 403\) break;/)
  })

  it("falls back to shuffle only when every attempt failed", () => {
    expect(body).toMatch(/if \(j === null\) \{[^}]*falling back to shuffle[^}]*return \{ list: \[\], complete: false, priority: \[\] \}; \}/)
    // the old single-shot early return is gone
    expect(body).not.toMatch(/if \(!r\.ok\) \{[^}]*falling back to shuffle/)
  })
})
