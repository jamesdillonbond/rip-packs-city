// @vitest-environment jsdom
//
// __tests__/component-LoginClient.test.tsx
//
// The sign-in form: the single entry to every collection tool, and the page
// AuthConfirmClient bounces to on every failure — so the two suites are halves
// of one contract. AuthConfirmClient pins WHICH error code it forwards; this
// one pins that /login turns each of those codes into something a person can
// act on rather than a raw token echoed onto the screen.
//
// ⚠ THE THREE-STATE SPLIT IS THE WHOLE POINT OF THE FORM. `sendMagicLink`
// returns three distinct outcomes and they must NEVER share a branch:
//   ok                -> "check your email"  (we sent it)
//   notOnAllowList    -> the blocked card    (we deliberately did not send it)
//   error             -> the inline error    (we tried and failed)
// Collapsing the second into the third tells a deny-listed user to retry
// forever; collapsing the third into the second tells someone whose signup is
// perfectly valid that they are banned.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, cleanup, within, fireEvent } from "@testing-library/react"

let searchParams = new URLSearchParams()
vi.mock("next/navigation", () => ({
  useSearchParams: () => searchParams,
}))

const sendMagicLink = vi.fn()
vi.mock("@/lib/auth/supabase-client", () => ({
  sendMagicLink: (...args: unknown[]) => sendMagicLink(...args),
}))

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const trackMock = vi.fn()
vi.mock("@/lib/telemetry/track", () => ({ track: (...a: unknown[]) => trackMock(...a) }))

// 2026-12-06: a completed sign-in leaves by a full navigation, which jsdom does
// not implement. The module is the seam; what it is CALLED with is the contract.
const navigateAfterSignIn = vi.fn()
vi.mock("@/lib/auth/navigate-after-sign-in", () => ({
  navigateAfterSignIn: (...a: unknown[]) => navigateAfterSignIn(...a),
}))

import LoginClient from "@/app/login/LoginClient"

/** Mount with a given query string, the only input this component takes. */
function renderAt(query = "") {
  searchParams = new URLSearchParams(query)
  return render(<LoginClient />)
}

const emailBox = () => screen.getByPlaceholderText("you@example.com") as HTMLInputElement
const submit = () => screen.getByRole("button", { name: /send magic link/i })

const fetchMock = vi.fn()

beforeEach(() => {
  sendMagicLink.mockReset()
  trackMock.mockReset()
  navigateAfterSignIn.mockReset()
  fetchMock.mockReset()
  // Signed out unless a test says otherwise: /api/profile/me answers { user: null }.
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ user: null }) })
  vi.stubGlobal("fetch", fetchMock)
  sendMagicLink.mockResolvedValue({ ok: true, error: null })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("LoginClient — the redirect target", () => {
  it("prefers `next` (what proxy.ts emits) over the legacy `redirect`", async () => {
    renderAt("next=/dashboard/alerts&redirect=/old")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())

    await waitFor(() => expect(sendMagicLink).toHaveBeenCalled())
    expect(sendMagicLink).toHaveBeenCalledWith("a@b.com", "/dashboard/alerts")
  })

  it("falls back to the legacy `redirect` when `next` is absent", async () => {
    // Older links and the magic-link callback chain still use `redirect`, so
    // dropping this fallback silently strands anyone arriving from one.
    renderAt("redirect=/nba-top-shot/sniper")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())

    await waitFor(() => expect(sendMagicLink).toHaveBeenCalledWith("a@b.com", "/nba-top-shot/sniper"))
  })

  it("defaults to /dashboard when neither is present", async () => {
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())

    await waitFor(() => expect(sendMagicLink).toHaveBeenCalledWith("a@b.com", "/dashboard"))
  })
})

