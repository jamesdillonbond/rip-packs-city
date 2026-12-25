// lib/candy/dc3-packs.ts
//
// DC3 Super Power Packs (2026-12-24): 17 series whose contents are known. Candy says three randomly selected comics a
// pack, at least one of them Rare or better (DC3_SOURCE); every comic minted ÷ 3 is a whole number of packs in each
// series here, and the pack tokens seen on chain say "/5000" where the comics say 15,000. Shared by the odds on a card
// page (pack-odds.ts) and the pack value (pack-pull-model.ts).
//
// Left out: "Series Superman" (11,690 comics do not divide by three).

export const DC3_SOURCE = "https://blog.candy.io/p/aa9c9ae6-b76d-4f09-921c-5712522f784a"
export const DC3_SLUG_PREFIX = "dc3-super-power-packs-"
export const DC3_SLOTS = 3

export interface Dc3Pack {
  /** Set page slug after DC3_SLUG_PREFIX. */
  slug: string
  title: string
  packs: number
  address: string
  setId: string
  /** Mint count of a sixth comic the packs do not account for: no odds, and no part of the pack's value. */
  not?: number
}

export const DC3_PACKS: readonly Dc3Pack[] = [
  { slug: "nightwing-legacy-300", title: "Nightwing Legacy #300", packs: 5000, address: "29yWi6RxDx6VD7af2hH8RJemUoAaSf2Utz9caKPSXDmJ", setId: "20937563-9517-5081-b33e-1ae366db7a9e" },
  { slug: "series-1-crisis-on-infinite-earths", title: "Series 1 Crisis on Infinite Earths", packs: 5000, address: "FvYzS67hHw4sCJuB3B79eSKK9Yr79j6C4x8Qh3fQbvjR", setId: "2273b708-b4f2-540a-88d6-f5292557ea66" },
  { slug: "series-2-crisis-on-infinite-earths", title: "Series 2 Crisis on Infinite Earths", packs: 5000, address: "FP6h7HAB4BLG477GPqH18zCe1ZbCRYuEkYftSCmbVpby", setId: "7885d258-06b4-5dc9-bef0-d07691961fcb" },
  { slug: "series-3-crisis-on-infinite-earths", title: "Series 3 Crisis on Infinite Earths", packs: 5000, address: "GGL68JcuSrrkYujC2Qz5bUzffXFtfy1YYTWVJ1Yztqj6", setId: "01d49e12-3893-54a3-abd5-dadcced9d6de" },
  { slug: "series-absolute-power", title: "Series Absolute Power", packs: 5000, address: "2e4JCRW33LRofPkYrPzjwx4qrUUcTdqk3w82hBb69CoT", setId: "00a788d7-2c31-5d29-bbfc-c4e4e5b71b05" },
  { slug: "series-aquaman", title: "Series Aquaman", packs: 5000, address: "F2UVBHSamR5VUCYUm26feTV4cvY9qMwtCFXwHYUkHbwV", setId: "e7df64cc-6caa-572a-b124-5bd2acf39f29" },
  { slug: "series-batman", title: "Series Batman", packs: 2329, address: "FgDcmZp6oe9i2shuGup2NwwTV7WXMsh5gcYUSkiuKKME", setId: "02d600a5-2f32-5d46-ad11-71831aad742f" },
  { slug: "series-batman-year-two", title: "Series Batman: Year Two", packs: 5000, address: "3mAsUTaY6nRrRcJ5TFEy1uuzbapHoCw7EGa5W62Duc71", setId: "784b3ca4-6c74-57a9-8678-42901cbf3a99" },
  { slug: "series-dawn-of-dc", title: "Series Dawn of DC", packs: 2389, address: "GspesRVushWtvvyuh9xFUZJBHTE2CtfWXk9VY4pDW2RC", setId: "fff91211-b38e-56e6-b10a-8f6013a1bb10" },
  { slug: "series-dawn-of-dc-2", title: "Series Dawn of DC 2", packs: 1054, address: "4N94Wq8EQsDtRUgWoKQv5sbtxgscN6VJWAARYAM6MRT3", setId: "47439408-b279-538c-a7f5-e6cfb5aff980" },
  { slug: "series-gotham-city-sirens", title: "Series Gotham City Sirens", packs: 5000, address: "8wKhgudPkuUPn5pRMi4Z7cB6mreCzs81kP31gr9w4AiL", setId: "bfeca1b5-03f3-57c1-a37a-d4970f6279ee" },
  { slug: "series-jla-the-nail", title: "Series JLA: The Nail", packs: 5000, address: "9HoPE4YbarSDepBnRbtP5qRdXAMPW3SRNJEh6DQV9AZn", setId: "94f0820d-8403-5f77-8525-e21d2e7f9389" },
  { slug: "series-justice-league-vs-suicide-squad", title: "Series Justice League vs. Suicide Squad", packs: 5000, address: "39B6knphZSFvwdVqxCKDcDVhgtyvf8XEZHoaTnN3geAf", setId: "4dc4d289-5187-5fe8-ae08-3e2a0042c4f7", not: 181 },
  { slug: "series-knight-terrors", title: "Series Knight Terrors", packs: 9684, address: "BCWHZNtgLzgibPsjTtbN8HYZqS7WXwmRmYhgerHXtNgz", setId: "1c8191cf-f8c2-5cee-bd0f-adf1409521e7" },
  { slug: "series-sweater-weather", title: "Series Sweater Weather", packs: 5000, address: "7syBv7XBTe9FBEPbLqiqosw6RMrm9zLsZBA6uqye1Hch", setId: "95ca8d18-6d1b-500c-bac3-cee20bb965b9" },
  { slug: "series-titans-beast-world", title: "Series Titans: Beast World", packs: 5000, address: "5y9yC6mG6BboTw7vG4yX5kT9KvPDeGVFDLR6RkZGJwVC", setId: "06515101-61b6-5d69-811b-ac9a07f6f5f9", not: 152 },
  { slug: "series-villains", title: "Series Villains", packs: 1479, address: "CpJ6Mqs8bwHfk7NJxwMaVeyKCffKrghYv1dWRkCehJ1w", setId: "cda59772-cee6-5d83-b345-d399961f176d" },
]
