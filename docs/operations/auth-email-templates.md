# Supabase auth email templates — Rip Packs City

**Status (2026-09-02 evening PT): DONE, live.** Both sign-in templates are branded and link to our own domain. This file is the record of what is in the Supabase dashboard (Authentication → Emails → Templates), which is not in this repo.

**What was wrong.** The 2026-09-02 onboarding walkthrough read the real *first-time* signup email out of the Resend log: subject **"Confirm Your Signup"**, body *"Follow this link to confirm your user: Confirm your mail"* — Supabase's stock template — while `/login` had just promised a "magic link". The *Magic link or OTP* template (returning addresses) had already been branded earlier, with a link to `{{ .SiteURL }}/api/auth/callback?token_hash=…&type=magiclink`; only *Confirm signup* was stock. A brand-new address hits *Confirm signup* (because `signInWithOtp` runs with `shouldCreateUser: true`), so every campaign signup got the stock one.

**What is live now.**

| Template | Subject | Link |
|---|---|---|
| Confirm signup | `Sign in to Rip Packs City` | `{{ .SiteURL }}/api/auth/callback?token_hash={{ .TokenHash }}&type=signup` |
| Magic link or OTP | `Sign in to Rip Packs City` | `{{ .SiteURL }}/api/auth/callback?token_hash={{ .TokenHash }}&type=magiclink` |

The two bodies are byte-identical apart from `type=`: dark table layout, RPC logo, "Tap the button below to sign in. This link expires in 1 hour and can only be used once.", red "Sign in to RPC" button, the URL in plain text under it, the "didn't request this?" line, then (since 2026-11-10) a "Questions? Email rippackscity@gmail.com — replies to this message aren't received." line, footer with rippackscity.com · @rippackscity. `app/api/auth/callback/route.ts` accepts both `signup` and `magiclink` (`verifyOtp` with `token_hash`) and redirects to `/dashboard`.

**Verified 2026-09-02:** requested a link for a fresh `+tag` address on `/login` → Resend shows subject `Sign in to Rip Packs City`, branded HTML, link on `www.rippackscity.com/api/auth/callback?…&type=signup`; opening it signed the new account in and landed on `/dashboard` (`/api/profile/me` answered the new user).

**Not changed, on purpose.** *Change email / Reset password / Invite / Reauthentication* — not on the sign-in path; the product has no password and no invites. A custom auth domain is not needed: the link is already on our domain via the token-hash flow.

**If a template ever reverts** (the dashboard has a "Reset template" button): copy the *Magic link or OTP* body, replace `type=magiclink` with `type=signup`, paste into *Confirm signup*, set the subject above.

**Reply footer (2026-11-10).** Supabase sends these through Resend from an @rippackscity.com address, and the domain has no MX, so a reply bounces; the dashboard has no Reply-To field for auth email. Both templates therefore carry, right after the "by mistake." paragraph:

```html
<p style="margin:8px 0 0 0;font-size:12px;line-height:18px;color:#71717a;">Questions? Email <a href="mailto:rippackscity@gmail.com" style="color:#e55a4c;text-decoration:underline;">rippackscity@gmail.com</a> — replies to this message aren't received.</p>
```

Verified saved on both by reloading the dashboard (Magic link 3,756 → 4,023 chars). Trevor chose this over Cloudflare Email Routing. If a template is reset, re-add it.

**Outlook-safe button (2026-12-02).** In classic Outlook for Windows the button showed as a thin salmon highlight behind dark text. Outlook's Word engine drops `padding` on an `<a>`, so only the text's own box got the background. The grey card in the same screenshot was Outlook's dark-mode "light background" view recoloring this dark email, not a template fault. Both templates now carry (Magic link 4,023 → 4,226 chars, Confirm signup 4,014 → 4,217; both re-read after reload):

```html
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
…
<td align="center" bgcolor="#e55a4c" style="border-radius:8px;mso-padding-alt:14px 32px;">
  <a href="…" target="_blank" style="display:inline-block;padding:14px 32px;font-size:15px;line-height:18px;mso-line-height-rule:exactly;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;letter-spacing:0.01em;"><span style="color:#ffffff;">Sign in to RPC</span></a>
</td>
```

Only Outlook reads `mso-padding-alt`, so it gets a full-size, square-cornered button. Every other client still uses the `<a>` padding, so its tap target is the whole button. **No `<!--[if mso]>` / VML on purpose:** Supabase renders these through Go templates, which may strip HTML comments. If a template is reset, re-add these lines along with the reply footer above. The emails RPC sends itself (welcome, signup reminder, Day-1, reward claim, feedback shipped, subscription/alert confirmations, trade room / Trade Block) build the same button through `emailButton()` in `lib/emails/brand.ts` (rule: docs/reference/brand-auth-proxy.md).
