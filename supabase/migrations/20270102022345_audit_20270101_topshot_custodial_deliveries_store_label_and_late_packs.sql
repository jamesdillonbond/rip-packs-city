-- audit_20270101_topshot_custodial_deliveries_store_label_and_late_packs (2027-01-01, Cowork cloud; Trevor: "Double check all of this").
--
-- Two corrections to the 20270101234126 load, found by re-checking it against the chain for the whole year:
--   1. 947 of the 951 rows labelled manual ("sent by hand") are purchases from Top Shot's rewards store, each in
--      topshot_store_sales with the same Moment and buyer within the hour. They take kind = 'store'.
--   2. The load stopped at May 15. A scan to December 31 found 53 more packs opened in custody, one Moment each,
--      the last on June 24. After that, none.
-- No function changes: rebuild_wallet_reconstructed_rips already skips every kind but 'pack'.
--
-- Revert: UPDATE ... SET kind = 'manual' WHERE kind = 'store'; DELETE ... WHERE block_height >= 151650000;
--         restore the four-value CHECK.

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.topshot_custodial_deliveries
  DROP CONSTRAINT topshot_custodial_deliveries_kind_check,
  ADD CONSTRAINT topshot_custodial_deliveries_kind_check
    CHECK (kind IN ('pack', 'auction', 'store', 'manual', 'bulk'));

UPDATE public.topshot_custodial_deliveries d
   SET kind = 'store'
 WHERE d.kind = 'manual'
   AND EXISTS (SELECT 1 FROM public.topshot_store_sales s
                WHERE s.nft_id = d.nft_ids[1] AND s.buyer_address = d.wallet
                  AND s.sold_at BETWEEN d.delivered_at - interval '1 hour' AND d.delivered_at + interval '1 hour');

