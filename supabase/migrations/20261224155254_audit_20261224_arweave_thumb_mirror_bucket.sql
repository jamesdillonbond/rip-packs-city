-- audit_20261224_arweave_thumb_mirror_bucket
--
-- A durable mirror of the RESIZED Candy card art that /api/public/arweave-thumb/<tx id>?w= serves, the shape of
-- 20261101163315 (`ipfs-thumbs`, UFC). Object key: `<tx id>/<width>.webp`.
--
-- WHY (2026-12-24, building /candy-mlb/browse): every Candy image is a 0.2-7.5 MB original on Arweave, the resized
-- copy lived only in the CDN, and every production deploy empties the CDN. Measured on production at 8:3x AM PT:
-- 15 of 15 collection covers answered MISS and took 1.8-5.1 s each — a page of 24 covers after every deploy.
-- Also: the 2026 MLB Postseason ICONs art is NOT on arweave.net at all (404 on 3 of 3 cards) and answers only on
-- Candy's gateway candy.permaweb.services, so one gateway is not a source to depend on.
--
-- Written by: the arweave-thumb route (write-through, and only for an id that is a Candy edition's thumbnail_url) and
-- scripts/arweave-thumb-mirror.mjs (backfill, .github/workflows/arweave-thumb-mirror.yml). Both use the service role;
-- there is no anon/authenticated write policy. Read by: the route, through the public object URL.
-- The content is public NFT art. No function, no view.
--
-- Revert: delete from storage.objects where bucket_id = 'arweave-thumbs';
--         delete from storage.buckets where id = 'arweave-thumbs';
--         (a mirror miss falls through to the gateways, so the route keeps working.)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('arweave-thumbs', 'arweave-thumbs', true, 2097152, array['image/webp'])
on conflict (id) do nothing;
