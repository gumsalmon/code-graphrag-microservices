# Error Analysis Report — Official Held-Out Evaluation (Milestone M9)

*(Auto-generated directly from immutable M8 campaign and evaluation artifacts; zero manual edits.)*

## 1. Strict Validator Failure Taxonomy (`M4 validator.mjs`)

- **Total validation-failed calls across all 154 M8 LLM calls:** `26` (all `0` infrastructure failures; every failed prediction was retained and penalized strictly to `0.000` in `cia_scorer.py`).

| Failure Root-Cause Category | Count | Share (%) | Engineering / Research Interpretation |
| --- | ---: | ---: | --- |
| `quote_mismatch_e_patch` | 9 | 34.6% | Model altered whitespace (especially Go tab indentation `\t` -> spaces) or unified-diff prefix inside `E_PATCH` quotes. |
| `ungrounded_dependency_path` | 4 | 15.4% | Model inferred a path not present in `supplied_witness_paths` (e.g., reactive lambda `addVisitsToOwner` in `PC-04`, or `hop=1` extrapolating to hop-2 from vector backfill). |
| `quote_mismatch_other_evidence` | 4 | 15.4% | Minor whitespace/character drift quoting retrieved source code block. |
| `quote_mismatch_e_graph_contract` | 3 | 11.5% | Model paraphrased or slightly trimmed a serialized contract edge string from `E_GRAPH_CONTRACT`. |
| `empty_citations_non_abstention` | 3 | 11.5% | Model emitted an `api_impacts` entry with empty `citations: []` despite non-abstention enum values (`OB-08`). |
| `hop_path_length_mismatch` | 2 | 7.7% | In graph-free `B4`, emitted `logical_hops` inconsistent with `len(dependency_path) - 1`. |
| `other_validator_error` | 1 | 3.8% | Validator invariant violation. |

### Breakdown by Configuration

| Configuration | Validation Failures |
| --- | ---: |
| `B5_code_graphrag__seed-known__hop-3` | 8 |
| `B5_topology_only__seed-known__hop-3` | 5 |
| `B5_code_graphrag__seed-known__hop-1` | 4 |
| `B5_code_graphrag__seed-known__hop-2` | 3 |
| `B5_code_graphrag__seed-semantic__hop-3` | 3 |
| `B4_vector_rag__seed-known__hop-na` | 3 |

### Strict End-to-End F1 vs. Conditional Valid-Only Method F1

| Configuration | Valid / Total | Strict End-to-End Macro F1 | Valid-Only Micro F1 | Valid-Only Macro F1 |
| --- | :---: | ---: | ---: | ---: |
| `B4_vector_rag__seed-known__hop-na` | 39/42 | 0.689 | 0.687 | 0.743 |
| `B4_vector_rag__seed-semantic__hop-na` | 14/14 | 0.675 | 0.642 | 0.675 |
| `B5_code_graphrag__seed-known__hop-1` | 10/14 | 0.493 | 0.647 | 0.690 |
| `B5_code_graphrag__seed-known__hop-2` | 11/14 | 0.730 | 0.880 | 0.929 |
| `B5_code_graphrag__seed-known__hop-3` | 34/42 | 0.780 | 0.972 | 0.964 |
| `B5_code_graphrag__seed-semantic__hop-3` | 11/14 | 0.771 | 0.982 | 0.982 |
| `B5_topology_only__seed-known__hop-3` | 9/14 | 0.607 | 0.957 | 0.944 |

## 2. Semantic-Seed Localization Audit (`all-MiniLM-L6-v2` Offline)

- **Exact Top-1 Seed Localization Accuracy on Held-out `test`:** **`12/14` (`85.7%`)**

| Case | System | Expected Seed (`known`) | Retrieved Top-1 (`semantic`) |
| --- | --- | --- | --- |
| `OB-03` | `online-boutique` | `emailservice::emailservice.email_server.DummyEmailService#SendOrderConfirmation(self,request,context)` | `emailservice::emailservice.email_server.EmailService#SendOrderConfirmation(self,request,context)` |
| `PC-04` | `petclinic` | `visits-service::org.springframework.samples.petclinic.visits.web.VisitResource#read(List<Integer>)` | `visits-service::org.springframework.samples.petclinic.visits.model.Visit#getPetId()` |

## 3. Per-Case Main Comparison Breakdown (`B1 hop=3` vs `B4` vs `B5 hop=3`, Held-out `test`)

