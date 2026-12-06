// __tests__/strip-comments-constrained-type-parameter.test.ts
//
// 2026-12-06: `const named = <T extends { editionId: string }>(r: T) => …` in a plain .ts file
// (lib/ufc-aptos-supply-boards.ts) was read as a JSX element, because the type-parameter scan bailed out on the
// `{` inside the constraint. The rest of the file was then JSX text: every comment after it reached the guards
// as source and no guard could see the code. The BAN-AT-ZERO census caught it; this pins the shape itself.

import { describe, expect, it } from "vitest"
import { stripCommentsWithState } from "../scripts/lib/strip-comments.mjs"

describe("a constrained generic arrow is a type parameter list, not JSX", () => {
  it("an object-type constraint", () => {
    const src = "const named = <T extends { editionId: string }>(r: T) => r\n// a comment\nconst x = 1\n"
    const r = stripCommentsWithState(src)
    expect({ endState: r.endState, tplDepth: r.tplDepth }).toEqual({ endState: "code", tplDepth: 0 })
    expect(r.code).not.toContain("a comment")
    expect(r.code).toContain("const x = 1")
  })
  it("a nested generic and a default in the constraint", () => {
    const src = "const f = <T extends Record<string, { a: number }> = {}>(v: T) => v\n// gone\n"
    const r = stripCommentsWithState(src)
    expect(r.endState).toBe("code")
    expect(r.code).not.toContain("gone")
  })
  it("real JSX is still JSX: an apostrophe in its text is prose, and a comment after it is stripped", () => {
    const src = "const s = <Trans extends={x}>we'll go</Trans>\n// STRIPPED\nconst t = 'x'\n"
    const r = stripCommentsWithState(src)
    expect(r.endState).toBe("code")
    expect(r.code).not.toContain("STRIPPED")
  })
})
