# Independent Ground-Truth Evidence Notes — OB-05

- **System:** `online-boutique` (pinned SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`)
- **Split:** `test` | **Category:** `breaking_input` | **Variant Family:** `ob_getquote_require_non_nil_address_asymmetric`
- **Seed Method:** `shippingservice::shippingservice.main.server#GetQuote(context.Context,*pb.GetQuoteRequest)`
- **Modified File:** `src/shippingservice/main.go`

## Source & Contract Propagation Analysis
- **Patch:** `src/shippingservice/main.go:123` rejects `in.Address == nil` with `codes.InvalidArgument`.
- **Broken branch (`frontend`):** `frontend#getShippingQuote` (`src/frontend/rpc.go:88-91`) hardcodes `Address: nil`, so every call fails with `InvalidArgument` (Hop 1), causing `frontend#viewCartHandler` (`src/frontend/handlers.go:271-275`, `GET /cart`) to return HTTP 500 (Hop 2).
- **Safe branch (`checkoutservice`):** `checkoutservice#quoteShipping` (`src/checkoutservice/main.go:315-317`) passes `req.Address` constructed as a non-nil `&pb.Address{...}` validated by `PlaceOrderPayload` (`src/frontend/validator/validator.go:42-48`), so `quoteShipping`, `prepareOrderItemsAndShippingQuoteFromCart`, and `PlaceOrder` are structurally reachable but NOT impacted.
