import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-12-24: on thirteen Insights boards the selected filter chip was shown by
// colour only. Twenty-two chip groups toggled a class or an inline colour on
// the chosen value and put no state on the button, so a screen reader heard
// "LEGENDARY, button" for the chosen tier and for every other one. The boards
// that already carried a state do it two ways, both valid: role="tab" with
// aria-selected inside a role="tablist", or aria-pressed on a plain toggle.
//
// Rule: under app/insights, a <button> whose look depends on a condition (an
// "-active" or "on" class chosen by a ternary, a pillStyle(...) call, a red
// border chosen by a ternary, or a FilterChip-style `active ?`) states that
// condition with aria-pressed, aria-selected, aria-current or aria-checked.
// A walk over the tree, banned at zero, so a new board cannot add a mute chip.

const ROOT = join(__dirname, "..")

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === "node_modules" || e.startsWith(".")) continue
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.tsx$/.test(e)) out.push(p)
  }
  return out
}

/** Every `<button …>` opening tag in the source, with its 1-based line. */
export function buttonOpeningTags(src: string): { tag: string; line: number }[] {
  const out: { tag: string; line: number }[] = []
  const re = /<button\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length
    let depth = 0
    for (; i < src.length; i++) {
      const c = src[i]
      if (c === "{") depth++
      else if (c === "}") depth--
      else if (c === ">" && depth === 0) break
    }
    out.push({ tag: src.slice(m.index, i + 1), line: src.slice(0, m.index).split("\n").length })
  }
  return out
}

const LOOK_DEPENDS_ON_A_CONDITION =
  /\?\s*"[^"]*-active"|\?\s*"on"\s*:|pillStyle\(|\?\s*"var\(--rpc-red|\bactive\s*\?/
const STATES_IT = /aria-(pressed|selected|current|checked)\s*=/

export function muteChips(src: string): number[] {
  return buttonOpeningTags(stripComments(src))
    .filter(({ tag }) => LOOK_DEPENDS_ON_A_CONDITION.test(tag) && !STATES_IT.test(tag))
    .map(({ line }) => line)
}

describe("an Insights filter chip states its selection, not only its colour", () => {
  it("catches a planted mute chip in each of the four shapes", () => {
    expect(muteChips('<button className={`rpc-x-pill ${tier === t ? "rpc-x-pill-active" : ""}`} onClick={() => setTier(t)}>')).toEqual([1])
    expect(muteChips('<button className={tab === t.k ? "on" : ""} onClick={() => setTab(t.k)}>')).toEqual([1])
    expect(muteChips("<button onClick={() => load(g)} style={pillStyle(group === g)}>")).toEqual([1])
    expect(muteChips('<button style={{ border: `1px solid ${win === w ? "var(--rpc-red)" : "var(--rpc-border)"}` }}>')).toEqual([1])
    expect(muteChips('<button style={{ color: active ? "#fff" : "var(--rpc-text-secondary)" }}>')).toEqual([1])
  })

  it("accepts each valid way of stating it, and ignores a button with no chosen state", () => {
    expect(muteChips('<button aria-pressed={tier === t} className={`p ${tier === t ? "p-active" : ""}`}>')).toEqual([])
    expect(muteChips('<button role="tab" aria-selected={c === x} className={`p ${c === x ? "p-active" : ""}`}>')).toEqual([])
    expect(muteChips('<button aria-current={on ? "page" : undefined} className={on ? "on" : ""}>')).toEqual([])
    // a "clear this filter" button: the word "active" is in a static class name
    expect(muteChips('<button type="button" className="rpc-sq-active-clear" onClick={() => clear()}>')).toEqual([])
    expect(muteChips('<button onClick={() => go(a > b ? 1 : 2)}>')).toEqual([])
  })

  it("reads an attribute that follows an arrow function (the > of => does not end the tag)", () => {
    const tags = buttonOpeningTags('<button onClick={() => setTier(t)} aria-pressed={tier === t}>x</button>')
    expect(tags).toHaveLength(1)
    expect(tags[0].tag).toContain("aria-pressed")
  })

  it("finds none under app/insights, and inspected the boards", () => {
    const files = walk(join(ROOT, "app", "insights"))
    let buttons = 0
    const bad: string[] = []
    for (const f of files) {
      const src = readFileSync(f, "utf8")
      buttons += buttonOpeningTags(stripComments(src)).length
      for (const line of muteChips(src)) bad.push(`${relative(ROOT, f)}:${line}`)
    }
    // not vacuous: the walk reached the boards and their buttons
    expect(files.length).toBeGreaterThan(60)
    expect(buttons).toBeGreaterThan(100)
    expect(bad, 'add aria-pressed={<the same condition>} (or role="tab" + aria-selected inside a tablist)').toEqual([])
  })
})
