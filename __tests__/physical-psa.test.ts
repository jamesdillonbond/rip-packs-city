import { describe, it, expect, vi } from "vitest"
import { certCandidates, lookupPsaCert, normalizeCertNumber, readPsaBody } from "@/lib/physical/psa"

// PSA cert lookup (2026-12-22). PSA does not publish the record's field names, so the reader FAILS CLOSED: only a body
// carrying the cert we asked for AND a grade is "verified". Everything else is a named failure the route turns into copy.

const ok = (rec: Record<string, unknown>) => ({ IsValidRequest: true, ServerMessage: "Request successful", PSACert: rec })

describe("normalizeCertNumber", () => {
  it("keeps the digits of a pasted cert; refuses what can't be one", () => {
    expect(normalizeCertNumber("PSA #84 704 893")).toBe("84704893")
    expect(normalizeCertNumber("123")).toBeNull()
    expect(normalizeCertNumber("1234567890123")).toBeNull()
    expect(normalizeCertNumber(84704893)).toBeNull()
  })
})

describe("readPsaBody", () => {
  it("reads a cert record", () => {
    const r = readPsaBody(ok({ CertNumber: "84704893", CardGrade: "GEM MT 10", Year: "1992", Brand: "U.S. PLAYING CARD ACES", Subject: "NOLAN RYAN", CardNumber: null, Category: "BASEBALL CARDS", Variety: "ACES-3 OF SPADES" }), "84704893")
    expect(r).toEqual({ ok: true, cert: { certNumber: "84704893", grade: "GEM MT 10", year: "1992", brand: "U.S. PLAYING CARD ACES", subject: "NOLAN RYAN", cardNumber: null, category: "BASEBALL CARDS", variety: "ACES-3 OF SPADES" } })
  })
  it("a numeric cert number and GradeDescription fallback still read", () => {
    const r = readPsaBody(ok({ CertNumber: 84704893, GradeDescription: "MINT 9" }), "84704893")
    expect(r.ok && r.cert.grade).toBe("MINT 9")
  })
  it("documented envelopes: invalid and no data", () => {
    expect(readPsaBody({ IsValidRequest: false, ServerMessage: "Invalid CertNo" }, "1")).toEqual({ ok: false, reason: "invalid" })
    expect(readPsaBody({ IsValidRequest: true, ServerMessage: "No data found" }, "12345678")).toEqual({ ok: false, reason: "not_found" })
  })
  it("fails closed: a different cert, no grade, or an unknown shape is never verified", () => {
    expect(readPsaBody(ok({ CertNumber: "11111111", CardGrade: "GEM MT 10" }), "84704893")).toEqual({ ok: false, reason: "unreadable" })
    expect(readPsaBody(ok({ CertNumber: "84704893" }), "84704893")).toEqual({ ok: false, reason: "unreadable" })
    expect(readPsaBody({ cert: { number: "84704893", grade: "10" } }, "84704893")).toEqual({ ok: false, reason: "unreadable" })
    expect(readPsaBody(null, "84704893")).toEqual({ ok: false, reason: "unreadable" })
  })
})

describe("lookupPsaCert", () => {
  const res = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status })
  it("no token → not_configured, and PSA is never called", async () => {
    const f = vi.fn()
    expect(await lookupPsaCert("84704893", { token: "", fetchImpl: f as unknown as typeof fetch })).toEqual({ ok: false, reason: "not_configured" })
    expect(f).not.toHaveBeenCalled()
  })
  it("sends the bearer token to the documented URL", async () => {
    const f = vi.fn(async () => res(200, ok({ CertNumber: "84704893", CardGrade: "GEM MT 10" })))
    const r = await lookupPsaCert("84704893", { token: "t0k", fetchImpl: f as unknown as typeof fetch })
    expect(r.ok).toBe(true)
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://api.psacard.com/publicapi/cert/GetByCertNumber/84704893")
    expect((init.headers as Record<string, string>).Authorization).toBe("bearer t0k")
  })
  it("maps statuses: 204 invalid, 401/500 auth, 429 unavailable, network error unavailable, non-JSON unreadable", async () => {
    const run = (r: Response | Error) => lookupPsaCert("84704893", { token: "t", fetchImpl: (async () => { if (r instanceof Error) throw r; return r }) as unknown as typeof fetch })
    expect((await run(res(204))).ok === false && (await run(res(204)) as { reason: string }).reason).toBe("invalid")
    expect(((await run(res(401))) as { reason: string }).reason).toBe("auth")
    expect(((await run(res(500))) as { reason: string }).reason).toBe("auth")
    expect(((await run(res(429))) as { reason: string }).reason).toBe("unavailable")
    expect(((await run(new Error("net"))) as { reason: string }).reason).toBe("unavailable")
    expect(((await run(new Response("<html>", { status: 200 }))) as { reason: string }).reason).toBe("unreadable")
  })
})

describe("certCandidates (slab label OCR)", () => {
  it("finds the cert on a PSA label and ignores the year and grade", () => {
    expect(certCandidates("2023 POKEMON SV PROMO #001 PIKACHU GEM MT 10 84704893")).toEqual(["84704893"])
  })
  it("repairs look-alikes inside a mostly-digit run", () => {
    expect(certCandidates("CERT 847O4B93")).toEqual(["84704893"])
    expect(certCandidates("12345I789")).toEqual(["123451789"])
  })
  it("prefers 8–9 digit runs, keeps others after, and drops duplicates", () => {
    expect(certCandidates("1234567 84704893 84704893")).toEqual(["84704893", "1234567"])
  })
  it("a word is never a cert, and nothing found is an empty list", () => {
    expect(certCandidates("PROFESSIONAL SPORTS AUTHENTICATOR")).toEqual([])
    expect(certCandidates("")).toEqual([])
  })
})
