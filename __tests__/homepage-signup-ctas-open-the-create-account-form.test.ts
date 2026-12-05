// 2026-12-04 (live QA as a new user): two of the home page's three sign-up buttons
// ("BUILD YOURS — FREE →" under the trophy case, "CREATE FREE ACCOUNT →" in the
// pricing block) linked to a bare /login, which heads the form "SIGN IN TO YOUR
// ACCOUNT" — a first-time visitor who asked to create an account was told to sign
// in. The hero pill already carried ?intent=signup (the 11-07 create-account head).
// Every home-page link to the login form is a sign-up CTA; the header's "Sign in"
// comes from components/auth/AccountCta.tsx, not from this file.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const SRC = readFileSync(join(process.cwd(), "components", "HomePageMarketing.tsx"), "utf8")

describe("home page sign-up CTAs", () => {
  const loginHrefs = [...SRC.matchAll(/href="(\/login[^"]*)"/g)].map((m) => m[1])

  it("inspects the login links it is about", () => {
    expect(loginHrefs.length).toBeGreaterThanOrEqual(3)
  })

  it("every one opens the create-account form, never the bare sign-in head", () => {
    expect(loginHrefs.filter((h) => !h.includes("intent=signup"))).toEqual([])
  })
})