| Case | System | Category | B1 Meth F1 (TP/FP/FN) | B4 Meth F1 (TP/FP/FN, Valid) | B5 Meth F1 (TP/FP/FN, Valid) | Winner / Key Mechanism |
| --- | --- | --- | :---: | :---: | :---: | --- |
| `OB-03` | `online-boutique` | `behavioral_fallback` | 0.500 (1/2/0) | 0.611 (1.0/1.3/0.0, 3/3) | 0.389 (0.7/1.0/0.3, 2/3) | B4 > B5 (check B5 valid reps: 2/3) |
| `OB-04` | `online-boutique` | `breaking_input` | 1.000 (3/0/0) | 0.800 (2.0/0.0/1.0, 3/3) | 1.000 (3.0/0.0/0.0, 3/3) | B5 ties B1, beats B4 on multi-hop recall |
| `OB-05` | `online-boutique` | `breaking_input` | 0.571 (2/3/0) | 0.889 (1.7/0.0/0.3, 3/3) | 0.667 (1.3/0.0/0.7, 2/3) | B4 > B5 (check B5 valid reps: 2/3) |
| `OB-06` | `online-boutique` | `breaking_response_schema` | 1.000 (5/0/0) | 0.571 (2.0/0.0/3.0, 3/3) | 0.667 (3.3/0.0/1.7, 2/3) | B1 > B5 (check B5 valid reps: 2/3) |
| `OB-07` | `online-boutique` | `breaking_response_schema` | 1.000 (7/0/0) | 0.315 (1.3/0.0/5.7, 3/3) | 1.000 (7.0/0.0/0.0, 3/3) | B5 ties B1, beats B4 on multi-hop recall |
| `OB-08` | `online-boutique` | `behavioral_fallback` | 0.857 (3/1/0) | 0.500 (1.0/0.0/2.0, 3/3) | 0.867 (2.3/0.0/0.7, 3/3) | B5 beats both B1 and B4 |
| `OB-09` | `online-boutique` | `non_breaking_negative` | 0.000 (0/5/0) | 0.667 (0.0/0.0/0.0, 2/3) | 0.333 (0.0/0.0/0.0, 1/3) | B4 > B5 (check B5 valid reps: 1/3) |
| `PC-03` | `petclinic` | `breaking_input` | 1.000 (2/0/0) | 1.000 (2.0/0.0/0.0, 3/3) | 0.667 (1.3/0.0/0.7, 2/3) | B4 > B5 (check B5 valid reps: 2/3) |
| `PC-04` | `petclinic` | `breaking_response_schema` | 1.000 (2/0/0) | 0.167 (0.3/1.0/1.7, 3/3) | 0.333 (0.7/0.0/1.3, 1/3) | B1 > B5 (check B5 valid reps: 1/3) |
| `PC-05` | `petclinic` | `breaking_response_schema` | 1.000 (2/0/0) | 1.000 (2.0/0.0/0.0, 3/3) | 1.000 (2.0/0.0/0.0, 3/3) | 3-way tie |
| `PC-06` | `petclinic` | `behavioral_fallback` | 1.000 (3/0/0) | 0.800 (2.0/0.0/1.0, 3/3) | 1.000 (3.0/0.0/0.0, 3/3) | B5 ties B1, beats B4 on multi-hop recall |
| `PC-07` | `petclinic` | `breaking_input` | 1.000 (2/0/0) | 1.000 (2.0/0.0/0.0, 3/3) | 1.000 (2.0/0.0/0.0, 3/3) | 3-way tie |
| `PC-08` | `petclinic` | `behavioral_fallback` | 1.000 (2/0/0) | 0.667 (1.3/0.0/0.7, 2/3) | 1.000 (2.0/0.0/0.0, 3/3) | B5 ties B1, beats B4 on multi-hop recall |
| `PC-09` | `petclinic` | `non_breaking_negative` | 0.000 (0/2/0) | 0.667 (0.0/0.0/0.0, 2/3) | 1.000 (0.0/0.0/0.0, 3/3) | B5 beats both B1 and B4 |

## 4. Detailed Log of All Validation Failures

