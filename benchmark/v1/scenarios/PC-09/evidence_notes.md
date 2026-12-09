# Independent Ground-Truth Evidence Notes — PC-09

- **System:** `petclinic` (pinned SHA `3858f9c630cf989bb6809a86edf47c2be78dc9f1`)
- **Split:** `test` | **Category:** `non_breaking_negative` | **Variant Family:** `pc_customers_findowner_debug_log_only`
- **Seed Method:** `customers-service::org.springframework.samples.petclinic.customers.web.OwnerResource#findOwner(int)`
- **Modified File:** `spring-petclinic-customers-service/src/main/java/org/springframework/samples/petclinic/customers/web/OwnerResource.java`

## Source & Contract Propagation Analysis
- **Patch:** `OwnerResource.java:68-70` inserts a single `log.debug("Fetching owner {}", ownerId);` before returning `ownerRepository.findById(ownerId)`.
- **Negative Control Analysis:** Zero contract, schema, or behavioral change. Structurally reachable callers (`CustomersServiceClient#getOwner`, `ApiGatewayController#getOwnerDetails`) observe identical behavior.
