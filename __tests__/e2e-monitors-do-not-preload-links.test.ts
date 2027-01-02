import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { parse } from "yaml"
import { answerPreloadsLocally } from "../e2e/no-preload"

// The live-site monitors were the site's largest visitor: 386,000 of 940,000 requests on 2027-01-01.
// Two properties keep them small: link preloads never leave the browser, and a run waits out a burst
// of deploys before it loads anything.
const ROOT = path.resolve(__dirname, "..")
const E2E = path.join(ROOT, "e2e")

describe("answerPreloadsLocally", () => {
  const g = globalThis as unknown as { window: unknown }
  const original = g.window
  afterEach(() => {
    g.window = original
  })
  function install() {
    const real = vi.fn(async () => new Response("real", { status: 200 }))
    const page = { fetch: real as unknown as typeof fetch }
    g.window = page
    answerPreloadsLocally()
    return { real, fetch: page.fetch }
  }

  it("answers a router preload without a request, as a failure the router drops", async () => {
    const { real, fetch } = install()
    const r = await fetch("https://x.test/a", { headers: { RSC: "1", "next-router-prefetch": "1" } })
    expect(r.ok).toBe(false)
    expect(real).not.toHaveBeenCalled()
  })

  it("lets everything else through, a real navigation included", async () => {
    const { real, fetch } = install()
    await fetch("https://x.test/a", { headers: { RSC: "1" } })
    await fetch("https://x.test/api/x")
    await fetch(new Request("https://x.test/b", { method: "POST" }))
    expect(real).toHaveBeenCalledTimes(3)
  })

  it("sees the header on a Request object too", async () => {
    const { real, fetch } = install()
    await fetch(new Request("https://x.test/a", { headers: { "next-router-prefetch": "2" } }))
    expect(real).not.toHaveBeenCalled()
  })
})

describe("every live-site spec uses it", () => {
  // The self-check drives a local server, not the site.
  const specs = readdirSync(E2E).filter((f) => f.endsWith(".spec.ts") && f !== "smoke-selfcheck.spec.ts")

  it("finds the specs", () => expect(specs.length).toBeGreaterThan(3))

  it.each(specs)("%s takes `test` from ./no-preload", (f) => {
    const src = readFileSync(path.join(E2E, f), "utf8")
    expect(src).toMatch(/import \{ test \} from "\.\/no-preload"/)
    expect(src).not.toMatch(/import \{[^}]*\btest\b[^}]*\} from "playwright\/test"/)
  })
})

describe("the deploy run waits before it loads anything", () => {
  const wf = parse(readFileSync(path.join(ROOT, ".github/workflows/e2e-smoke.yml"), "utf8")) as {
    jobs: Record<string, { "timeout-minutes": number; steps: { if?: string; run?: string }[] }>
  }
  it("first step sleeps, on deploys only, and fits inside the job limit", () => {
    const job = wf.jobs["dom-smoke"]
    const first = job.steps[0]
    expect(String(first.if)).toBe("github.event_name == 'deployment_status'")
    const secs = Number(/^sleep (\d+)$/.exec(String(first.run).trim())?.[1])
    expect(secs).toBeGreaterThanOrEqual(120)
    expect(job["timeout-minutes"] * 60 - secs).toBeGreaterThanOrEqual(20 * 60)
  })
})
