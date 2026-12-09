# Independent Ground-Truth Evidence Notes — OB-08

- **System:** `online-boutique` (pinned SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`)
- **Split:** `test` | **Category:** `behavioral_fallback` | **Variant Family:** `ob_recommendation_require_non_empty_product_ids`
- **Seed Method:** `recommendationservice::recommendationservice.recommendation_server.RecommendationService#ListRecommendations(self,request,context)`
- **Modified File:** `src/recommendationservice/recommendation_server.py`

## Source & Contract Propagation Analysis
- **Patch:** `src/recommendationservice/recommendation_server.py:71` aborts with `INVALID_ARGUMENT` when `request.product_ids` is empty.
- **Hop 1 (`frontend#getRecommendations`, `frontend/rpc.go:99-104`):** Returns `nil, err` whenever invoked with `nil` or empty `productIDs`.
- **Hop 2 Impacted Callers:** `placeOrderHandler` (`handlers.go:378`, `POST /cart/checkout`) ALWAYS passes `nil`, so recommendations silently disappear; `viewCartHandler` (`handlers.go:266`, `GET /cart`) passes `cartIDs(cart)` which is empty when the cart is empty, losing cart-page recommendations.
- **Hop 2 Non-Impacted Caller:** `productHandler` (`handlers.go:147,178`, `GET /product/{id}`) guards `if id == ""` and always passes non-empty `[]string{id}`, so it is NOT impacted.
