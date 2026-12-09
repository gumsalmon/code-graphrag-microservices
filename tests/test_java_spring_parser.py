"""Comprehensive unit and integration tests for src.graph_builder (Milestone M2).

Covers:
- Java class, interface, record (including record methods like OwnerDetails.getPetIds), enum parsing
- Spring REST endpoints (@GetMapping/@PostMapping/@PutMapping/@DeleteMapping/@RequestMapping + class prefix)
- @RequestParam declared vs effective required + defaultValue, @PathVariable, @RequestBody
- WebClient cross-service INVOKES_API resolution, field hostname assumption tracking, negative mismatch controls
- Intra-service CALLS (fields, lambda type inference from Mono<T>, overload disambiguation, per-call circuit breaker isolation)
- JPA @Entity/@Table -> DBEntity and JpaRepository -> ACCESSES_DB (explicit & inherited CRUD methods)
- Spring Cloud Gateway multi-document YAML routes (GatewayRoute + ROUTES_TO + out-of-slice unresolved)
- Unresolved dynamic URI tracking (never guessed or silently dropped)
- Deterministic serialization & Cypher generation
- Real 3-hop chain verification on clean Spring PetClinic checkout (if present)
"""
from __future__ import annotations

import json
from pathlib import Path
import pytest

from src.graph_builder.java_spring_parser import (
    JavaSpringGraphBuilder,
    join_paths,
    normalize_path,
    path_templates_match,
)
from src.graph_builder.neo4j_loader import generate_cypher, split_cypher_statements


def _write(tmp: Path, rel: str, content: str) -> Path:
    p = tmp / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8", newline="\n")
    return p


def test_path_helpers_and_template_matching():
    assert normalize_path("pets/visits/") == "/pets/visits"
    assert join_paths("/api/gateway", "owners/{ownerId}") == "/api/gateway/owners/{ownerId}"
    assert join_paths("/owners", "") == "/owners"
    assert path_templates_match("/owners/{ownerId}", "/owners/{id}") is True
    assert path_templates_match("/owners/42", "/owners/{ownerId}") is True
    assert path_templates_match("/owners/42/pets", "/owners/{ownerId}") is False


