# Independent Ground-Truth Evidence Notes — PC-08

- **System:** `petclinic` (pinned SHA `3858f9c630cf989bb6809a86edf47c2be78dc9f1`)
- **Split:** `test` | **Category:** `behavioral_fallback` | **Variant Family:** `pc_customers_pet_save_strict_type_birthdate`
- **Seed Method:** `customers-service::org.springframework.samples.petclinic.customers.web.PetResource#save(Pet,PetRequest)`
- **Modified File:** `spring-petclinic-customers-service/src/main/java/org/springframework/samples/petclinic/customers/web/PetResource.java`

## Source & Contract Propagation Analysis
- **Patch:** `PetResource.java:79-82` replaces silent `ifPresent(pet::setType)` with `orElseThrow(ResourceNotFoundException)` and enforces non-null `birthDate`.
- **Hop 1 (`PetResource#processCreationForm`, `PetResource.java:56-66`, `POST /owners/{ownerId}/pets`):** Calls `save(pet, petRequest)` → now rejects requests with null `birthDate` or unmatched `typeId`.
- **Hop 1 (`PetResource#processUpdateForm`, `PetResource.java:70-74`, `PUT /owners/*/pets/{petId}`):** Calls `save(pet, petRequest)` → same behavioral rejection.
- **Non-callers:** `PetResource#findPet` and `PetResource#getPetTypes` do not call `save`.