describe("LoginClient — the email is normalised before it leaves the page", () => {
  it("trims and lowercases, so a stray space or capital cannot mismatch the allow-list", async () => {
    // ⚠ NOT COSMETIC. The server-side gate matches on the stored email, so
    // "  A@B.COM " and "a@b.com" are the same person to a human and two
    // different rows to a lookup. Losing this makes a deny-list entry evadable
    // AND makes a legitimate user look unrecognised.
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "  A@B.CoM  " } })
    fireEvent.click(submit())

    await waitFor(() => expect(sendMagicLink).toHaveBeenCalledWith("a@b.com", "/dashboard"))
  })

  it("does not submit a whitespace-only email — the HANDLER guards, not just the button", async () => {
    // ⚠ SUBMITS THE FORM, NOT THE BUTTON, AND THAT IS THE POINT. Clicking the
    // disabled button proves only that `disabled` is set; the click never
    // reaches `handleSubmit`, so the assertion would hold with the handler's
    // own `if (!email.trim()) return` deleted. A form submits on Enter and via
    // any programmatic path regardless of the button's state, so the guard is
    // load-bearing and needs its own case.
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "   " } })
    fireEvent.submit(emailBox().closest("form")!)

    expect(sendMagicLink).not.toHaveBeenCalled()
  })

  it("disables submit until something is typed", () => {
    renderAt("")
    expect((submit() as HTMLButtonElement).disabled).toBe(true)
  })
})

describe("LoginClient — the three outcomes stay three", () => {
  it("ok renders 'check your email' NAMING the address it went to", async () => {
    // Echoing the address back is what lets a user catch their own typo — the
    // most common reason a magic link "never arrives".
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "typo@gmial.com" } })
    fireEvent.click(submit())

    expect(await screen.findByText(/check your email/i)).toBeTruthy()
    expect(screen.getByText("typo@gmial.com")).toBeTruthy()
  })

  it("notOnAllowList renders the BLOCKED card, never the inline error", async () => {
    sendMagicLink.mockResolvedValue({
      ok: false,
      notOnAllowList: true,
      error: "You're on the waitlist — request access at /early-access.",
    })
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "blocked@b.com" } })
    fireEvent.click(submit())

    expect(await screen.findByText(/Can't sign in with that email/i)).toBeTruthy()
    // ⚠ The blocked card explains that retrying will not help and points at a
    // human. The inline error implies "try again", which for a deny-listed
    // address is an instruction to do something that can never work.
    expect(screen.queryByText(/Something went wrong/i)).toBeNull()
    expect(screen.getByRole("button", { name: /try a different email/i })).toBeTruthy()
  })

  it("a plain failure renders the inline error, never the blocked card", async () => {
    sendMagicLink.mockResolvedValue({ ok: false, error: "Sign-in service is temporarily unavailable." })
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())

    expect(await screen.findByText(/temporarily unavailable/i)).toBeTruthy()
    expect(screen.queryByText(/Can't sign in with that email/i)).toBeNull()
    // The form is still there to retry with, which is the correct affordance
    // for a transient failure.
    expect(emailBox()).toBeTruthy()
  })

  it("an empty error string still shows SOMETHING rather than a blank red box", async () => {
    // A failure that renders no text is indistinguishable from success that
    // rendered nothing — the user is left staring at an unchanged form.
    sendMagicLink.mockResolvedValue({ ok: false, error: "   " })
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())

    expect(await screen.findByText(/Something went wrong — please try again\./i)).toBeTruthy()
  })

  it("shows a sending state while in flight and does not double-submit", async () => {
    let release: (v: unknown) => void = () => {}
    sendMagicLink.mockImplementation(() => new Promise((r) => (release = r)))
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())

    expect(await screen.findByRole("button", { name: /sending link/i })).toBeTruthy()
    expect(emailBox().disabled).toBe(true)
    release({ ok: true, error: null })
    await waitFor(() => expect(screen.getByText(/check your email/i)).toBeTruthy())
    expect(sendMagicLink).toHaveBeenCalledTimes(1)
  })
})