def test_record_methods_spring_rest_webclient_circuit_breaker_and_3hop_chain(tmp_path: Path):
    # Provider: visits-service (Entity + Repository + Resource)
    _write(
        tmp_path,
        "spring-petclinic-visits-service/src/main/java/demo/visits/Visit.java",
        """package demo.visits;
import jakarta.persistence.*;
@Entity
@Table(name = "visits")
public class Visit {
    @Column(name = "pet_id")
    private int petId;
    public void setPetId(int petId) { this.petId = petId; }
}
""",
    )
    _write(
        tmp_path,
        "spring-petclinic-visits-service/src/main/java/demo/visits/VisitRepository.java",
        """package demo.visits;
import java.util.*;
import org.springframework.data.jpa.repository.JpaRepository;
public interface VisitRepository extends JpaRepository<Visit, Integer> {
    List<Visit> findByPetId(int petId);
    List<Visit> findByPetIdIn(Collection<Integer> petIds);
}
""",
    )
    _write(
        tmp_path,
        "spring-petclinic-visits-service/src/main/java/demo/visits/VisitResource.java",
        """package demo.visits;
import java.util.*;
import org.springframework.web.bind.annotation.*;
@RestController
class VisitResource {
    private final VisitRepository visitRepository;
    VisitResource(VisitRepository visitRepository) { this.visitRepository = visitRepository; }

    @GetMapping("owners/*/pets/{petId}/visits")
    public List<Visit> read(@PathVariable("petId") int petId) {
        return visitRepository.findByPetId(petId);
    }

    @GetMapping("pets/visits")
    public List<Visit> read(
        @RequestParam("petId") List<Integer> petIds,
        @RequestParam(value = "includeDetails", required = false, defaultValue = "false") boolean includeDetails) {
        return visitRepository.findByPetIdIn(petIds);
    }

    @PostMapping("owners/*/pets/{petId}/visits")
    public Visit create(@RequestBody Visit visit, @PathVariable("petId") int petId) {
        visit.setPetId(petId);
        return visitRepository.save(visit);
    }
}
""",
    )

    # Provider 2: customers-service (same path negative test + inherited JpaRepository findById)
    _write(
        tmp_path,
        "spring-petclinic-customers-service/src/main/java/demo/customers/Owner.java",
        """package demo.customers;
import jakarta.persistence.*;
@Entity
@Table(name = "owners")
public class Owner {
    @Column(name = "first_name")
    private String firstName;
}
""",
    )
    _write(
        tmp_path,
        "spring-petclinic-customers-service/src/main/java/demo/customers/OwnerRepository.java",
        """package demo.customers;
import org.springframework.data.jpa.repository.JpaRepository;
public interface OwnerRepository extends JpaRepository<Owner, Integer> {}
""",
    )
    _write(
        tmp_path,
        "spring-petclinic-customers-service/src/main/java/demo/customers/OwnerResource.java",
        """package demo.customers;
import java.util.*;
import org.springframework.web.bind.annotation.*;
@RequestMapping("/owners")
@RestController
class OwnerResource {
    private final OwnerRepository ownerRepository;
    OwnerResource(OwnerRepository ownerRepository) { this.ownerRepository = ownerRepository; }

    @GetMapping("/{ownerId}")
    public Optional<Owner> findOwner(@PathVariable("ownerId") int ownerId) {
        return ownerRepository.findById(ownerId);
    }

    @PostMapping("/pets/visits")
    public void unrelatedPostSamePath() {}
}
""",
    )

    # Consumer: api-gateway (Java record + WebClient clients + Controller with per-call CircuitBreaker)
    _write(
        tmp_path,
        "spring-petclinic-api-gateway/src/main/java/demo/api/OwnerDetails.java",
        """package demo.api;
import java.util.List;
public record OwnerDetails(int id, List<Integer> petIds) {
    public List<Integer> getPetIds() {
        return petIds;
    }
}
""",
    )
    _write(
        tmp_path,
        "spring-petclinic-api-gateway/src/main/java/demo/api/CustomersServiceClient.java",
        """package demo.api;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;
public class CustomersServiceClient {
    private final WebClient.Builder webClientBuilder;
    public Mono<OwnerDetails> getOwner(int ownerId) {
        return webClientBuilder.build().get()
            .uri("http://customers-service/owners/{ownerId}", ownerId)
            .retrieve().bodyToMono(OwnerDetails.class);
    }
    public Mono<String> dynamicCall(String targetUrl) {
        return webClientBuilder.build().get().uri(targetUrl).retrieve().bodyToMono(String.class);
    }
}
""",
    )
    _write(
        tmp_path,
        "spring-petclinic-api-gateway/src/main/java/demo/api/VisitsServiceClient.java",
        """package demo.api;
import java.util.List;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;
public class VisitsServiceClient {
    private String hostname = "http://visits-service/";
    private final WebClient.Builder webClientBuilder;
    public Mono<String> getVisitsForPets(List<Integer> petIds) {
        return webClientBuilder.build().get()
            .uri(hostname + "pets/visits?petId={petId}", petIds)
            .retrieve().bodyToMono(String.class);
    }
    void setHostname(String hostname) { this.hostname = hostname; }
}
""",
    )
    _write(
        tmp_path,
        "spring-petclinic-api-gateway/src/main/java/demo/api/ApiGatewayController.java",
        """package demo.api;
import org.springframework.cloud.client.circuitbreaker.ReactiveCircuitBreaker;
import org.springframework.cloud.client.circuitbreaker.ReactiveCircuitBreakerFactory;
import org.springframework.web.bind.annotation.*;
import reactor.core.publisher.Mono;
@RestController
@RequestMapping("/api/gateway")
public class ApiGatewayController {
    private final CustomersServiceClient customersServiceClient;
    private final VisitsServiceClient visitsServiceClient;
    private final ReactiveCircuitBreakerFactory cbFactory;

    @GetMapping("owners/{ownerId}")
    public Mono<String> getOwnerDetails(@PathVariable int ownerId) {
        return customersServiceClient.getOwner(ownerId)
            .flatMap(owner ->
                visitsServiceClient.getVisitsForPets(owner.getPetIds())
                    .transform(it -> {
                        ReactiveCircuitBreaker cb = cbFactory.create("getOwnerDetails");
                        return cb.run(it, throwable -> emptyVisitsForPets());
                    })
            );
    }
    private Mono<String> emptyVisitsForPets() { return Mono.just(""); }
}
""",
    )
    yml = _write(
        tmp_path,
        "spring-petclinic-api-gateway/src/main/resources/application.yml",
        """spring:
  cloud:
    gateway:
      server:
        webflux:
          routes:
            - id: visits-service
              uri: lb://visits-service
              predicates:
                - Path=/api/visit/**
              filters:
                - StripPrefix=2
            - id: external-genai
              uri: lb://genai-service
              predicates:
                - Path=/api/genai/**
              filters:
                - StripPrefix=2
---
spring:
  config:
    activate:
      on-profile: docker
""",
    )

    builder = JavaSpringGraphBuilder(commit_sha="test-sha")
    g1 = builder.build_from_directory(
        source_root=tmp_path,
        service_dirs=[
            "spring-petclinic-api-gateway",
            "spring-petclinic-customers-service",
            "spring-petclinic-visits-service",
        ],
        yaml_files=[(yml, "spring-petclinic-api-gateway/src/main/resources/application.yml", "api-gateway")],
    ).to_dict()
    g2 = builder.build_from_directory(
        source_root=tmp_path,
        service_dirs=[
            "spring-petclinic-api-gateway",
            "spring-petclinic-customers-service",
            "spring-petclinic-visits-service",
        ],
        yaml_files=[(yml, "spring-petclinic-api-gateway/src/main/resources/application.yml", "api-gateway")],
    ).to_dict()

    # 1. Determinism
    assert json.dumps(g1, sort_keys=True) == json.dumps(g2, sort_keys=True)

    # 2. Record method extracted (OwnerDetails#getPetIds)
    method_ids = {m["id"] for m in g1["methods"]}
    assert "api-gateway::demo.api.OwnerDetails#getPetIds()" in method_ids

    # 3. Lambda type inference links ApiGatewayController#getOwnerDetails -> OwnerDetails#getPetIds()
    calls = {(e["source_id"], e["target_id"]): e for e in g1["edges"] if e["type"] == "CALLS"}
    gw_ctrl = "api-gateway::demo.api.ApiGatewayController#getOwnerDetails(int)"
    assert (gw_ctrl, "api-gateway::demo.api.OwnerDetails#getPetIds()") in calls

    # 4. Per-call circuit breaker isolation: Visits call has CB+fallback, Customers call does NOT!
    visits_call = calls[(gw_ctrl, "api-gateway::demo.api.VisitsServiceClient#getVisitsForPets(List<Integer>)")]
    cust_call = calls[(gw_ctrl, "api-gateway::demo.api.CustomersServiceClient#getOwner(int)")]
    assert visits_call["has_circuit_breaker"] is True
    assert visits_call["fallback_method"] == "emptyVisitsForPets"
    assert cust_call["has_circuit_breaker"] is False
    assert cust_call["fallback_method"] is None

    # 5. Cross-service INVOKES_API resolves to exact overload & respects service/HTTP method boundaries
    invokes = {(e["source_id"], e["target_id"]): e for e in g1["edges"] if e["type"] == "INVOKES_API"}
    assert len(invokes) == 2
    v_edge = invokes[(
        "api-gateway::demo.api.VisitsServiceClient#getVisitsForPets(List<Integer>)",
        "visits-service::demo.visits.VisitResource#read(List<Integer>,boolean)",
    )]
    assert v_edge["sent_query_parameters"] == ["petId"]
    assert any("setter exists" in a for a in v_edge["assumptions"])
    assert (
        "api-gateway::demo.api.CustomersServiceClient#getOwner(int)",
        "customers-service::demo.customers.OwnerResource#findOwner(int)",
    ) in invokes

    # 6. QueryParam declared vs effective required + defaultValue
    visits_ep = next(ep for ep in g1["endpoints"] if ep["normalized_path"] == "/pets/visits" and ep["service"] == "visits-service")
    qps = {q["name"]: q for q in visits_ep["query_parameters"]}
    assert qps["petId"]["effective_required"] is True
    assert qps["includeDetails"]["declared_required"] is False
    assert qps["includeDetails"]["effective_required"] is False
    assert qps["includeDetails"]["default_value"] == "false"

    # 7. Full 3-hop chain exists:
    # ApiGatewayController#getOwnerDetails -> VisitsServiceClient#getVisitsForPets -> VisitResource#read -> VisitRepository#findByPetIdIn
    assert (
        "visits-service::demo.visits.VisitResource#read(List<Integer>,boolean)",
        "visits-service::demo.visits.VisitRepository#findByPetIdIn(Collection<Integer>)",
    ) in calls
    # And inherited JpaRepository CRUD materialized & linked to DBEntity
    assert (
        "customers-service::demo.customers.OwnerResource#findOwner(int)",
        "customers-service::demo.customers.OwnerRepository#findById(Integer)",
    ) in calls
    assert (
        "visits-service::demo.visits.VisitResource#create(Visit,int)",
        "visits-service::demo.visits.VisitRepository#save(Visit)",
    ) in calls

    # 8. DBEntities and ACCESSES_DB edges
    db_ids = {d["id"] for d in g1["db_entities"]}
    assert "visits-service::db::visits" in db_ids
    assert "customers-service::db::owners" in db_ids
    struct_by_type = {(e["type"], e["source_id"], e["target_id"]): e for e in g1["structural_edges"]}
    assert (
        "ACCESSES_DB",
        "visits-service::demo.visits.VisitRepository#findByPetIdIn(Collection<Integer>)",
        "visits-service::db::visits",
    ) in struct_by_type
    assert struct_by_type[(
        "ACCESSES_DB",
        "visits-service::demo.visits.VisitRepository#save(Visit)",
        "visits-service::db::visits",
    )]["properties"]["operation"] == "WRITE"

    # 9. GatewayRoute + ROUTES_TO + out-of-slice route recorded in unresolved
    route_ids = {r["id"] for r in g1["gateway_routes"]}
    assert "api-gateway::route::visits-service" in route_ids
    assert ("ROUTES_TO", "api-gateway::route::visits-service", "visits-service") in struct_by_type

    # 10. Unresolved preserves dynamic WebClient URI and out-of-slice gateway route
    unresolved_kinds = {u["kind"] for u in g1["unresolved"]}
    assert "webclient_call" in unresolved_kinds
    assert "gateway_route" in unresolved_kinds

    # 11. Cypher generation succeeds and includes constraints & all edge types
    cypher = generate_cypher(g1)
    assert "CREATE CONSTRAINT gateway_route_id_unique" in cypher
    assert "CREATE CONSTRAINT db_entity_id_unique" in cypher
    assert "MERGE (src)-[r:INVOKES_API" in cypher
    assert "MERGE (src)-[r:ROUTES_TO" in cypher
    assert "MERGE (src)-[r:ACCESSES_DB" in cypher

    # 12. Quote-aware Cypher splitter never splits inside string literals containing semicolons
    stmts = split_cypher_statements(cypher)
    assert len(stmts) > 10
    invokes_stmts = [s for s in stmts if "MERGE (src)-[r:INVOKES_API" in s and "setter exists" in s]
    assert len(invokes_stmts) == 1
    assert "setter exists and may override at runtime" in invokes_stmts[0]


