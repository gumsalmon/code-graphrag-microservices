# Independent Ground-Truth Evidence Notes — PC-05

- **System:** `petclinic` (pinned SHA `3858f9c630cf989bb6809a86edf47c2be78dc9f1`)
- **Split:** `test` | **Category:** `breaking_response_schema` | **Variant Family:** `pc_customers_response_envelope_wrap`
- **Seed Method:** `customers-service::org.springframework.samples.petclinic.customers.web.OwnerResource#findOwner(int)`
- **Modified File:** `spring-petclinic-customers-service/src/main/java/org/springframework/samples/petclinic/customers/web/OwnerResource.java`

## Source & Contract Propagation Analysis
- **Patch:** `OwnerResource.java:68-70` changes response body from root `Owner` JSON to `{"data": <Owner>}`.
- **Hop 1 (`CustomersServiceClient#getOwner`, `CustomersServiceClient.java:35-40`):** Deserializes `{"data": ...}` into `OwnerDetails` record (`OwnerDetails.java:25-32`) whose fields (`id`, `firstName`, ..., `pets`) are all missing at root → `id=0`, `pets=null`.
- **Hop 2 (`ApiGatewayController#getOwnerDetails`, `ApiGatewayController.java:58`):** Calls `owner.getPetIds()` which calls `pets.stream()` (`OwnerDetails.java:36`) → `NullPointerException` → HTTP 500 on `GET /api/gateway/owners/{ownerId}`.
