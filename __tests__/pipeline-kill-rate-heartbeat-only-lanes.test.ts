import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { HEARTBEAT_ONLY_BY_DESIGN, splitUnverified, correlateRuns } from '@/lib/pipeline/kill-rate'

// 2026-12-02: `npm run pipelines:kills` printed `gha-schedule` under "Any OTHER
// name here needs the sentinel silence/zero-yield arms" on every run. It is the
// repo-wide scheduler heartbeat (`gha-schedule-heartbeat`), heartbeat-only by
// design. The report now names by-design lanes apart from unexplained ones.

const WORKFLOWS = resolve(__dirname, '..', '.github', 'workflows')
const workflowText = readdirSync(WORKFLOWS)
  .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
  .map((f) => readFileSync(join(WORKFLOWS, f), 'utf8'))

describe('HEARTBEAT_ONLY_BY_DESIGN', () => {
  it('inspects a non-empty set of workflows', () => {
    expect(workflowText.length).toBeGreaterThan(10)
  })

  it.each(Object.keys(HEARTBEAT_ONLY_BY_DESIGN))(
    '%s still has a <name>-heartbeat writer under .github/workflows (a retired probe must leave the list)',
    (name) => {
      const writers = workflowText.filter((t) => t.includes(`${name}-heartbeat`))
      expect(writers.length).toBeGreaterThan(0)
    },
  )
})

describe('splitUnverified', () => {
  const rec = (pipeline: string, verdict = 'unverified') => ({ pipeline, verdict, ticks: 3 })

  it('puts a by-design lane in byDesign and an unknown unverified lane in unexplained', () => {
    const { byDesign, unexplained } = splitUnverified([
      rec('gha-schedule'),
      rec('dead-lane-backstop'),
      rec('mystery-lane'),
      rec('healthy-lane', 'healthy'),
    ])
    expect(byDesign.map((r) => r.pipeline).sort()).toEqual(['dead-lane-backstop', 'gha-schedule'])
    expect(unexplained.map((r) => r.pipeline)).toEqual(['mystery-lane'])
  })

  it('never excuses a non-unverified record, even for a by-design name', () => {
    const { byDesign, unexplained } = splitUnverified([rec('gha-schedule', 'failing')])
    expect(byDesign).toEqual([])
    expect(unexplained).toEqual([])
  })

  it('does not treat an inherited object key as by design', () => {
    const { byDesign, unexplained } = splitUnverified([rec('toString')])
    expect(byDesign).toEqual([])
    expect(unexplained.map((r) => r.pipeline)).toEqual(['toString'])
  })
})

describe('the verdict stays data-discriminated — the name list only words the report', () => {
  const beats = ['2026-12-02T13:00:07Z', '2026-12-02T14:00:11Z', '2026-12-02T15:00:04Z'].map((t) => ({
    pipeline: 'gha-schedule-heartbeat',
    started_at: t,
  }))

  it('the real shape (heartbeats only) reads unverified and lands in byDesign', () => {
    const records = correlateRuns(beats)
    expect(records.map((r) => [r.pipeline, r.verdict])).toEqual([['gha-schedule', 'unverified']])
    expect(splitUnverified(records).byDesign.map((r) => r.pipeline)).toEqual(['gha-schedule'])
  })

  it('NEGATIVE CONTROL: one terminal row proves a writer — a by-design name then reads failing, not excused', () => {
    const records = correlateRuns([...beats, { pipeline: 'gha-schedule', started_at: '2026-12-02T13:30:00Z' }])
    expect(records.map((r) => r.verdict)).toEqual(['failing'])
    const { byDesign, unexplained } = splitUnverified(records)
    expect(byDesign).toEqual([])
    expect(unexplained).toEqual([])
  })
})