describe("LoginClient — 'use a different email' returns to a usable form", () => {
  it("clears the sent state AND the typed address", async () => {
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "first@b.com" } })
    fireEvent.click(submit())
    await screen.findByText(/check your email/i)

    fireEvent.click(screen.getByRole("button", { name: /use a different email/i }))

    // Leaving the old address in the box is how a user re-sends to the very
    // address that just failed them.
    expect(emailBox().value).toBe("")
    expect(screen.queryByText(/check your email/i)).toBeNull()
  })

  it("the blocked card's reset also clears the address", async () => {
    sendMagicLink.mockResolvedValue({ ok: false, notOnAllowList: true, error: "x" })
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "blocked@b.com" } })
    fireEvent.click(submit())
    await screen.findByText(/Can't sign in with that email/i)

    fireEvent.click(screen.getByRole("button", { name: /try a different email/i }))
    expect(emailBox().value).toBe("")
  })
})

describe("LoginClient — errors arriving in the URL from proxy.ts and /auth/confirm", () => {
  it("access_revoked renders the dedicated banner, not the inline error", async () => {
    renderAt("error=access_revoked")

    expect(screen.getByText(/Access unavailable/i)).toBeTruthy()
    expect(screen.getByText(/access has been removed/i)).toBeTruthy()
    // ⚠ The banner sits ABOVE the form and survives a resubmit; the inline
    // error is cleared on submit. Rendering this as an inline error would make
    // the explanation vanish the moment the user tries again — exactly when
    // they most need it.
    expect(screen.getByPlaceholderText("you@example.com")).toBeTruthy()
  })

  it("the access_revoked banner SURVIVES a resubmit", async () => {
    sendMagicLink.mockResolvedValue({ ok: false, error: "nope" })
    renderAt("error=access_revoked")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())

    await screen.findByText(/nope/i)
    expect(screen.getByText(/Access unavailable/i)).toBeTruthy()
  })

  it("allowlist_unavailable is translated, never echoed as a raw code", async () => {
    // proxy.ts fails CLOSED to this when the allow-list RPC itself is down.
    // The raw token means nothing to a user and reads like a rejection, when
    // the truth is "our gate is down, try again".
    renderAt("error=allowlist_unavailable")

    expect(screen.getByText(/temporarily unavailable/i)).toBeTruthy()
    expect(screen.queryByText("allowlist_unavailable")).toBeNull()
  })

  it("forwards an /auth/confirm failure into the inline error — as COPY, not the code", async () => {
    // ⚠ INVERTED 2026-09-03. This asserted `getByText("session_failed")`, i.e.
    // it PINNED the raw slug reaching the user — the sibling case directly above
    // had been asserting the opposite property for `allowlist_unavailable` since
    // it was written. The PROPERTY this case is named for (a confirm failure
    // reaches the inline error) is unchanged and still asserted; only the
    // spelling moved, so the case is inverted rather than deleted.
    renderAt("error=session_failed")
    expect(screen.getByText(/couldn.t finish signing you in/i)).toBeTruthy()
    expect(screen.queryByText("session_failed")).toBeNull()
  })

  it("an UNKNOWN ?error= value is not rendered — a crafted link is not our voice", async () => {
    // The value is attacker-supplied. Echoing it put arbitrary text inside our
    // own error banner on our own login page: not XSS (React escapes it), but a
    // phishing message wearing our UI, which is worse here.
    renderAt("error=Your+account+was+locked.+Call+555-0100")
    expect(screen.queryByText(/555-0100/)).toBeNull()
    expect(screen.getByText(/something went wrong signing you in/i)).toBeTruthy()
  })

  it("a submit CLEARS a stale URL error DURING the in-flight window", async () => {
    // The URL error describes the PREVIOUS attempt. Leaving it on screen while
    // the new one is in flight tells the user their fresh attempt has already
    // failed, next to a button reading "Sending link…".
    //
    // ⚠ THE IN-FLIGHT STATE IS THE ONLY PLACE THIS IS OBSERVABLE, AND THE FIRST
    // VERSION OF THIS CASE PROVED NOTHING. It asserted the error was gone after
    // a SUCCESSFUL submit — but success swaps the whole form out for the "check
    // your email" card, so the error disappears with or without `setError("")`.
    // The mutation survived. A never-resolving request holds the form on screen,
    // which is the state a real user actually sees.
    let release: (v: unknown) => void = () => {}
    sendMagicLink.mockImplementation(() => new Promise((r) => (release = r)))
    renderAt("error=session_failed")
    expect(screen.getByText(/couldn.t finish signing you in/i)).toBeTruthy()

    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())

    // The form is still mounted (proving the assertion below is about the
    // error being CLEARED, not about the form being unmounted).
    expect(await screen.findByRole("button", { name: /sending link/i })).toBeTruthy()
    expect(screen.queryByText("session_failed")).toBeNull()
    release({ ok: true, error: null })
    await screen.findByText(/check your email/i)
  })
})

