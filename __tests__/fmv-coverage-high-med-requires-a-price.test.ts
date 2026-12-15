// deep-audit 2026-12-15 C-3: ~190 edition_fmv_current rows carried a non-NO_DATA
// confidence with a NULL fmv_usd (7 MEDIUM), and the concierge's HIGH/MEDIUM
// headline counted them. A confidence with no price is not a priced edition.
import { describe, expect, it } from "vitest"
import { readFmvCoverage } from "@/lib/concierge/fmv-coverage"

type Op = { method: string; args: unknown[] }

function recordingClient() {
  const queries: Array<{ table: string; ops: Op[] }> = []
  const client = {
    from(table: string) {
      return {
        select() {
          const q = { table, ops: [] as Op[] }
          queries.push(q)
          const chain: Record<string, unknown> = {}
          for (const m of ["eq", "not", "in"]) {
            chain[m] = (...args: unknown[]) => {
              q.ops.push({ method: m, args })
              return chain
            }
          }
          chain.then = (res: (v: unknown) => unknown) => Promise.resolve({ count: 1, error: null }).then(res)
          return chain
        },
      }
    },
  }
  return { client, queries }
}

const isHighMed = (ops: Op[]) =>
  ops.some((o) => o.method === "in" && JSON.stringify(o.args[1]) === JSON.stringify(["HIGH", "MEDIUM"]))
const requiresPrice = (ops: Op[]) =>
  ops.some((o) => o.method === "not" && o.args[0] === "fmv_usd" && o.args[1] === "is" && o.args[2] === null)

describe("readFmvCoverage — the HIGH/MEDIUM count never includes an unpriced row", () => {
  it("every HIGH/MEDIUM count (snapshot collections and Pinnacle) also requires fmv_usd IS NOT NULL", async () => {
    const { client, queries } = recordingClient()
    await readFmvCoverage(client as never)
    const highMed = queries.filter((q) => isHighMed(q.ops))
    expect(highMed.length).toBeGreaterThan(1)
    expect(highMed.some((q) => q.table === "pinnacle_catalog")).toBe(true)
    for (const q of highMed) expect(requiresPrice(q.ops), `${q.table} HIGH/MEDIUM count`).toBe(true)
  })
})