INSERT INTO public.topshot_custodial_deliveries (wallet, block_height, delivered_at, kind, nft_ids) VALUES
  ('0xca6c265aafe53696', 151682090, '2026-05-16T11:51:16.521Z', 'pack', '{51742746}'),
  ('0x7c33a7f54f01ee01', 151685783, '2026-05-16T12:43:37.574Z', 'pack', '{51742568}'),
  ('0xbd7665a60c48f83d', 151732063, '2026-05-16T23:44:02.777Z', 'pack', '{51747416}'),
  ('0xbd94cade097e50ac', 151744100, '2026-05-17T02:36:16.348Z', 'pack', '{51745861}'),
  ('0x0605a2cccd8ec0f1', 151887710, '2026-05-18T12:49:32.943Z', 'pack', '{51747531}'),
  ('0x7c33a7f54f01ee01', 151928977, '2026-05-18T22:48:11.673Z', 'pack', '{51747417}'),
  ('0xf7ab667797261731', 151929238, '2026-05-18T22:51:58.143Z', 'pack', '{51742532}'),
  ('0x9786a07513ce0bcc', 151941851, '2026-05-19T01:53:11.859Z', 'pack', '{51747617}'),
  ('0x9786a07513ce0bcc', 151941862, '2026-05-19T01:53:21.703Z', 'pack', '{51747309}'),
  ('0x93308fa79259c5c4', 151997697, '2026-05-19T14:56:56.248Z', 'pack', '{51747885}'),
  ('0x93308fa79259c5c4', 151997716, '2026-05-19T14:57:10.923Z', 'pack', '{51747929}'),
  ('0x93308fa79259c5c4', 151997740, '2026-05-19T14:57:33.545Z', 'pack', '{51747781}'),
  ('0x54c73ce07cd7cc00', 152142080, '2026-05-21T00:08:22.13Z', 'pack', '{51742780}'),
  ('0xd4d19490bd4f4c4d', 152269257, '2026-05-22T04:48:25.683Z', 'pack', '{51747319}'),
  ('0xc705968fd57d0431', 152323506, '2026-05-22T16:51:44.866Z', 'pack', '{51747985}'),
  ('0xadec982a36221be5', 152334709, '2026-05-22T19:21:07.188Z', 'pack', '{51742344}'),
  ('0x01be49cb0cade024', 152340276, '2026-05-22T20:35:21.176Z', 'pack', '{51741829}'),
  ('0x8ae831e1457f795c', 152459824, '2026-05-23T23:09:19.57Z', 'pack', '{51741477}'),
  ('0xb6c97f6f7b9d0054', 152489074, '2026-05-24T05:39:19.536Z', 'pack', '{51742502}'),
  ('0x60f4aaeedeec4091', 152511979, '2026-05-24T10:44:43.136Z', 'pack', '{51742405}'),
  ('0xca6c265aafe53696', 152547820, '2026-05-24T18:42:36.175Z', 'pack', '{51747411}'),
  ('0x0bec44291b316491', 152547829, '2026-05-24T18:42:42.783Z', 'pack', '{51742249}'),
  ('0xf35bfd400f16b589', 153061208, '2026-05-29T12:48:29.145Z', 'pack', '{51741479}'),
  ('0x91d08934afcdf218', 153105798, '2026-05-29T22:43:00.877Z', 'pack', '{51742689}'),
  ('0x91d08934afcdf218', 153105818, '2026-05-29T22:43:16.532Z', 'pack', '{51742275}'),
  ('0x91d08934afcdf218', 153105830, '2026-05-29T22:43:26.929Z', 'pack', '{51742319}'),
  ('0x52b07437061191a2', 153159123, '2026-05-30T10:34:01.398Z', 'pack', '{51747980}'),
  ('0x49c050894bcfab25', 153219681, '2026-05-31T00:01:27.119Z', 'pack', '{51747811}'),
  ('0xc919e988fa649cdd', 153367202, '2026-06-01T08:48:24.224Z', 'pack', '{51747805}'),
  ('0x7ef1f8886242d9aa', 153397325, '2026-06-01T15:30:02.543Z', 'pack', '{51742297}'),
  ('0xcc11167257c2b490', 153528084, '2026-06-02T20:33:50.761Z', 'pack', '{51747915}'),
  ('0x66f86ee2596b7cf0', 153545324, '2026-06-03T00:24:05.073Z', 'pack', '{51742417}'),
  ('0xbe7884c96f466a8b', 153601395, '2026-06-03T12:52:08.201Z', 'pack', '{51747585}'),
  ('0x4a315ccc7f52d99d', 153618101, '2026-06-03T16:34:52.806Z', 'pack', '{51747952}'),
  ('0x60f4aaeedeec4091', 153639340, '2026-06-03T21:18:03.974Z', 'pack', '{51747788}'),
  ('0x66f86ee2596b7cf0', 153659528, '2026-06-04T01:47:14.288Z', 'pack', '{51741650}'),
  ('0x90279f852b4b0116', 153775354, '2026-06-05T03:31:40.001Z', 'pack', '{51745842}'),
  ('0x5813c7fd815463ba', 153850455, '2026-06-05T20:13:01.189Z', 'pack', '{51747832}'),
  ('0x90279f852b4b0116', 153991362, '2026-06-07T03:31:51.303Z', 'pack', '{51747351}'),
  ('0xe2a8ae02fb5e3fc9', 154310176, '2026-06-10T02:22:48.57Z', 'pack', '{51747465}'),
  ('0xe2a8ae02fb5e3fc9', 154310306, '2026-06-10T02:24:31.418Z', 'pack', '{51742819}'),
  ('0x0f53d856cdc6f3d4', 154361336, '2026-06-10T13:44:58.704Z', 'pack', '{51747590}'),
  ('0x4569f6da1a7d7b2e', 154370491, '2026-06-10T15:47:03.283Z', 'pack', '{51742868}'),
  ('0x79b8891cfd8ca224', 154457788, '2026-06-11T11:11:18.745Z', 'pack', '{51741634}'),
  ('0x6dc8ff87baefd435', 154699521, '2026-06-13T16:54:26.835Z', 'pack', '{51742597}'),
  ('0x6dc8ff87baefd435', 154699574, '2026-06-13T16:55:09.384Z', 'pack', '{51747625}'),
  ('0xbf3286046c76cf86', 154782260, '2026-06-14T11:17:41.267Z', 'pack', '{51747555}'),
  ('0xbf3286046c76cf86', 154782352, '2026-06-14T11:18:54.382Z', 'pack', '{51742488}'),
  ('0x4569f6da1a7d7b2e', 154914654, '2026-06-15T16:43:11.425Z', 'pack', '{51747893}'),
  ('0x3691693414f2daba', 155287492, '2026-06-19T03:34:52.474Z', 'pack', '{51742687}'),
  ('0xf2bccfa0d1bd0dee', 155902684, '2026-06-24T20:17:35.476Z', 'pack', '{51747460}'),
  ('0xf2bccfa0d1bd0dee', 155902776, '2026-06-24T20:18:48.801Z', 'pack', '{51747603}'),
  ('0xf2bccfa0d1bd0dee', 155902801, '2026-06-24T20:19:08.759Z', 'pack', '{51747912}')
ON CONFLICT DO NOTHING;

COMMENT ON TABLE public.topshot_custodial_deliveries IS
  'Top Shot Moments Dapper delivered to a collector with no PackNFT.Opened in the transaction, read off Flow for every wallet (docs/research/topshot-custodial-opens-2026-01-to-05). Every kind: Jan 1 to May 15 2026 PT; packs only: to Dec 31, the last on June 24. kind pack = one pack opened in custody, NOT in pack_rips: packs opened = pack_rips (less boxes and cases) + these. auction / store / manual / bulk are not packs. Loaded once; no writer.';