describe("LoginClient — the anonymous escape hatches", () => {
  it("offers /insights without an account, in both places", () => {
    renderAt("")
    const hrefs = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"))
    expect(hrefs.filter((h) => h === "/insights").length).toBeGreaterThanOrEqual(2)
  })

  it("links privacy and terms from the footer", () => {
    renderAt("")
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"))
    expect(hrefs).toContain("/privacy")
    expect(hrefs).toContain("/terms")
  })

  it("the primary CTA has a hover affordance, and it returns to rest", () => {
    // Presentational, but it is the only interactive feedback on the one button
    // this page exists for, and a handler that brightens without a matching
    // handler that dims leaves the button stuck lit after the pointer leaves.
    //
    // ⚠ `fireEvent.mouseOver` / `mouseOut`, NOT `mouseEnter` / `mouseLeave`.
    // React synthesizes onMouseEnter/onMouseLeave from the BUBBLING
    // mouseover/mouseout pair; a native `mouseenter` does not bubble and never
    // reaches the handler, so the enter/leave spelling leaves the style
    // untouched and the assertion fails against perfectly correct code.
    //
    // ⚠ AND THE EMAIL MUST BE TYPED FIRST. The button is `disabled` until the
    // field has content, and React does not deliver mouse events to a disabled
    // element — so on an empty form the style never changes and the assertion
    // fails against correct code, for a reason that has nothing to do with
    // hover.
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    const btn = submit() as HTMLButtonElement
    expect(btn.disabled).toBe(false)
    const rest = btn.style.boxShadow
    expect(rest).toBeTruthy() // not vacuous: there IS a resting shadow to differ from
    fireEvent.mouseOver(btn)
    expect(btn.style.boxShadow).not.toBe(rest)
    fireEvent.mouseOut(btn)
    expect(btn.style.boxShadow).toBe(rest)
  })

  it("says signup is free and needs no invite — the front door is OPEN", () => {
    // Self-serve signup opened 2026-07-20. Copy implying a closed beta here
    // turns away users the gate would in fact admit.
    renderAt("")
    const form = screen.getByPlaceholderText("you@example.com").closest("form")!
    expect(within(form).getByText(/no invite needed/i)).toBeTruthy()
  })

  // 2026-12-25: a returning visitor's page says how sign-in works in one line too.
  it("sign-in intent: one line of how, and no numbered steps", () => {
    renderAt("")
    const how = screen.getByTestId("login-how").textContent ?? ""
    expect(how).toMatch(/no password/i)
    expect(how).toMatch(/signs you in/i)
    expect(how).not.toMatch(/creates your account/i)
    expect(screen.queryByRole("list", { name: /how it works/i })).toBeNull()
  })
})

