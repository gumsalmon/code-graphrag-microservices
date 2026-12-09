# Independent Ground-Truth Evidence Notes — PC-03

- **System:** `petclinic` (pinned SHA `3858f9c630cf989bb6809a86edf47c2be78dc9f1`)
- **Split:** `test` | **Category:** `breaking_input` | **Variant Family:** `pc_customers_required_header`
- **Seed Method:** `customers-service::org.springframework.samples.petclinic.customers.web.OwnerResource#findOwner(int)`
- **Modified File:** `spring-petclinic-customers-service/src/main/java/org/springframework/samples/petclinic/customers/web/OwnerResource.java`

## Source & Contract Propagation Analysis
- **Patch:** `OwnerResource.java:68` adds mandatory `@RequestHeader("X-Client-Version") String clientVersion`.
- **Hop 1 (`CustomersServiceClient#getOwner`, `CustomersServiceClient.java:35-40`):** Sends GET `http://customers-service/owners/{ownerId}` without `X-Client-Version` → HTTP 400 `MissingRequestHeaderException`.
- **Hop 2 (`ApiGatewayController#getOwnerDetails`, `ApiGatewayController.java:55-65`):** Calls `customersServiceClient.getOwner(ownerId)` directly without circuit-breaker fallback → error propagates directly out of `GET /api/gateway/owners/{ownerId}` as HTTP 500.
