import { describe, it, expect } from "vitest"
import { errorKeepingCode } from "@/lib/error-keeping-code"
import { safeApiError, statusForSafeError } from "@/lib/api-error"
import { fetchMarketPulse } from "@/lib/market-pulse-board"

// lib/error-keeping-code.ts (2026-12-26). `throw new Error(error.message)` copies a
// failed read's text and drops its code; lib/api-error.ts classifies by the code.

describe("errorKeepingCode", () => {
  it("carries a plain read error's message AND its code on a real Error", () => {
    const e = errorKeepingCode({ message: "the database system is starting up", code: "57P03", details: null, hint: null })
    expect(e).toBeInstanceOf(Error)
    expect(e.message).toBe("the database system is starting up")
    expect(e.code).toBe("57P03")
  })

  it("is classified the way the original object would be, where the bare copy is not", () => {
    for (const source of [
      { message: "the database system is starting up", code: "57P03" },
      { message: "terminating connection due to administrator command", code: "57P01" },
      { message: 'relation "public.some_board" does not exist', code: "42P01" },
      { message: "function public.some_rpc() does not exist", code: "42883" },
    ]) {
      const whole = safeApiError(source)
      const kept = safeApiError(errorKeepingCode(source))
      const copied = safeApiError(new Error(source.message))
      expect(kept, source.code).toEqual(whole)
      expect(statusForSafeError(kept), source.code).toBe(503)
      // The control: without the code these are a non-retryable 500, which is the
      // answer the copy produced and the reason this helper exists.
      expect(copied.code, source.code).toBe("internal")
      expect(statusForSafeError(copied), source.code).toBe(500)
    }
  })

  it("returns an Error as it is: class, code and identity intact", () => {
    class ReadBoundError extends Error {
      code = "RPC_READ_TIMEOUT"
    }
    const original = new ReadBoundError("read exceeded its bound")
    const e = errorKeepingCode(original)
    expect(e).toBe(original)
    expect(e).toBeInstanceOf(ReadBoundError)
    expect(e.code).toBe("RPC_READ_TIMEOUT")
  })

  it("uses the fallback when there is no message, and invents no code", () => {
    for (const source of [null, undefined, {}, { message: "" }, { message: 42 }, "a string", 7, new Error("")]) {
      const e = errorKeepingCode(source, "big nights read failed")
      expect(e).toBeInstanceOf(Error)
      expect(e.message).toBe("big nights read failed")
      expect("code" in e).toBe(false)
    }
    expect(errorKeepingCode(null).message).toBe("read failed")
  })

  it("keeps the code when the message is missing, and ignores a code that is not a string", () => {
    expect(errorKeepingCode({ code: "57014" }, "x").code).toBe("57014")
    expect("code" in errorKeepingCode({ message: "m", code: 500 })).toBe(false)
    expect("code" in errorKeepingCode({ message: "m", code: "" })).toBe(false)
  })

  it("adds nothing that would publish detail: only message and code", () => {
    const e = errorKeepingCode({ message: "m", code: "42P01", details: "internal detail", hint: "internal hint" })
    expect(Object.keys(e)).toEqual(["code"])
    expect(JSON.stringify(e)).toBe('{"code":"42P01"}')
  })
})

describe("a board reader that used the bare copy now throws the code with it", () => {
  it("fetchMarketPulse rejects with an Error a route classifies as retryable", async () => {
    const supabase = { rpc: async () => ({ data: null, error: { message: "the database system is starting up", code: "57P03" } }) }
    const err = await fetchMarketPulse(supabase).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(Error)
    expect((err as Error & { code?: string }).code).toBe("57P03")
    expect(safeApiError(err).code).toBe("timeout")
  })
})