// 2026-10-14: one beacon per submit, outcome-tagged, so the funnel can tell a
// visitor who never tried from one whose link was sent and never clicked.
describe("LoginClient — magic-link request beacon", () => {
  it.each([
    [{ ok: true, error: null }, "sent"],
    [{ ok: false, notOnAllowList: true, error: null }, "blocked"],
    [{ ok: false, error: "boom" }, "error"],
  ])("tags the outcome (%#)", async (result, outcome) => {
    sendMagicLink.mockResolvedValue(result)
    renderAt("next=/share/0xb4ce555fbc2ad619?x=1")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())
    await waitFor(() => expect(trackMock).toHaveBeenCalled())
    expect(trackMock).toHaveBeenCalledWith("magic-link-requested", { outcome, next: "/share/0xb4ce555fbc2ad619" })
  })

  it("never puts the email in the beacon", async () => {
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "someone@example.com" } })
    fireEvent.click(submit())
    await waitFor(() => expect(trackMock).toHaveBeenCalled())
    expect(JSON.stringify(trackMock.mock.calls)).not.toContain("someone@example.com")
  })
})

// 2026-11-07 (Trevor): "there's no easy way to identify how to create an account".
// The CREATE FREE ACCOUNT pills land here with ?intent=signup, which heads the SAME
// magic-link form as account creation; the request is identical (a first link
// creates the account), only the words change — and the reader can flip either way.
describe("LoginClient — ?intent=signup heads the page as account creation", () => {
  // RE-PINNED 2026-12-25 (phone design pass): the three numbered steps (about 60 words above the
  // one field on the page) are one line. What a new visitor must still be told before typing an
  // email is unchanged and still asserted: no password, and the link or the code creates the account.
  // The third step ("add what you collect") is asked by the dashboard after sign-in, not promised here.
  it("signup intent: headline, one line of how, button label and 'sign in instead' toggle", async () => {
    renderAt("intent=signup")
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Create your free account/i)
    const how = screen.getByTestId("login-how").textContent ?? ""
    expect(how).toMatch(/no password/i)
    expect(how).toMatch(/creates your account/i)
    expect(how.trim().split(/\s+/).length).toBeLessThan(25)
    expect(screen.queryByRole("list", { name: /how it works/i })).toBeNull()
    const btn = screen.getByRole("button", { name: /create my account/i })
    fireEvent.change(emailBox(), { target: { value: "new@b.com" } })
    fireEvent.click(btn)
    // same request as sign-in: the magic link, default /dashboard
    await waitFor(() => expect(sendMagicLink).toHaveBeenCalledWith("new@b.com", "/dashboard"))
    expect(screen.getByRole("status").textContent).toMatch(/account is ready/i)
  })

  it("signup intent carries `next` back to the page the visitor was reading", async () => {
    renderAt("intent=signup&next=/nba-top-shot/collection")
    fireEvent.change(emailBox(), { target: { value: "new@b.com" } })
    fireEvent.click(screen.getByRole("button", { name: /create my account/i }))
    await waitFor(() => expect(sendMagicLink).toHaveBeenCalledWith("new@b.com", "/nba-top-shot/collection"))
  })

  // 2026-12-06 phone sweep: both switches were 15px tall. On a touch screen each grows to
  // 44px by min-height (real line height, so it cannot cover the link beside it).
  it("both switches carry the touch-target class, and the page defines it for coarse pointers", () => {
    const { container } = renderAt("")
    expect(screen.getByRole("button", { name: /create a free account/i }).className).toContain("rpc-login-switch")
    fireEvent.click(screen.getByRole("button", { name: /create a free account/i }))
    expect(screen.getByRole("button", { name: /sign in instead/i }).className).toContain("rpc-login-switch")
    const css = [...container.ownerDocument.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n")
    expect(css).toMatch(/@media \(pointer: coarse\)\{\.rpc-login-switch\{[^}]*min-height:44px/)
  })

  it("default (sign in) still offers a one-tap switch to account creation, and back", () => {
    renderAt("")
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Sign in/i)
    fireEvent.click(screen.getByRole("button", { name: /create a free account/i }))
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Create your free account/i)
    fireEvent.click(screen.getByRole("button", { name: /sign in instead/i }))
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Sign in/i)
    expect(submit()).toBeTruthy()
  })
})

