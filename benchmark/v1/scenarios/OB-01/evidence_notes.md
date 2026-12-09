# Independent Ground-Truth Evidence Notes — OB-01

- **System:** `online-boutique` (pinned SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`)
- **Split:** `dev` | **Category:** `breaking_input` | **Variant Family:** `ob_getproduct_proto_wire_tag`
- **Seed Method:** `productcatalogservice::productcatalogservice.main.productCatalog#GetProduct(context.Context,*pb.GetProductRequest)`
- **Modified File:** `protos/demo.proto`

## Source & Contract Propagation Analysis
- **Patch:** `protos/demo.proto:94` moves `GetProductRequest.id` from tag `1` to `99`. Baseline callers encode `id` on wire tag `1`, so server decodes `req.Id == ""` and returns `codes.NotFound`.
- **Hop 1:** `checkoutservice#prepOrderItems` (`checkoutservice/main.go:344-347`) and `frontend#getProduct` (`frontend/rpc.go:51-55`) both fail with gRPC `NotFound`.
- **Hop 2:** `checkoutservice#prepareOrderItemsAndShippingQuoteFromCart` propagates error (`main.go:294-297`); `frontend#productHandler`, `addToCartHandler`, `viewCartHandler` return HTTP 500; `getProductByID` returns empty body (`handlers.go:436-439`); `getRecommendations` returns error (`rpc.go:107-110`).
- **Hop 3:** `checkoutservice#PlaceOrder` returns `codes.Internal` (`main.go:238-241`); `frontend#placeOrderHandler` loses recommendations (`handlers.go:378`) and fails checkout (`handlers.go:354-374`).
