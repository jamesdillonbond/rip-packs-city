/**
 * PSA cert lookup (2026-12-22) — the free PSA Public API, one cert at a time.
 *   GET https://api.psacard.com/publicapi/cert/GetByCertNumber/{cert}   Authorization: bearer <PSA_API_TOKEN>
 *
 * Field names are PSA's published schema (api.psacard.com/publicapi/swagger.json, PublicPSACert, read 2026-12-24):
 * CertNumber, CardGrade, GradeDescription, Year, Brand, Subject, CardNumber, Category, Variety. Free accounts get 100
 * calls a day. The read still FAILS CLOSED: if the body does not carry a cert number equal to the one asked for and a
 * grade, the answer is "unreadable" and the caller saves nothing. A cert we could not read is never shown as verified.
 *
 * Documented envelope (psacard.com/publicapi/documentation):
 *   IsValidRequest:false, ServerMessage "Invalid CertNo"   → invalid
 *   IsValidRequest:true,  ServerMessage "No data found"    → not_found
 *   HTTP 204 (no cert) → invalid · HTTP 401/403/500 "usually invalid credentials" → auth
 *
 * What a verified cert proves: PSA graded THIS card at THIS grade. Not who holds the slab now.
 */

export type PsaCert = {
  certNumber: string
  grade: string // PSA's label text, e.g. "GEM MT 10"
  year: string | null
  brand: string | null // PSA's "Brand/Title" — the set, as PSA names it
  subject: string | null
  cardNumber: string | null
  category: string | null
  variety: string | null
}

export type PsaLookup =
  | { ok: true; cert: PsaCert }
  | { ok: false; reason: "invalid" | "not_found" | "auth" | "unavailable" | "unreadable" | "not_configured" }

export const PSA_CERT_RE = /^[0-9]{6,12}$/

/** Digits only (people paste "PSA 12345678" or "#12 345 678"); null when it can't be a PSA cert number. */
export function normalizeCertNumber(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const d = raw.replace(/[^0-9]/g, "")
  return PSA_CERT_RE.test(d) ? d : null
}

const str = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) return String(v)
  if (typeof v !== "string") return null
  const t = v.trim()
  return t ? t : null
}

/** Read a GetByCertNumber body. Exported for tests; `asked` is the normalized cert number we requested. */
export function readPsaBody(body: unknown, asked: string): PsaLookup {
  if (!body || typeof body !== "object") return { ok: false, reason: "unreadable" }
  const b = body as Record<string, unknown>
  const msg = (str(b.ServerMessage) ?? "").toLowerCase()
  if (b.IsValidRequest === false) return { ok: false, reason: "invalid" }
  if (msg.includes("no data")) return { ok: false, reason: "not_found" }
  const rec = (b.PSACert && typeof b.PSACert === "object" ? b.PSACert : null) as Record<string, unknown> | null
  if (!rec) return { ok: false, reason: "unreadable" }
  const certNumber = (str(rec.CertNumber) ?? "").replace(/[^0-9]/g, "")
  const grade = str(rec.CardGrade) ?? str(rec.GradeDescription)
  // The record must be the cert we asked for and must carry a grade — otherwise we cannot claim anything was verified.
  if (certNumber !== asked || !grade) return { ok: false, reason: "unreadable" }
  return {
    ok: true,
    cert: {
      certNumber,
      grade,
      year: str(rec.Year),
      brand: str(rec.Brand),
      subject: str(rec.Subject),
      cardNumber: str(rec.CardNumber),
      category: str(rec.Category),
      variety: str(rec.Variety),
    },
  }
}

export async function lookupPsaCert(
  certNumber: string,
  opts: { token?: string | null; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<PsaLookup> {
  const token = opts.token ?? process.env.PSA_API_TOKEN ?? null
  if (!token) return { ok: false, reason: "not_configured" }
  if (!PSA_CERT_RE.test(certNumber)) return { ok: false, reason: "invalid" }
  const f = opts.fetchImpl ?? fetch
  let res: Response
  try {
    res = await f(`https://api.psacard.com/publicapi/cert/GetByCertNumber/${certNumber}`, {
      headers: { Authorization: `bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8_000),
    })
  } catch {
    return { ok: false, reason: "unavailable" }
  }
  if (res.status === 204) return { ok: false, reason: "invalid" }
  if (res.status === 401 || res.status === 403 || res.status === 500) return { ok: false, reason: "auth" }
  if (!res.ok) return { ok: false, reason: "unavailable" }
  let body: unknown
  try {
    body = await res.json()
  } catch {
    return { ok: false, reason: "unreadable" }
  }
  return readPsaBody(body, certNumber)
}

/** User-facing copy for each failure. None of these says the slab is fake — only what PSA's answer was. */
export const PSA_FAILURE_COPY: Record<Exclude<PsaLookup, { ok: true }>["reason"], { status: number; error: string }> = {
  invalid: { status: 400, error: "PSA says that isn't a valid cert number. Check the number on the slab's label." },
  not_found: { status: 404, error: "PSA has no record of that cert number. Check the number on the slab's label." },
  auth: { status: 503, error: "Slab checks are unavailable right now." },
  unavailable: { status: 503, error: "Couldn't reach PSA. Try again in a little while." },
  unreadable: { status: 502, error: "PSA answered, but not in a form we could read, so nothing was saved. Try again later." },
  not_configured: { status: 503, error: "Slab checks aren't switched on yet." },
}

/**
 * Cert numbers read off a slab label by on-device OCR (2026-12-22). PSA labels print the cert as a plain run of
 * digits (8–9 today, older slabs 7). OCR swaps look-alikes inside a run (O→0, I/l→1, S→5, B→8, Z→2), so a token is
 * repaired only when it is mostly digits already. Returns unique candidates, 8–9 digit runs first, else in reading
 * order; a run of 4 (a year) or 1–3 (a grade) is never a candidate.
 */
export function certCandidates(text: string): string[] {
  const out: string[] = []
  for (const tok of text.split(/[^0-9A-Za-z]+/)) {
    if (tok.length < 7 || tok.length > 12) continue
    const digits = (tok.match(/[0-9]/g) ?? []).length
    if (digits < tok.length - 2) continue
    const fixed = tok.replace(/[Oo]/g, "0").replace(/[Il|]/g, "1").replace(/[Ss]/g, "5").replace(/B/g, "8").replace(/[Zz]/g, "2")
    if (!/^[0-9]{7,12}$/.test(fixed) || out.includes(fixed)) continue
    out.push(fixed)
  }
  const pref = (s: string) => (s.length === 8 || s.length === 9 ? 0 : 1)
  return out.map((s, i) => ({ s, i })).sort((a, b) => pref(a.s) - pref(b.s) || a.i - b.i).map((x) => x.s)
}