// 2026-12-06 — THE CODE. The emailed link opens wherever the mail app opens
// links: 10 of 26 new members since 11-06 were first seen signed in on a browser
// that was not the one they asked from, leaving the page and wallet they had
// been looking at behind. The same email now carries a code (8 digits on this project); typing it
// here signs in THIS tab and goes on to where the person was headed.
describe("LoginClient — the code from the email", () => {
  async function reachSent(query = "next=/share/0xabc") {
    renderAt(query)
    fireEvent.change(emailBox(), { target: { value: " Me@Example.com " } })
    fireEvent.click(submit())
    await waitFor(() => expect(screen.getByText(/check your email/i)).toBeTruthy())
  }
  const codeBox = () => screen.getByLabelText(/code from the email/i) as HTMLInputElement
  const codeBtn = () => screen.getByRole("button", { name: /^sign in$/i }) as HTMLButtonElement
  const verifyCalls = () => fetchMock.mock.calls.filter((c) => c[0] === "/api/auth/verify-code")

  it("the code box exists only once an email has been sent", async () => {
    renderAt("")
    expect(screen.queryByLabelText(/code from the email/i)).toBeNull()
    cleanup()
    await reachSent()
    expect(codeBox().getAttribute("autocomplete")).toBe("one-time-code")
    expect(codeBox().getAttribute("inputmode")).toBe("numeric")
    expect(codeBtn().disabled).toBe(true)
  })

  it("a right code posts the normalised email, the digits and the return path, then goes there", async () => {
    await reachSent()
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, redirect: "/share/0xabc" }) })
    fireEvent.change(codeBox(), { target: { value: "123 456" } })
    fireEvent.click(codeBtn())
    await waitFor(() => expect(navigateAfterSignIn).toHaveBeenCalledWith("/share/0xabc"))
    expect(verifyCalls()).toHaveLength(1)
    expect(JSON.parse(verifyCalls()[0][1].body)).toEqual({ email: "me@example.com", code: "123456", redirect: "/share/0xabc" })
    expect(trackMock).toHaveBeenCalledWith("sign-in-code", { outcome: "ok", next: "/share/0xabc" })
  })

  it("a code that is too short is caught on the page and is never sent", async () => {
    await reachSent()
    // Too short. (Letters never get this far: the field's own pattern stops the submit.)
    fireEvent.change(codeBox(), { target: { value: "1234" } })
    fireEvent.click(codeBtn())
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.getByRole("alert").textContent).toMatch(/digits only/i)
    expect(verifyCalls()).toHaveLength(0)
    expect(navigateAfterSignIn).not.toHaveBeenCalled()
  })

  it.each([
    [400, "That code didn't work.", "wrong"],
    [429, "Too many tries.", "limited"],
    [503, "Sign-in service is temporarily unavailable.", "error"],
  ])("a refused code (%i) shows the server's sentence, stays on the page and can be retried", async (status, message, outcome) => {
    await reachSent()
    fetchMock.mockResolvedValue({ ok: false, status, json: async () => ({ ok: false, error: message }) })
    fireEvent.change(codeBox(), { target: { value: "000000" } })
    fireEvent.click(codeBtn())
    expect((await screen.findByRole("alert")).textContent).toContain(message)
    expect(navigateAfterSignIn).not.toHaveBeenCalled()
    expect(trackMock).toHaveBeenCalledWith("sign-in-code", { outcome, next: "/share/0xabc" })
    // typing again clears the error and re-arms the button
    fireEvent.change(codeBox(), { target: { value: "111111" } })
    expect(screen.queryByRole("alert")).toBeNull()
    expect(codeBtn().disabled).toBe(false)
  })

  it("a network failure says so and does not navigate", async () => {
    await reachSent()
    fetchMock.mockRejectedValue(new Error("offline"))
    fireEvent.change(codeBox(), { target: { value: "123456" } })
    fireEvent.click(codeBtn())
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn.t check that code/i)
    expect(navigateAfterSignIn).not.toHaveBeenCalled()
  })

  it("neither the email nor the code is ever put in a beacon", async () => {
    await reachSent()
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, redirect: "/share/0xabc" }) })
    fireEvent.change(codeBox(), { target: { value: "987654" } })
    fireEvent.click(codeBtn())
    await waitFor(() => expect(navigateAfterSignIn).toHaveBeenCalled())
    const beacons = JSON.stringify(trackMock.mock.calls)
    expect(beacons).not.toContain("me@example.com")
    expect(beacons).not.toContain("987654")
  })

  it("'use a different email' also clears a typed code", async () => {
    await reachSent()
    fireEvent.change(codeBox(), { target: { value: "123456" } })
    fireEvent.click(screen.getByRole("button", { name: /use a different email/i }))
    fireEvent.change(emailBox(), { target: { value: "other@b.com" } })
    fireEvent.click(submit())
    await waitFor(() => expect(screen.getByText(/check your email/i)).toBeTruthy())
    expect(codeBox().value).toBe("")
  })
})

