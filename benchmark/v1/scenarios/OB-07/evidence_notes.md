# Independent Ground-Truth Evidence Notes — OB-07

- **System:** `online-boutique` (pinned SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`)
- **Split:** `test` | **Category:** `breaking_response_schema` | **Variant Family:** `ob_listproducts_response_polyglot_wire_tag`
- **Seed Method:** `productcatalogservice::productcatalogservice.main.productCatalog#ListProducts(context.Context,*pb.Empty)`
- **Modified File:** `protos/demo.proto`

## Source & Contract Propagation Analysis
- **Patch:** `protos/demo.proto:90` moves `ListProductsResponse.products` from tag `1` to `50`; baseline consumers decode empty `products`.
- **Polyglot Go -> Go chain:** `frontend#getProducts` (Hop 1) returns empty slice → `frontend#homeHandler` (Hop 2, `GET /`) renders storefront with zero products.
- **Polyglot Go -> Python -> Go chain:** Python `recommendationservice#ListRecommendations` (Hop 1, `recommendation_server.py:73-86`, `RecommendationService/ListRecommendations`) reads empty `cat_response.products` and returns empty `product_ids: []` → Go `frontend#getRecommendations` (Hop 2) returns empty slice → `productHandler` (`GET /product/{id}`), `viewCartHandler` (`GET /cart`), and `placeOrderHandler` (`POST /cart/checkout`) (all Hop 3) render empty product recommendations.
