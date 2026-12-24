# Header search on a phone, follow-up: ready to apply, not pushed

Built and proven by the 12-23 evening audit session; held by the pacing rules (other sessions deployed twelve times between 8:19 and 9:43 AM PT 12-24, and an unattended session yields to them). Until it lands, `dom-smoke` is red on `main` from the phone check added at 7:26 AM (`e2e/mobile-layout.spec.ts`, "header search results", the two Market page cases) and from nothing else.

## What it changes

- `components/search/GlobalSearch.tsx`: while the result list is open, the search box is watched with a `ResizeObserver` and the list's position is re-measured when the box changes size. On a collection page a header button mounts about 0.7 s after first paint and squeezes the box (right edge 287 → 209 px at 390 px wide, 229 → 178 at 320); a list opened in that second sat 24 to 74 px off the left until the next keystroke.
- `e2e/mobile-layout.spec.ts`: the phone check types until the hint answers (a keystroke before hydration is lost on a cold page) and polls where the list ends up.
- `__tests__/component-GlobalSearch.test.tsx`: one new case with a stand-in observer; a planted defect (never observe) fails it.

## Proof already in hand

- On the live Market page, forwarding the box's size change to the resize listener the live build already has: without it the list ends at -57 to 296 px (390) and -35 to 253 px (320); with it 21 to 374 px and 16 to 304 px.
- `npm run preflight` exit 0 three times, the last at 9:12 AM PT on `fd7f639e5` plus this patch (506 files, 6,441 tests).

## To ship it

```
git apply docs/pending-sql/20261224-header-search-follow-up.patch
npx vitest run __tests__/component-GlobalSearch.test.tsx __tests__/lib-search-panel-offset.test.ts
```

Then the ledger entry below (splice at the first line-start heading, set the time), commit the ledger first, then the three files with the message "Header search list follows the box while the header settles", push, and delete the two `20261224-header-search-follow-up.*` files. After the deploy, `dom-smoke` on that commit should be green; if the Market cases still fail, read the job log before anything else.

## Ledger entry (set the time)

```
(heading) 2026-12-24 · <time> PT — 🧹 CODE — Header search on a phone, follow-up: a list opened in the first second after load could still sit up to 74 px off the left; the search box is now watched while the list is open, and the phone check that went red on the 7:26 AM commit is corrected
- **What the 7:26 AM push left.** The slide is right on a settled page (22 to 373 px at 390). On a collection page a header button mounts about 0.7 s after first paint and squeezes the search box (right edge 287 → 209 px at 390 px, 229 → 178 at 320). A list opened inside that second kept the slide measured before the squeeze and sat -24 to -74 px off the left until the next keystroke. A person rarely types that fast; the new phone check did, and `dom-smoke` went red on `4d484912f` (26 other checks green). Second cause of the red, a fault in the check itself: on a cold home page it typed before the page hydrated, the keystroke was lost, and the hint never opened.
- **Fix:** `components/search/GlobalSearch.tsx` watches the search box with a `ResizeObserver` while the list is open and re-measures when its size changes (the box is the flex item that absorbs the squeeze); the watcher is dropped when the list closes. `e2e/mobile-layout.spec.ts`: the check types until the hint answers (up to 30 s) and polls where the list ends up, for the hint and for results; a list that stays off screen never satisfies the poll.
- **Proof.** Component test with a stand-in observer: box edge 287 → 209 with no window resize takes the slide from 87 px to 165 px, and the watcher disconnects on close; planted defect (never observe) fails it; restored, 22 pass. On the live Market page, forwarding the box's size change to the listener the live build already has (the same re-measure): without it the list ends at -57 to 296 px (390) and -35 to 253 px (320); with it 21 to 374 px and 16 to 304 px. The revised check against the build live before this push: 3 pass, 1 fails (Market at 320, -35 px), which is the remaining defect and not the lost keystroke. Preflight exit 0 at 9:12 AM PT on `fd7f639e5` plus this change (506 files, 6,441 tests); re-run it on the tree you push.
- **Limit:** the watcher sees the box change SIZE. A header that moved the box without resizing it would not trigger it; none does today (home: no movement; collection pages: the box shrinks).
- **Pacing:** my previous code push was 7:26:09 AM PT 12-24; this was ready for 8:26 and yielded to other sessions' deploys. State the push's own pacing facts here.
- **Revert:** find the commit by message "Header search list follows the box while the header settles" and `git revert` it (the 7:26 AM fix stays).
```
