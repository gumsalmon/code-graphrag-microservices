# Microservice Impact Benchmark v1.0 — Construction & Annotation Protocol

## 1. Purpose & Scope
**Microservice Impact Benchmark v1.0** evaluates automated Change Impact Analysis (CIA) methods (`B1` Graph-Only, `B4` Vector-RAG, `B5` Code-GraphRAG, and ablations) across **two heterogeneous open-source microservice architectures** at **three abstraction levels (`Method`, `API Endpoint`, `Service`)** and **1–3 logical hops**:

| System | Protocol & Stack | Pinned Baseline Commit SHA | Cases (`dev` / `test`) |
| --- | --- | --- | --- |
| **Spring PetClinic Microservices** | REST / Spring Boot / Java 17 (`api-gateway`, `customers-service`, `visits-service`, `vets-service`) | `3858f9c630cf989bb6809a86edf47c2be78dc9f1` (config `323993ce2519c6d02df63e08bf4458d123d3b611`) | **9** (`2` dev / `7` test) |
| **Google Cloud Online Boutique** | gRPC + Protobuf + HTTP Ingress / Go + Python (`frontend`, `checkoutservice`, `productcatalogservice`, `shippingservice`, `recommendationservice`, `emailservice`) | `38e7348eb289eb5b87c0c6e8cb19ced0449dc389` | **9** (`2` dev / `7` test) |
| **Total** | Polyglot REST + gRPC | Pinned & verified clean checkouts | **18** (`4` dev / `14` test) |

---

## 2. Change Taxonomy (4 Categories)
Every benchmark case is assigned to one of four realistic microservice evolution categories:

1. **`breaking_input` (6 cases: 2 dev, 4 test):** Provider adds a mandatory query parameter, HTTP header, input validation constraint, or alters a Protobuf request wire field tag without updating upstream consumers.
2. **`breaking_response_schema` (4 cases: 0 dev, 4 test):** Provider renames/wraps a JSON response field or changes a Protobuf response wire field tag so upstream deserializers receive `null`/default values or fail at runtime.
3. **`behavioral_fallback` (4 cases: 0 dev, 4 test):** Provider alters query semantics, strictness, or error behavior behind either an error-propagating chain (up to 3 hops) or an explicit error-containment boundary (`log.Warnf` / fallback handler), testing whether CIA systems separate propagating failures from contained failures.
4. **`non_breaking_negative` (4 cases: 2 dev, 2 test):** Backward-compatible changes (optional query parameter with default value, additive proto3 response field, logging-only or semantics-preserving refactor) where upstream callers are **structurally reachable** at 1–3 hops but experience **zero behavioral impact** (empty ground-truth impact sets).

---

## 3. Operational Definition of Behavioral Impact (Ground Truth Rubric)
To prevent conflating structural reachability (`B1`) with real downstream breakage, Ground Truth labels are derived **independently by direct inspection of pinned baseline source code, HTTP/Protobuf contracts, serialization DTOs, and error/fallback handlers** (never from parser outputs, Neo4j traversals, ChromaDB retrieval, or LLM predictions):

- **Method-level (`impacted_methods`):** A non-seed method `M` in `universe.methods` is labeled **impacted** iff executing `M` against the patched provider (with baseline consumer code unchanged) produces at least one of:
  1. An unhandled exception / HTTP 4xx–5xx / gRPC error status returned by `M` for inputs that succeeded on baseline, OR
  2. Altered externally observable return value / silently degraded or missing payload data (e.g., empty visits due to circuit-breaker fallback, empty recommendations list, empty JSON body) compared to baseline.
  - A method that explicitly catches and neutralizes a downstream error while preserving identical externally observable output (e.g., `checkoutservice.PlaceOrder` catching `sendOrderConfirmation` error with `log.Warnf` and returning the exact same `PlaceOrderResponse`) is recorded in `structurally_reachable_non_impacted_methods` and **excluded** from `impacted_methods`.
  - The seed method itself is **never** included in `impacted_methods` or `universe.methods`.
- **API-level (`impacted_apis`):** A non-seed API endpoint `E` in `universe.apis` is labeled **impacted** iff its handler method is in `impacted_methods`.
- **Service-level (`impacted_services`):** A service `S` in `universe.services` is labeled **impacted** iff `S` owns at least one method in `impacted_methods` (at `>= 1` logical hop; the seed's own service is included **only** if another non-seed method in that service is impacted, such as a controller calling a modified repository/mapper).
- **Hop depth annotations (`method_hop_depths`):** Each impacted method is annotated with its minimum logical hop distance (`1`, `2`, or `3`) from the seed along the real source call chain, enabling stratified hop-depth evaluation in Milestone M7.

---

## 4. Zero-Leakage & Split Isolation Rules
1. **Directory isolation:** All model inputs live under `benchmark/v1/scenarios/<CASE_ID>/` (`scenario.json`, `change.patch`, `universe.json`, `evidence_notes.md`). Ground truth labels live strictly under `benchmark/v1/labels/<CASE_ID>.labels.json`. Pipeline `prepare` and `infer` commands never read `benchmark/v1/labels/` or `evidence_notes.md`.
2. **Variant-family disjointness:** Every scenario declares a unique `variant_family`. No `variant_family` may appear in both `split="dev"` and `split="test"`.
3. **Held-out evaluation lock:** Before executing any inference on `split="test"`, all scenario files, patches, universes, labels, protocol, and review logs must pass `node scripts/verify_benchmark_v1.mjs --benchmark benchmark/v1 --strict --write-lock`, producing an immutable `benchmark/v1/BENCHMARK_LOCK.sha256`. Any modification to benchmark files after locking invalidates the lock and blocks evaluation.
4. **Patch applicability:** Every `change.patch` must apply cleanly (`git apply --check`) onto the exact pinned baseline commit SHA without fuzz or conflict.
