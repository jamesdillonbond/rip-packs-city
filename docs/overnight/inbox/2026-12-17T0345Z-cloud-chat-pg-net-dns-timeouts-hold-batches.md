# pg_net: about 1.4 % of all requests die in DNS, and each one holds its batch for its full timeout (12-16 evening)

Filed by a claude.ai cloud chat (Trevor on mobile, attended loosely) while shipping the Fast Break Atlas lane (ledger 2026-12-16 7:22 PM PT). Read-only measurement; nothing was changed for this item.

## 1. The rate (measured 12-16 ~7:40 PM PT, `net._http_response`, which keeps about 6 hours)

- **223 of 15,980** held responses are DNS timeouts: `timed_out = true` and `error_msg` reads `Timeout of N ms reached. Total time: N ms (DNS time: N ms, TCP/SSL handshake time: 0 …)`. 231 timed out in all, so nearly every pg_net timeout on this instance is a DNS timeout, not a slow upstream.
- By PT hour (DNS timeouts of responses): 1 PM 11 of 871 · 2 PM 20 of 2,169 · 3 PM 15 of 2,177 · 4 PM 36 of 2,486 · 5 PM 20 of 4,617 · 6 PM 78 of 2,222 (3.5 %) · 7 PM 43 of 1,438 (3.0 %, hour not complete).
- It is not one host. The Atlas market lane (`topshot_atlas_market_requests` joined on `request_id`, old host `api.production.atlas.dapperlabs.com`): 31 DNS timeouts of 1,777. The new Fast Break lane (`fast_break_atlas_requests`, host `nbatopshot.com`): 4 of 23, a small sample taken with two manual ticks stacked seconds apart.
- `net._http_response` does not store the URL, so other lanes can only be attributed through their own request tables.

## 2. Why it matters: the batch waits

- Seen directly once, 4:07 PM PT: a probe request timed out in DNS at 20 s. `max(id)` in `net._http_response` stayed on that batch (created 4:07:52 PM) while `net.http_request_queue` held 49 later requests; they all landed at 4:08:43 PM, after a second timeout in the next batch. So a DNS timeout delays every request queued behind it by up to that request's `timeout_milliseconds` (lanes here use 15 to 30 s).
- At 223 in about 6 hours, that is on the order of 35 an hour. Not measured: how much total delay this adds to the sales-verify and offer lanes, or whether the lanes' "no status" rows (50 of 6,728 on the market lane over 24 h) are these.
- Known history: #122 (09-18) was a total DNS loss on the instance. This is a partial rate on a healthy instance, and no doc or ledger entry mentions it.

## 3. Not established

- The cause. Candidates: the instance's resolver under load (the rate was highest in the 6 PM hour, after the 5 PM IO spell), or pg_net 0.20.0's resolver settings. No test was run.
- Whether a shorter `timeout_milliseconds` on high-volume lanes would cut the stall (a DNS timeout takes the whole timeout). That is the cheapest lever to test: one lane, before and after, on the queue-wait distribution.
- Whether it is new. `net._http_response` only reaches back 6 hours.

## 4. Suggested next step (not done)

Sample `count(*) filter (where error_msg like '%DNS time: %' and timed_out) / count(*)` from `net._http_response` hourly for a few days (a trust arm or a monitor line) before changing anything. If it stays above 1 %, ask Supabase support about the instance resolver, and try a 10 s timeout on the market lane.
