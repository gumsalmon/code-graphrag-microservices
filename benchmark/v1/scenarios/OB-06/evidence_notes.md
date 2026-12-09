# Independent Ground-Truth Evidence Notes — OB-06

- **System:** `online-boutique` (pinned SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`)
- **Split:** `test` | **Category:** `breaking_response_schema` | **Variant Family:** `ob_getquote_response_cost_usd_wire_tag`
- **Seed Method:** `shippingservice::shippingservice.main.server#GetQuote(context.Context,*pb.GetQuoteRequest)`
- **Modified File:** `protos/demo.proto`

## Source & Contract Propagation Analysis
- **Patch:** `protos/demo.proto:118` moves `GetQuoteResponse.cost_usd` from tag `1` to `10`. Baseline callers decode `GetCostUsd() == nil`.
- **Frontend chain:** `frontend#getShippingQuote` (Hop 1, `rpc.go:95`) passes `nil` to `convertCurrency` → fails or yields invalid shipping cost; `frontend#viewCartHandler` (Hop 2, `handlers.go:271,303`, `GET /cart`) fails with HTTP 500 or nil dereference on `*shippingCost`.
- **Checkout chain:** `checkoutservice#quoteShipping` (Hop 1, `main.go:321`) returns `nil`; `prepareOrderItemsAndShippingQuoteFromCart` (Hop 2, `main.go:302`) passes `nil` to `convertCurrency`; `PlaceOrder` (Hop 3, `main.go:238,246`, `CheckoutService/PlaceOrder`) fails or dereferences nil `*prep.shippingCostLocalized`.
