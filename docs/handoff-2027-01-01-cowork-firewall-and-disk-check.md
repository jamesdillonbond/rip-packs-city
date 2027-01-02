# Handoff to Cowork: ShapBot limit, and one chart that settles the afternoon slowdowns (2027-01-01)

> **STATUS, 2027-01-02 9:46 AM PT. Items 1 and 3 are done. Only item 2, the disk chart, is left.**
>
> - **Item 1:** rule `rule_shap_bot_limit_JpLAJM` is live as **Deny**, not the rate limit below. Trevor left the choice to us on 01-01 after ShapBot turned out to use 19 addresses, nearly all under 60 requests a minute. Overnight it denied 12 of 12. Do not set it back to the table below.
> - **Item 3:** both pages seen working, 01-01 about 6:25 PM PT.
> - **Item 2, what to do.** Trevor signs in to Supabase in Chrome first; a session cannot do that for him. Then, read only:
>   1. Settings → Infrastructure: the lowest disk IO balance of the last seven days, and its chart.
>   2. Observability → Database → **Disk IO balance**: 01-01 from 11 AM to 6:30 PM PT, then the same hours of 12-30 and 12-31. 0 % means the allowance is used up.
>   3. Write the result in the ledger, and remove the 01-02 ShapBot and disk steer from `docs/overnight/focus.md`.
> - **Deadline.** The charts keep seven days: 12-30 is gone about 01-06, and 01-01 about 01-08. After that, read a newer slow afternoon instead.
> - **Read the section "What the slowdown investigation found" with this correction:** its "reads a second" are 8 KB blocks, not disk operations, so they do not show the disk over its 3,600 limit (ledger, 01-02).
> - **Do not** change compute size, disk size or provisioned IOPS.

**For:** a Cowork session with Trevor's Chrome, Trevor present. **From:** Claude Code cloud.
**Why it is handed off:** the cloud session's Vercel connection answers 404 on the firewall, it has no signed-in browser, and it loads no live pages. All times are PT. Production is `8a40cee13`; nothing here needs a code push.

⚠ This blocker is specific to that cloud session. Trevor's machine and Claude Code push normally via Git Credential Manager.

What you read on the live dashboards wins over this document.

## 1. Add one Vercel firewall rule that limits ShapBot

**Approval:** Trevor, about 6:00 PM PT 01-01, asked whether to limit ShapBot with a Vercel firewall rule: "Yes we should try to limit them". That covers ONE new rule for ShapBot. It replaces the 12-26 "no second rule unattended" steer for this rule only.

**What was measured.** User agent `Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ShapBot/0.1.0`, all from Google's network. 1,500 to 1,850 requests every five minutes until it stopped by itself at about 5:17 PM. From 3:45 to 4:00 PM it made 2,856 of about 3,550 Panini card requests.

**Steps.** Vercel → team → `rip-packs-city` → Firewall → add a custom rule:

| field | value |
|---|---|
| Name | `ShapBot limit` |
| If | User Agent · contains · `ShapBot` |
| Then | Rate Limit, fixed window, 60 requests per 60 seconds, key = IP address, over the limit → 429 |

1. Write down the rules already there first (one is "MFL page crawler - GTT Chrome 145", action Challenge). Do not edit, reorder or remove any of them.
2. Read the price shown for rate limiting. If it needs a plan upgrade or an add-on, stop and ask Trevor.
3. Publish. Record the rule's name and id.
4. Look at the Firewall traffic view for the last 24 hours, filtered to ShapBot, by client IP. How many addresses it uses was not readable from the cloud session. If it is many, a per-IP limit catches little: tell Trevor the count and ask before switching the action to Deny.

**Do not** add ExaSearchBot (about 120 requests a minute, still running while the database was back to normal), do not touch Google or Bing, and do not add a robots or code block instead.

**Verify:** the rule is listed as active. Its effect can only be read when ShapBot returns: its requests by response code in Vercel Observability should show 429s, and the five-minute count that reaches the site should fall. Until then report "published, not yet exercised".
**Revert:** turn the rule off, or delete it, on the same page.

## 2. Read the disk chart in Supabase

**Question:** did the database use up its disk burst allowance this afternoon? From SQL this is an inference (section below). The chart would prove or refute it.

**Steps, read only.** Supabase → project `bxcqstmqfzmuolpuynti` → Reports → Database (or the Observability section, if it moved). Find disk IOPS, disk throughput and, if shown, IO burst balance or "Disk IO budget". Read these windows:

- 01-01, 11:00 AM to 6:30 PM. The two bad spells were about 1:30 to 1:45 PM and 5:18 to 5:36 PM.
- 12-30 and 12-31, the same hours, as the quiet control.

**What decides it.** Balance at or near zero in the two spells, and not in the control hours: confirmed. Balance healthy throughout: the explanation is wrong, and say so plainly. Note the IOPS limit the page states; the repo says 3,600 for this size (`docs/reference/database.md`) and that was not re-read.
**Do not** change compute size, disk size or provisioned IOPS. That is spending, and Trevor's decision.

## 3. Look at two pages

The cloud session checks pages through the database and logs only. Open each in Chrome and read the page body, not the status code:

- `https://www.rippackscity.com/candy-mlb/packs`: the pack list is there. It rendered empty before the 4:40 PM fix (`20270102003939`); the scheduled browser test has not run since.
- Any Panini card page: price, last sale and related cards fill in. It changed in the 4:29 PM deploy (`8a40cee13`).

Two pages, one at a time. If either is broken, report it with a screenshot; do not fix it from there.

## What the slowdown investigation found

No single job starts them. The disk runs over its sustained limit for hours, and then whatever lands on top tips it.

- **Over the limit.** The repo's figure is 3,600 reads a second. The hours ending 1:09 to 5:09 PM averaged 3,738, 4,197, 3,648, 4,118 and 4,178. Of the days since 12-19, the two with the most hours over it (12-19 with 18, 12-21 with 16) were also the two worst for jobs that never started. It is not enough alone: 12-24 had 9 such hours and no cluster, 12-23 had 4 and one cluster.
- **What was extra.** 12:05 to 6:05 PM: 533 GB read from disk, against 453 and 441 GB in the same hours of 12-31 and 12-30. Roughly half of the extra was page reads of the kind the crawl makes. The largest single item was our own price-change job (`refresh_wmc_fmv_changed_sliced`), 25.9 GB against 8.2 and 10.1. It has had busier stretches (12-28 to 12-29 overnight) with no spell.
- **What sat on top.** 1:30 PM: a full cleanup of `panini_card_serials`, 1:29 to 1:46 PM. 5:30 PM: the 4:45 PM wallet wave, then a full cleanup of `wallet_moments_cache`, 5:22 to 5:33 PM. Reads slowed 3 to 4 minutes before each cleanup began, so the cleanups made it worse and did not start it. The wallet wave was the same size on 12-30 and 12-31 with no trouble.

**End state:** rule published with its id in the ledger, the chart read and the result written down, two pages seen. Log the rule in `docs/overnight/ledger.md` in the same turn.