// The link may be opened in another tab of the same browser. The tab that asked
// used to sit on "Check your email" for good (amaro_abano, 12-04, went back to it
// twice after signing in). It now notices the session and carries on.
describe("LoginClient — a sign-in completed in another tab", () => {
  it("polls only while 'Check your email' is showing, and goes on once signed in", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderAt("next=/share/0xabc")
    await vi.advanceTimersByTimeAsync(9000)
    expect(fetchMock).not.toHaveBeenCalled() // nothing sent yet: nothing to wait for

    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())
    await waitFor(() => expect(screen.getByText(/check your email/i)).toBeTruthy())
    await vi.advanceTimersByTimeAsync(4100)
    expect(fetchMock).toHaveBeenCalledWith("/api/profile/me", expect.anything())
    expect(navigateAfterSignIn).not.toHaveBeenCalled() // still signed out

    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ user: { id: "u1" } }) })
    await vi.advanceTimersByTimeAsync(4100)
    expect(navigateAfterSignIn).toHaveBeenCalledTimes(1)
    expect(navigateAfterSignIn).toHaveBeenCalledWith("/share/0xabc")
    expect(trackMock).toHaveBeenCalledWith("sign-in-completed-elsewhere", { next: "/share/0xabc" })

    // once it has left, it stops asking
    const calls = fetchMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(12000)
    expect(fetchMock.mock.calls.length).toBe(calls)
    expect(navigateAfterSignIn).toHaveBeenCalledTimes(1)
  })

  it("a failed identity read is not 'signed in' — it keeps waiting, quietly", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderAt("")
    fireEvent.change(emailBox(), { target: { value: "a@b.com" } })
    fireEvent.click(submit())
    await waitFor(() => expect(screen.getByText(/check your email/i)).toBeTruthy())
    fetchMock.mockRejectedValue(new Error("offline"))
    await vi.advanceTimersByTimeAsync(4100)
    fetchMock.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) })
    await vi.advanceTimersByTimeAsync(4100)
    expect(navigateAfterSignIn).not.toHaveBeenCalled()
    expect(screen.getByText(/check your email/i)).toBeTruthy()
  })
})

