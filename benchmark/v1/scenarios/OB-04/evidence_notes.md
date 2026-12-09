# Independent Ground-Truth Evidence Notes — OB-04

- **System:** `online-boutique` (pinned SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`)
- **Split:** `test` | **Category:** `breaking_input` | **Variant Family:** `ob_shiporder_us_only_country_restriction`
- **Seed Method:** `shippingservice::shippingservice.main.server#ShipOrder(context.Context,*pb.ShipOrderRequest)`
- **Modified File:** `src/shippingservice/main.go`

## Source & Contract Propagation Analysis
- **Patch:** `src/shippingservice/main.go:145` rejects all non-US shipping addresses with `codes.InvalidArgument`.
- **Hop 1 (`checkoutservice#shipOrder`, `checkoutservice/main.go:386-394`):** Propagates `fmt.Errorf("shipment failed: %+v", err)`.
- **Hop 2 (`checkoutservice#PlaceOrder`, `checkoutservice/main.go:258-261`):** Returns `status.Errorf(codes.Unavailable, "shipping error: %+v", err)` on `CheckoutService/PlaceOrder`.
- **Hop 3 (`frontend#placeOrderHandler`, `frontend/handlers.go:354-374`):** Fails with HTTP 500 via `renderHTTPError` on `POST /cart/checkout`.