| Case | Config | Rep | Category | First Validator Error |
| --- | --- | :---: | --- | --- |
| `OB-03` | `B5_code_graphrag__seed-known__hop-3` | 1 | `quote_mismatch_e_graph_contract` | `response.api_impacts[0].citations[0]: quote not found verbatim in evidence 'E_GRAPH_CONTRACT'` |
| `OB-03` | `B5_code_graphrag__seed-known__hop-2` | 1 | `quote_mismatch_e_graph_contract` | `response.api_impacts[0].citations[0]: quote not found verbatim in evidence 'E_GRAPH_CONTRACT'` |
| `OB-03` | `B5_code_graphrag__seed-semantic__hop-3` | 1 | `ungrounded_dependency_path` | `response.method_impacts[0].dependency_path: path ["checkoutservice::checkoutservice.main.checkoutService#sendOrderConfirmation(context.Conte` |
| `OB-04` | `B5_code_graphrag__seed-semantic__hop-3` | 1 | `quote_mismatch_e_patch` | `response.summary.citations[0]: quote not found verbatim in evidence 'E_PATCH'` |
| `OB-05` | `B5_code_graphrag__seed-known__hop-3` | 1 | `quote_mismatch_e_patch` | `response.summary.citations[0]: quote not found verbatim in evidence 'E_PATCH'` |
| `OB-05` | `B5_code_graphrag__seed-known__hop-1` | 1 | `quote_mismatch_other_evidence` | `response.summary.citations[1]: quote not found verbatim in evidence 'E_GRAPH_H1_02'` |
| `OB-05` | `B5_topology_only__seed-known__hop-3` | 1 | `quote_mismatch_e_patch` | `response.method_impacts[0].citations[1]: quote not found verbatim in evidence 'E_PATCH'` |
| `OB-06` | `B5_code_graphrag__seed-known__hop-3` | 3 | `empty_citations_non_abstention` | `response.api_impacts[1]: empty citations permitted ONLY for pure abstention (all enums unknown, counts null)` |
| `OB-06` | `B5_topology_only__seed-known__hop-3` | 1 | `quote_mismatch_other_evidence` | `response.api_impacts[0].citations[0]: quote not found verbatim in evidence 'E_GRAPH_H3_05'` |
| `OB-07` | `B5_code_graphrag__seed-known__hop-1` | 1 | `quote_mismatch_e_graph_contract` | `response.service_impacts[1].citations[0]: quote not found verbatim in evidence 'E_GRAPH_CONTRACT'` |
| `OB-08` | `B5_code_graphrag__seed-known__hop-2` | 1 | `empty_citations_non_abstention` | `response.api_impacts[0]: empty citations permitted ONLY for pure abstention (all enums unknown, counts null)` |
| `OB-08` | `B5_topology_only__seed-known__hop-3` | 1 | `empty_citations_non_abstention` | `response.api_impacts[0]: empty citations permitted ONLY for pure abstention (all enums unknown, counts null)` |
| `OB-09` | `B4_vector_rag__seed-known__hop-na` | 1 | `quote_mismatch_e_patch` | `response.summary.citations[0]: quote not found verbatim in evidence 'E_PATCH'` |
| `OB-09` | `B5_code_graphrag__seed-known__hop-3` | 2 | `quote_mismatch_e_patch` | `response.summary.citations[0]: quote not found verbatim in evidence 'E_PATCH'` |
| `OB-09` | `B5_code_graphrag__seed-known__hop-3` | 3 | `quote_mismatch_e_patch` | `response.summary.citations[0]: quote not found verbatim in evidence 'E_PATCH'` |
| `OB-09` | `B5_code_graphrag__seed-known__hop-1` | 1 | `quote_mismatch_e_patch` | `response.summary.citations[0]: quote not found verbatim in evidence 'E_PATCH'` |
| `OB-09` | `B5_topology_only__seed-known__hop-3` | 1 | `quote_mismatch_e_patch` | `response.summary.citations[0]: quote not found verbatim in evidence 'E_PATCH'` |
| `PC-03` | `B5_code_graphrag__seed-known__hop-3` | 2 | `quote_mismatch_e_patch` | `response.summary.citations[1]: quote not found verbatim in evidence 'E_PATCH'` |
| `PC-04` | `B5_code_graphrag__seed-known__hop-3` | 1 | `ungrounded_dependency_path` | `response.method_impacts[2].dependency_path: path ["api-gateway::org.springframework.samples.petclinic.api.boundary.web.ApiGatewayController#` |
| `PC-04` | `B5_code_graphrag__seed-known__hop-3` | 2 | `quote_mismatch_other_evidence` | `response.method_impacts[1].citations[0]: quote not found verbatim in evidence 'E_VEC_BACKFILL_23'` |
| `PC-04` | `B5_code_graphrag__seed-known__hop-1` | 1 | `ungrounded_dependency_path` | `response.method_impacts[1].dependency_path: path ["api-gateway::org.springframework.samples.petclinic.api.boundary.web.ApiGatewayController#` |
| `PC-04` | `B5_code_graphrag__seed-known__hop-2` | 1 | `quote_mismatch_other_evidence` | `response.method_impacts[1].citations[0]: quote not found verbatim in evidence 'E_VEC_BACKFILL_23'` |
| `PC-04` | `B5_topology_only__seed-known__hop-3` | 1 | `other_validator_error` | `response.method_impacts[2].dependency_path: must start with entity_id 'api-gateway::org.springframework.samples.petclinic.api.boundary.web.A` |
| `PC-04` | `B5_code_graphrag__seed-semantic__hop-3` | 1 | `ungrounded_dependency_path` | `response.method_impacts[0].dependency_path: path ["api-gateway::org.springframework.samples.petclinic.api.application.VisitsServiceClient#ge` |
| `PC-08` | `B4_vector_rag__seed-known__hop-na` | 3 | `hop_path_length_mismatch` | `response.method_impacts[0]: logical_hops (2) != dependency_path.length - 1 (1)` |
| `PC-09` | `B4_vector_rag__seed-known__hop-na` | 1 | `hop_path_length_mismatch` | `response.method_impacts[0]: logical_hops (2) != dependency_path.length - 1 (1)` |
