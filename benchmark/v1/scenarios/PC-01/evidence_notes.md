# Independent Ground-Truth Evidence Notes — PC-01

- **System:** `petclinic` (pinned SHA `3858f9c630cf989bb6809a86edf47c2be78dc9f1`)
- **Split:** `dev` | **Category:** `breaking_input` | **Variant Family:** `pc_visits_required_query_param`
- **Seed Method:** `visits-service::org.springframework.samples.petclinic.visits.web.VisitResource#read(List<Integer>)`
- **Modified File:** `spring-petclinic-visits-service/src/main/java/org/springframework/samples/petclinic/visits/web/VisitResource.java`

## Source & Contract Propagation Analysis
- **Patch:** `VisitResource.java:73` adds required `@RequestParam("includeDetails") boolean includeDetails` with no `defaultValue`.
- **Hop 1 (`VisitsServiceClient#getVisitsForPets`, `VisitsServiceClient.java:42-48`):** Sends `pets/visits?petId={petId}` without `includeDetails`; Spring MVC returns HTTP 400 (`MissingServletRequestParameterException`), causing WebClient to emit `WebClientResponseException.BadRequest`.
- **Hop 2 (`ApiGatewayController#getOwnerDetails`, `ApiGatewayController.java:55-65`):** Wraps `getVisitsForPets` in `ReactiveCircuitBreaker` fallback `emptyVisitsForPets()`, which catches the HTTP 400 error and silently replaces all pet visits with an empty list in `GET /api/gateway/owners/{ownerId}` (observable response data loss = behavioral impact).
