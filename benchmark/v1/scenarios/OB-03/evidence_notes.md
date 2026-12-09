# Independent Ground-Truth Evidence Notes — OB-03

- **System:** `online-boutique` (pinned SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`)
- **Split:** `test` | **Category:** `behavioral_fallback` | **Variant Family:** `ob_email_error_contained_by_checkout`
- **Seed Method:** `emailservice::emailservice.email_server.DummyEmailService#SendOrderConfirmation(self,request,context)`
- **Modified File:** `src/emailservice/email_server.py`

## Source & Contract Propagation Analysis
- **Patch:** `src/emailservice/email_server.py:109-112` aborts with `INVALID_ARGUMENT` for non-`@verified.example` email addresses.
- **Hop 1 (`checkoutservice#sendOrderConfirmation`, `checkoutservice/main.go:379-384`):** Returns the gRPC `err` directly to caller (**IMPACTED**).
- **Hop 2 (`checkoutservice#PlaceOrder`, `checkoutservice/main.go:273-279`):** Explicitly catches `err` with `log.Warnf("failed to send order confirmation...")` and still returns `resp, nil` with the identical `PlaceOrderResponse` (**CONTAINED / NOT IMPACTED**).
- **Hop 3 (`frontend#placeOrderHandler`, `frontend/handlers.go:354-400`):** Receives the identical successful `PlaceOrderResponse` and renders the exact same order page (**NOT IMPACTED**).
