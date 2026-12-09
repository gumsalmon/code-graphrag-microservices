# Independent Ground-Truth Evidence Notes — PC-04

- **System:** `petclinic` (pinned SHA `3858f9c630cf989bb6809a86edf47c2be78dc9f1`)
- **Split:** `test` | **Category:** `breaking_response_schema` | **Variant Family:** `pc_visits_response_field_rename`
- **Seed Method:** `visits-service::org.springframework.samples.petclinic.visits.web.VisitResource#read(List<Integer>)`
- **Modified File:** `spring-petclinic-visits-service/src/main/java/org/springframework/samples/petclinic/visits/web/VisitResource.java`

## Source & Contract Propagation Analysis
- **Patch:** `VisitResource.java:78-80` renames `record Visits(List<Visit> items)` to `record Visits(List<Visit> visitRecords)`, emitting `{"visitRecords":[...]}` instead of `{"items":[...]}`.
- **Hop 1 (`VisitsServiceClient#getVisitsForPets`):** Deserializes into gateway DTO `record Visits(List<VisitDetails> items)` (`api/dto/Visits.java:25-27`); Jackson sets `items = null`.
- **Hop 2 (`ApiGatewayController#getOwnerDetails`, `ApiGatewayController.java:63,72`):** After `cb.run` succeeds with HTTP 200, `.map(addVisitsToOwner(owner))` executes `visits.items().stream()`, throwing `NullPointerException` → HTTP 500 on `GET /api/gateway/owners/{ownerId}`.