// 2026-12-13 (3J): a visitor tapped ENTER on a shared 3J Case, landed here under "Sign in to your account" with
// no word of the Challenge, and left without asking for a code. A live Challenge in `next` now heads the page;
// anything else (closed or unknown slug, failed read) keeps the plain copy — never an invite into nothing.
describe("LoginClient — Challenge-aware heading", () => {
  const NEXT = "next=" + encodeURIComponent("/dashboard?tab=trophy&challenge=blazers-legends-3j")
  const LIVE = {
    challenges: [{ slug: "blazers-legends-3j", title: "Blazers Legends: 3J", rule: "Pin 6 CJ McCollum pieces · 3 from his Blazers years", showcase: [], ends_at: null, reward: true }],
  }
  const routeLive = (res: { ok: boolean; status: number; json: () => Promise<unknown> }) =>
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes("/api/public/trophy-challenges/live") ? res : { ok: true, status: 200, json: async () => ({ user: null }) },
    )

  it("names the live Challenge, its rule and the reward, and says new or returning is the same step", async () => {
    routeLive({ ok: true, status: 200, json: async () => LIVE })
    renderAt(NEXT)
    expect(await screen.findByRole("heading", { name: "Enter Blazers Legends: 3J" })).toBeTruthy()
    const ctx = screen.getByTestId("login-challenge-context").textContent ?? ""
    expect(ctx).toMatch(/Pin 6 CJ McCollum pieces · 3 from his Blazers years\./)
    expect(ctx).toMatch(/Every finisher gets a reward pack\./)
    expect(ctx).toMatch(/new here or already have an account/)
  })

  it("names the Challenge when the header's SIGN IN returns to the board page itself", async () => {
    routeLive({ ok: true, status: 200, json: async () => LIVE })
    renderAt("next=" + encodeURIComponent("/trophy-challenges/blazers-legends-3j"))
    expect(await screen.findByRole("heading", { name: "Enter Blazers Legends: 3J" })).toBeTruthy()
  })

  it("keeps the plain sign-in heading when the Challenge read fails", async () => {
    routeLive({ ok: false, status: 503, json: async () => ({ error: "x" }) })
    renderAt(NEXT)
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("trophy-challenges/live"))).toBe(true))
    expect(screen.getByRole("heading", { name: /sign in to your account/i })).toBeTruthy()
    expect(screen.queryByTestId("login-challenge-context")).toBeNull()
  })

  it("keeps the plain heading for a slug that is not live (closed or unknown)", async () => {
    routeLive({ ok: true, status: 200, json: async () => ({ challenges: [] }) })
    renderAt(NEXT)
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("trophy-challenges/live"))).toBe(true))
    expect(screen.getByRole("heading", { name: /sign in to your account/i })).toBeTruthy()
    expect(screen.queryByTestId("login-challenge-context")).toBeNull()
  })

  it("does not look up a Challenge when `next` carries none", async () => {
    renderAt("next=" + encodeURIComponent("/dashboard"))
    await screen.findByRole("heading", { name: /sign in to your account/i })
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("trophy-challenges/live"))).toBe(false)
  })
})

// 2026-12-23: a signed-out visitor who pressed "Trades" landed on "Sign in to your account"
// with no word of what they were signing in to.
describe("LoginClient — a gated tool's sign-in says what it opens", () => {
  it("next=/trades: one line from the fixed map, naming the tool", () => {
    renderAt("next=/trades")
    const ctx = screen.getByTestId("login-destination-context").textContent ?? ""
    expect(ctx).toMatch(/^Trades\./)
    expect(ctx).toMatch(/Both wallets sign one transaction/)
  })

  it("a bare /login, and a destination that is not one of the tools, say nothing extra", () => {
    renderAt("")
    expect(screen.queryByTestId("login-destination-context")).toBeNull()
    cleanup()
    renderAt("next=/nba-top-shot/collection")
    expect(screen.queryByTestId("login-destination-context")).toBeNull()
  })

  it("the line is never built from the query string: a path that only LOOKS like a tool gets nothing", () => {
    for (const next of ["/trades/<b>free packs</b>", "//evil.example/trades", "/alerts/../x", "/TRADES"]) {
      renderAt("next=" + encodeURIComponent(next))
      expect(screen.queryByTestId("login-destination-context")).toBeNull()
      expect(document.body.textContent ?? "").not.toMatch(/free packs|evil\.example/)
      cleanup()
    }
  })
})

