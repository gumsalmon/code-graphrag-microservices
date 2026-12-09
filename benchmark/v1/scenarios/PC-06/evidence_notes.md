# Independent Ground-Truth Evidence Notes — PC-06

- **System:** `petclinic` (pinned SHA `3858f9c630cf989bb6809a86edf47c2be78dc9f1`)
- **Split:** `test` | **Category:** `behavioral_fallback` | **Variant Family:** `pc_visits_repo_future_only_filter_3hop`
- **Seed Method:** `visits-service::org.springframework.samples.petclinic.visits.model.VisitRepository#findByPetIdIn(Collection<Integer>)`
- **Modified File:** `spring-petclinic-visits-service/src/main/java/org/springframework/samples/petclinic/visits/model/VisitRepository.java`

## Source & Contract Propagation Analysis
- **Patch:** `VisitRepository.java:37` adds `@Query(... AND v.date > CURRENT_DATE)` to `findByPetIdIn`, omitting all historical pet visits.
- **Hop 1 (`VisitResource#read(List<Integer>)`, `VisitResource.java:72-76`):** Directly returns `new Visits(visitRepository.findByPetIdIn(petIds))`, silently omitting historical visits on `GET /pets/visits` (note: `VisitResource#read(int)` calls `findByPetId`, NOT `findByPetIdIn`, so it is NOT impacted).
- **Hop 2 (`VisitsServiceClient#getVisitsForPets`):** Returns truncated visit collection from `visits-service`.
- **Hop 3 (`ApiGatewayController#getOwnerDetails`):** Attaches incomplete visit history to `OwnerDetails` on `GET /api/gateway/owners/{ownerId}`.