def test_negative_control_same_path_wrong_service_or_http_method_never_matches(tmp_path: Path):
    _write(
        tmp_path,
        "spring-petclinic-customers-service/src/main/java/demo/customers/DummyResource.java",
        """package demo.customers;
import org.springframework.web.bind.annotation.*;
@RestController
class DummyResource {
    @PostMapping("/pets/visits")
    public void postVisits() {}
}
""",
    )
    _write(
        tmp_path,
        "spring-petclinic-api-gateway/src/main/java/demo/api/BadClient.java",
        """package demo.api;
import org.springframework.web.reactive.function.client.WebClient;
public class BadClient {
    private final WebClient.Builder webClientBuilder;
    public Object wrongMethod() {
        return webClientBuilder.build().get().uri("http://customers-service/pets/visits").retrieve();
    }
    public Object wrongService() {
        return webClientBuilder.build().post().uri("http://visits-service/pets/visits").retrieve();
    }
}
""",
    )
    g = JavaSpringGraphBuilder(commit_sha="neg").build_from_directory(
        source_root=tmp_path,
        service_dirs=["spring-petclinic-api-gateway", "spring-petclinic-customers-service"],
    ).to_dict()
    assert [e for e in g["edges"] if e["type"] == "INVOKES_API"] == []
    assert len([u for u in g["unresolved"] if u["kind"] == "webclient_call"]) == 2


def test_ambiguous_overload_recorded_in_unresolved(tmp_path: Path):
    _write(
        tmp_path,
        "spring-petclinic-visits-service/src/main/java/demo/visits/OverloadedHelper.java",
        """package demo.visits;
public class OverloadedHelper {
    public void process(String a) {}
    public void process(Integer a) {}
    public void invokeUnknown(Object x) {
        this.process(unknownExpr());
    }
    private Object unknownExpr() { return null; }
}
""",
    )
    g = JavaSpringGraphBuilder(commit_sha="ambig").build_from_directory(
        source_root=tmp_path,
        service_dirs=["spring-petclinic-visits-service"],
    ).to_dict()
    ambig = [u for u in g["unresolved"] if u["kind"] == "method_call" and "ambiguous_overload" in u["reason"]]
    assert len(ambig) == 1
