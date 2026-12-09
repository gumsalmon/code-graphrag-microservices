# Independent Ground-Truth Evidence Notes — PC-07

- **System:** `petclinic` (pinned SHA `3858f9c630cf989bb6809a86edf47c2be78dc9f1`)
- **Split:** `test` | **Category:** `breaking_input` | **Variant Family:** `pc_customers_mapper_e164_phone_check`
- **Seed Method:** `customers-service::org.springframework.samples.petclinic.customers.web.mapper.OwnerEntityMapper#map(Owner,OwnerRequest)`
- **Modified File:** `spring-petclinic-customers-service/src/main/java/org/springframework/samples/petclinic/customers/web/mapper/OwnerEntityMapper.java`

## Source & Contract Propagation Analysis
- **Patch:** `OwnerEntityMapper.java:14` throws `IllegalArgumentException` if `request.telephone()` does not start with `+` (incompatible with baseline numeric phone numbers enforced by `@Digits`).
- **Hop 1 (`OwnerResource#createOwner`, `OwnerResource.java:59-62`, `POST /owners`):** Calls `ownerEntityMapper.map(new Owner(), ownerRequest)` → throws `IllegalArgumentException`.
- **Hop 1 (`OwnerResource#updateOwner`, `OwnerResource.java:85-91`, `PUT /owners/{ownerId}`):** Calls `ownerEntityMapper.map(ownerModel, ownerRequest)` → throws `IllegalArgumentException`.
- **Non-callers:** `OwnerResource#findOwner`, `OwnerResource#findAll`, and `api-gateway` do not call `OwnerEntityMapper#map`.
