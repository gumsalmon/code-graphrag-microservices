# Independent Ground-Truth Evidence Notes — PC-02

- **System:** `petclinic` (pinned SHA `3858f9c630cf989bb6809a86edf47c2be78dc9f1`)
- **Split:** `dev` | **Category:** `non_breaking_negative` | **Variant Family:** `pc_visits_optional_query_param`
- **Seed Method:** `visits-service::org.springframework.samples.petclinic.visits.web.VisitResource#read(List<Integer>)`
- **Modified File:** `spring-petclinic-visits-service/src/main/java/org/springframework/samples/petclinic/visits/web/VisitResource.java`

## Source & Contract Propagation Analysis
- **Patch:** `VisitResource.java:73` adds `@RequestParam(value = "sortOrder", required = false, defaultValue = "asc") String sortOrder` and a debug log line.
- **Negative Control Analysis:** Existing caller `VisitsServiceClient#getVisitsForPets` omits `sortOrder`; Spring binds the default `"asc"` and returns the identical HTTP 200 JSON payload `{"items":[...]}`. Both upstream callers (`VisitsServiceClient#getVisitsForPets`, `ApiGatewayController#getOwnerDetails`) are structurally reachable at 1–2 hops but experience zero behavioral impact.
