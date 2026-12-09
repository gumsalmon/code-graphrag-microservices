# Independent Ground-Truth Evidence Notes — OB-02

- **System:** `online-boutique` (pinned SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`)
- **Split:** `dev` | **Category:** `non_breaking_negative` | **Variant Family:** `ob_getquote_additive_proto3_field`
- **Seed Method:** `shippingservice::shippingservice.main.server#GetQuote(context.Context,*pb.GetQuoteRequest)`
- **Modified File:** `protos/demo.proto`

## Source & Contract Propagation Analysis
- **Patch:** `protos/demo.proto:117-119` appends proto3 field `string carrier_code = 2;` to `GetQuoteResponse`.
- **Negative Control Analysis:** Proto3 wire compatibility guarantees baseline consumers ignore unknown field tag `2` and continue decoding `cost_usd = 1` identically. All 5 structurally reachable upstream methods up to 3 hops experience zero behavioral impact.
