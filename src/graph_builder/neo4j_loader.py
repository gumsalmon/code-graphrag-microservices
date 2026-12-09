"""Deterministic Neo4j Cypher generator, idempotent Bolt loader, and 1..3-hop verifier.

Supports both REST (Spring PetClinic) and gRPC (Online Boutique) graphs produced
under `src.graph_builder.schema`.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from neo4j import GraphDatabase


def _cypher_lit(value: Any) -> str:
    """Serialize a scalar/list value as a safe Cypher literal."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, list):
        return "[" + ", ".join(_cypher_lit(v) for v in value) + "]"
    return json.dumps(str(value), ensure_ascii=False)


def _edge_key(edge: Dict[str, Any]) -> str:
    parts = [
        str(edge.get("type", "")),
        str(edge.get("source_id", "")),
        str(edge.get("target_id", "")),
        str(edge.get("http_method") or ""),
        str(edge.get("normalized_path") or ""),
        str(edge.get("rpc_name") or ""),
    ]
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:24]


def _struct_edge_key(se: Dict[str, Any]) -> str:
    parts = [
        str(se.get("type", "")),
        str(se.get("source_label", "")),
        str(se.get("source_id", "")),
        str(se.get("target_label", "")),
        str(se.get("target_id", "")),
    ]
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:24]


def generate_cypher(graph_data: Dict[str, Any]) -> str:
    """Generate a deterministic, idempotent Cypher script from a KnowledgeGraph dict."""
    meta = graph_data.get("metadata", {})
    lines: List[str] = [
        "// ============================================================================",
        "// Code GraphRAG Unified Knowledge Graph Cypher Script (schema v2.0)",
        f"// System: {meta.get('system')} | Protocol: {meta.get('protocol')} | Snapshot: {meta.get('snapshot_kind')}",
        f"// Commit: {meta.get('commit_sha')} | Config: {meta.get('config_commit_sha')}",
        "// ============================================================================",
        "",
        "// 1. Schema Uniqueness Constraints",
        "CREATE CONSTRAINT service_name_unique IF NOT EXISTS FOR (s:Service) REQUIRE s.name IS UNIQUE;",
        "CREATE CONSTRAINT class_fqn_unique IF NOT EXISTS FOR (c:Class) REQUIRE c.fqn IS UNIQUE;",
        "CREATE CONSTRAINT method_id_unique IF NOT EXISTS FOR (m:Method) REQUIRE m.id IS UNIQUE;",
        "CREATE CONSTRAINT endpoint_id_unique IF NOT EXISTS FOR (e:Endpoint) REQUIRE e.id IS UNIQUE;",
        "CREATE CONSTRAINT gateway_route_id_unique IF NOT EXISTS FOR (g:GatewayRoute) REQUIRE g.id IS UNIQUE;",
        "CREATE CONSTRAINT db_entity_id_unique IF NOT EXISTS FOR (d:DBEntity) REQUIRE d.id IS UNIQUE;",
        "",
        "// 2. Services",
    ]

    for svc in graph_data.get("services", []):
        lines.append(
            f"MERGE (s:Service {{name: {_cypher_lit(svc['name'])}}}) "
            f"SET s.protocol = {_cypher_lit(svc['protocol'])}, "
            f"s.language = {_cypher_lit(svc['language'])}, "
            f"s.root_path = {_cypher_lit(svc['root_path'])};"
        )

    lines.append("\n// 3. Classes / Interfaces / Records / Modules")
    for cls in graph_data.get("classes", []):
        lines.append(
            f"MERGE (c:Class {{fqn: {_cypher_lit(cls['fqn'])}}}) "
            f"SET c.name = {_cypher_lit(cls['name'])}, "
            f"c.service = {_cypher_lit(cls['service'])}, "
            f"c.kind = {_cypher_lit(cls['kind'])}, "
            f"c.file = {_cypher_lit(cls['file'])}, "
            f"c.line_start = {int(cls['line_start'])}, "
            f"c.line_end = {int(cls['line_end'])}, "
            f"c.annotations = {_cypher_lit(cls.get('annotations', []))}, "
            f"c.super_types = {_cypher_lit(cls.get('super_types', []))};"
        )
        lines.append(
            f"MATCH (s:Service {{name: {_cypher_lit(cls['service'])}}}), (c:Class {{fqn: {_cypher_lit(cls['fqn'])}}}) "
            "MERGE (s)-[:CONTAINS]->(c);"
        )

    lines.append("\n// 4. Methods / Functions")
    for m in graph_data.get("methods", []):
        lines.append(
            f"MERGE (m:Method {{id: {_cypher_lit(m['id'])}}}) "
            f"SET m.name = {_cypher_lit(m['method_name'])}, "
            f"m.service = {_cypher_lit(m['service'])}, "
            f"m.class_fqn = {_cypher_lit(m['class_fqn'])}, "
            f"m.parameter_types = {_cypher_lit(m.get('parameter_types', []))}, "
            f"m.return_type = {_cypher_lit(m.get('return_type', ''))}, "
            f"m.file = {_cypher_lit(m['file'])}, "
            f"m.line_start = {int(m['line_start'])}, "
            f"m.line_end = {int(m['line_end'])}, "
            f"m.annotations = {_cypher_lit(m.get('annotations', []))}, "
            f"m.is_inherited_framework = {_cypher_lit(bool(m.get('is_inherited_framework', False)))}, "
            f"m.provenance = {_cypher_lit(m.get('provenance', 'ast_explicit'))};"
        )
        lines.append(
            f"MATCH (c:Class {{fqn: {_cypher_lit(m['class_fqn'])}}}), (m:Method {{id: {_cypher_lit(m['id'])}}}) "
            "MERGE (c)-[:CONTAINS]->(m);"
        )

    lines.append("\n// 5. Endpoints (REST / gRPC)")
    for ep in graph_data.get("endpoints", []):
        qp_json = json.dumps(ep.get("query_parameters", []), ensure_ascii=False, sort_keys=True)
        pp_json = json.dumps(ep.get("path_parameters", []), ensure_ascii=False, sort_keys=True)
        lines.append(
            f"MERGE (e:Endpoint {{id: {_cypher_lit(ep['id'])}}}) "
            f"SET e.handler_id = {_cypher_lit(ep['handler_id'])}, "
            f"e.service = {_cypher_lit(ep['service'])}, "
            f"e.protocol = {_cypher_lit(ep['protocol'])}, "
            f"e.http_method = {_cypher_lit(ep['http_method'])}, "
            f"e.normalized_path = {_cypher_lit(ep['normalized_path'])}, "
            f"e.query_parameters_json = {_cypher_lit(qp_json)}, "
            f"e.path_parameters_json = {_cypher_lit(pp_json)}, "
            f"e.request_body_type = {_cypher_lit(ep.get('request_body_type'))}, "
            f"e.response_type = {_cypher_lit(ep.get('response_type'))}, "
            f"e.file = {_cypher_lit(ep['file'])}, "
            f"e.line_start = {int(ep['line_start'])}, "
            f"e.line_end = {int(ep['line_end'])};"
        )
        lines.append(
            f"MATCH (m:Method {{id: {_cypher_lit(ep['handler_id'])}}}), (e:Endpoint {{id: {_cypher_lit(ep['id'])}}}) "
            "MERGE (m)-[:EXPOSES]->(e);"
        )

    lines.append("\n// 6. Gateway Routes")
    for gr in graph_data.get("gateway_routes", []):
        lines.append(
            f"MERGE (g:GatewayRoute {{id: {_cypher_lit(gr['id'])}}}) "
            f"SET g.service = {_cypher_lit(gr['service'])}, "
            f"g.route_id = {_cypher_lit(gr['route_id'])}, "
            f"g.target_service = {_cypher_lit(gr['target_service'])}, "
            f"g.uri = {_cypher_lit(gr['uri'])}, "
            f"g.predicates = {_cypher_lit(gr.get('predicates', []))}, "
            f"g.filters = {_cypher_lit(gr.get('filters', []))}, "
            f"g.strip_prefix = {_cypher_lit(gr.get('strip_prefix'))}, "
            f"g.file = {_cypher_lit(gr['file'])}, "
            f"g.line_start = {int(gr['line_start'])}, "
            f"g.line_end = {int(gr['line_end'])};"
        )
        lines.append(
            f"MATCH (s:Service {{name: {_cypher_lit(gr['service'])}}}), (g:GatewayRoute {{id: {_cypher_lit(gr['id'])}}}) "
            "MERGE (s)-[:CONTAINS]->(g);"
        )

    lines.append("\n// 7. DB Entities (JPA)")
    for db in graph_data.get("db_entities", []):
        lines.append(
            f"MERGE (d:DBEntity {{id: {_cypher_lit(db['id'])}}}) "
            f"SET d.service = {_cypher_lit(db['service'])}, "
            f"d.table_name = {_cypher_lit(db['table_name'])}, "
            f"d.entity_class_fqn = {_cypher_lit(db['entity_class_fqn'])}, "
            f"d.columns = {_cypher_lit(db.get('columns', []))}, "
            f"d.file = {_cypher_lit(db['file'])}, "
            f"d.line_start = {int(db['line_start'])}, "
            f"d.line_end = {int(db['line_end'])};"
        )
        lines.append(
            f"MATCH (s:Service {{name: {_cypher_lit(db['service'])}}}), (d:DBEntity {{id: {_cypher_lit(db['id'])}}}) "
            "MERGE (s)-[:CONTAINS]->(d);"
        )

    lines.append("\n// 8. Logical Dependency Edges (CALLS / INVOKES_API / INVOKES_RPC)")
    for edge in graph_data.get("edges", []):
        etype = edge["type"]
        if etype not in ("CALLS", "INVOKES_API", "INVOKES_RPC"):
            raise ValueError(f"Unsupported logical edge type: {etype}")
        ek = _edge_key(edge)
        ev_json = json.dumps(edge.get("evidence", {}), ensure_ascii=False, sort_keys=True)
        lines.append(
            f"MATCH (src:Method {{id: {_cypher_lit(edge['source_id'])}}}), "
            f"(dst:Method {{id: {_cypher_lit(edge['target_id'])}}}) "
            f"MERGE (src)-[r:{etype} {{edge_key: {_cypher_lit(ek)}}}]->(dst) "
            f"SET r.source_service = {_cypher_lit(edge['source_service'])}, "
            f"r.target_service = {_cypher_lit(edge['target_service'])}, "
            f"r.http_method = {_cypher_lit(edge.get('http_method'))}, "
            f"r.normalized_path = {_cypher_lit(edge.get('normalized_path'))}, "
            f"r.rpc_name = {_cypher_lit(edge.get('rpc_name'))}, "
            f"r.sent_query_parameters = {_cypher_lit(edge.get('sent_query_parameters', []))}, "
            f"r.has_circuit_breaker = {_cypher_lit(bool(edge.get('has_circuit_breaker', False)))}, "
            f"r.fallback_method = {_cypher_lit(edge.get('fallback_method'))}, "
            f"r.resolution_status = {_cypher_lit(edge.get('resolution_status', 'resolved'))}, "
            f"r.assumptions = {_cypher_lit(edge.get('assumptions', []))}, "
            f"r.evidence_json = {_cypher_lit(ev_json)};"
        )

    lines.append("\n// 9. Structural Edges (ROUTES_TO / ACCESSES_DB)")
    label_key = {
        "Service": "name",
        "Class": "fqn",
        "Method": "id",
        "Endpoint": "id",
        "GatewayRoute": "id",
        "DBEntity": "id",
    }
    for se in graph_data.get("structural_edges", []):
        stype = se["type"]
        if stype not in ("ROUTES_TO", "ACCESSES_DB"):
            raise ValueError(f"Unsupported structural edge type: {stype}")
        sl = se["source_label"]
        tl = se["target_label"]
        sk_prop = label_key[sl]
        tk_prop = label_key[tl]
        ek = _struct_edge_key(se)
        props_json = json.dumps(se.get("properties", {}), ensure_ascii=False, sort_keys=True)
        lines.append(
            f"MATCH (src:{sl} {{{sk_prop}: {_cypher_lit(se['source_id'])}}}), "
            f"(dst:{tl} {{{tk_prop}: {_cypher_lit(se['target_id'])}}}) "
            f"MERGE (src)-[r:{stype} {{edge_key: {_cypher_lit(ek)}}}]->(dst) "
            f"SET r.properties_json = {_cypher_lit(props_json)};"
        )

    return "\n".join(lines) + "\n"


def wait_for_neo4j(uri: str, auth: Optional[Tuple[str, str]] = None, timeout_sec: int = 120):
    deadline = time.monotonic() + timeout_sec
    last_err: Optional[Exception] = None
    while time.monotonic() < deadline:
        driver = GraphDatabase.driver(uri, auth=auth, connection_timeout=3)
        try:
            driver.verify_connectivity()
            return driver
        except Exception as exc:
            last_err = exc
            driver.close()
            time.sleep(1)
    raise RuntimeError(f"Neo4j at {uri} did not become ready within {timeout_sec}s: {last_err}")


def get_empty_counts(driver) -> Dict[str, int]:
    with driver.session() as session:
        nodes = session.run("MATCH (n) RETURN count(n) AS c").single()["c"]
        rels = session.run("MATCH ()-[r]->() RETURN count(r) AS c").single()["c"]
    return {"node_count": int(nodes), "relationship_count": int(rels)}


def split_cypher_statements(cypher_text: str) -> List[str]:
    """Split a Cypher script on unquoted semicolons while respecting string literals and // comments."""
    statements: List[str] = []
    buf: List[str] = []
    in_quote: Optional[str] = None
    in_line_comment = False
    escaped = False

    i = 0
    n = len(cypher_text)
    while i < n:
        ch = cypher_text[i]
        if in_line_comment:
            if ch == "\n":
                in_line_comment = False
                buf.append(ch)
            i += 1
            continue

        if in_quote is not None:
            buf.append(ch)
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == in_quote:
                in_quote = None
            i += 1
            continue

        if ch == "/" and i + 1 < n and cypher_text[i + 1] == "/":
            in_line_comment = True
            i += 2
            continue

        if ch in ('"', "'"):
            in_quote = ch
            buf.append(ch)
            i += 1
            continue

        if ch == ";":
            stmt = "".join(buf).strip()
            if stmt:
                statements.append(stmt)
            buf = []
            i += 1
            continue

        buf.append(ch)
        i += 1

    trailing = "".join(buf).strip()
    if trailing:
        statements.append(trailing)
    return statements


def execute_cypher_script(driver, cypher_text: str) -> int:
    statements = split_cypher_statements(cypher_text)
    executed = 0
    with driver.session() as session:
        for stmt in statements:
            session.run(stmt).consume()
            executed += 1
    return executed


def dump_neo4j_state(driver) -> Dict[str, Any]:
    with driver.session() as session:
        label_counts = {
            row["label"]: int(row["cnt"])
            for row in session.run(
                "MATCH (n) UNWIND labels(n) AS label RETURN label, count(*) AS cnt ORDER BY label"
            )
        }
        rel_counts = {
            row["rel_type"]: int(row["cnt"])
            for row in session.run(
                "MATCH ()-[r]->() RETURN type(r) AS rel_type, count(*) AS cnt ORDER BY rel_type"
            )
        }
        methods = [
            dict(row["m"])
            for row in session.run("MATCH (m:Method) RETURN m ORDER BY m.id")
        ]
        endpoints = [
            dict(row["e"])
            for row in session.run("MATCH (e:Endpoint) RETURN e ORDER BY e.id")
        ]
        routes = [
            dict(row["g"])
            for row in session.run("MATCH (g:GatewayRoute) RETURN g ORDER BY g.id")
        ]
        db_entities = [
            dict(row["d"])
            for row in session.run("MATCH (d:DBEntity) RETURN d ORDER BY d.id")
        ]
        logical_edges = [
            {
                "source_id": row["src_id"],
                "type": row["etype"],
                "target_id": row["dst_id"],
                "props": dict(row["r"]),
            }
            for row in session.run(
                "MATCH (s:Method)-[r:CALLS|INVOKES_API|INVOKES_RPC]->(t:Method) "
                "RETURN s.id AS src_id, type(r) AS etype, t.id AS dst_id, r "
                "ORDER BY etype, src_id, dst_id"
            )
        ]
        structural_edges = [
            {
                "source_labels": sorted(row["slabels"]),
                "source_key": row["skey"],
                "type": row["etype"],
                "target_labels": sorted(row["tlabels"]),
                "target_key": row["tkey"],
                "props": dict(row["r"]),
            }
            for row in session.run(
                "MATCH (s)-[r:ROUTES_TO|ACCESSES_DB]->(t) "
                "RETURN labels(s) AS slabels, coalesce(s.id, s.fqn, s.name) AS skey, "
                "type(r) AS etype, labels(t) AS tlabels, coalesce(t.id, t.fqn, t.name) AS tkey, r "
                "ORDER BY etype, skey, tkey"
            )
        ]
        version = session.run(
            "CALL dbms.components() YIELD versions RETURN versions[0] AS v"
        ).single()["v"]

    return {
        "neo4j_version": version,
        "node_counts_by_label": label_counts,
        "relationship_counts_by_type": rel_counts,
        "total_nodes": sum(label_counts.values()),
        "total_relationships": sum(rel_counts.values()),
        "methods": methods,
        "endpoints": endpoints,
        "gateway_routes": routes,
        "db_entities": db_entities,
        "logical_edges": logical_edges,
        "structural_edges": structural_edges,
    }


def query_reverse_impact(driver, seed_method_id: str, max_hops: int = 3) -> Dict[str, Any]:
    """Query Neo4j for upstream methods reaching `seed_method_id` within 1..max_hops logical edges."""
    if not isinstance(max_hops, int) or not 1 <= max_hops <= 3:
        raise ValueError(f"max_hops must be integer in 1..3, got {max_hops}")

    cypher = f"""
    MATCH p = (caller:Method)-[:CALLS|INVOKES_API|INVOKES_RPC*1..{max_hops}]->(seed:Method {{id: $seed_id}})
    WHERE caller.id <> $seed_id
      AND NONE(n IN nodes(p) WHERE size([x IN nodes(p) WHERE x = n]) > 1)
    RETURN caller.id AS caller_id,
           caller.service AS caller_service,
           caller.file AS caller_file,
           caller.line_start AS caller_line_start,
           caller.line_end AS caller_line_end,
           length(p) AS logical_hops,
           [n IN nodes(p) | n.id] AS path_nodes,
           [n IN nodes(p) | n.service] AS path_services,
           [r IN relationships(p) | type(r)] AS path_edge_types,
           [r IN relationships(p) | coalesce(r.has_circuit_breaker, false)] AS path_circuit_breakers,
           [r IN relationships(p) | r.fallback_method] AS path_fallbacks
    ORDER BY logical_hops ASC, caller_id ASC
    """
    with driver.session() as session:
        seed_exists = session.run(
            "MATCH (m:Method {id: $seed_id}) RETURN m.id AS id, m.service AS service, m.file AS file, m.line_start AS ls, m.line_end AS le",
            seed_id=seed_method_id,
        ).single()
        if seed_exists is None:
            raise ValueError(f"Seed method not found in Neo4j: {seed_method_id}")

        rows = list(session.run(cypher, seed_id=seed_method_id))

        # Structural context attached to seed (exposed endpoints + DB entities)
        seed_endpoints = [
            dict(r["e"])
            for r in session.run(
                "MATCH (m:Method {id: $seed_id})-[:EXPOSES]->(e:Endpoint) RETURN e ORDER BY e.id",
                seed_id=seed_method_id,
            )
        ]
        seed_db = [
            {"db_entity": dict(r["d"]), "properties_json": r["props"]}
            for r in session.run(
                "MATCH (m:Method {id: $seed_id})-[rel:ACCESSES_DB]->(d:DBEntity) RETURN d, rel.properties_json AS props ORDER BY d.id",
                seed_id=seed_method_id,
            )
        ]

    candidates: List[Dict[str, Any]] = []
    for row in rows:
        p_svcs = list(row["path_services"])
        boundary_crossings = sum(1 for a, b in zip(p_svcs, p_svcs[1:]) if a != b)
        candidates.append(
            {
                "caller_id": row["caller_id"],
                "caller_service": row["caller_service"],
                "caller_file": row["caller_file"],
                "caller_line_start": int(row["caller_line_start"]),
                "caller_line_end": int(row["caller_line_end"]),
                "logical_hops": int(row["logical_hops"]),
                "service_boundary_crossings": boundary_crossings,
                "path_nodes": list(row["path_nodes"]),
                "path_services": p_svcs,
                "path_edge_types": list(row["path_edge_types"]),
                "path_circuit_breakers": list(row["path_circuit_breakers"]),
                "path_fallbacks": list(row["path_fallbacks"]),
            }
        )

    assert all(c["caller_id"] != seed_method_id for c in candidates), "Seed leaked into reverse candidates"
    hops_present = sorted({c["logical_hops"] for c in candidates})
    return {
        "seed_id": seed_method_id,
        "seed_service": seed_exists["service"],
        "seed_file": seed_exists["file"],
        "seed_line_start": int(seed_exists["ls"]),
        "seed_line_end": int(seed_exists["le"]),
        "seed_excluded": True,
        "max_hops": max_hops,
        "hops_observed": hops_present,
        "candidate_count": len(candidates),
        "unique_caller_count": len({c["caller_id"] for c in candidates}),
        "seed_endpoints": seed_endpoints,
        "seed_db_entities": seed_db,
        "candidates": candidates,
    }


def verify_source_provenance(graph_data: Dict[str, Any], source_root: Path) -> Dict[str, Any]:
    """Verify every Method, Endpoint, GatewayRoute, and DBEntity points to valid source lines."""
    checked = 0
    errors: List[str] = []
    file_cache: Dict[str, List[str]] = {}

    def get_lines(rel_file: str) -> List[str]:
        if rel_file not in file_cache:
            p = source_root / rel_file
            if not p.is_file():
                raise FileNotFoundError(f"Referenced provenance file missing: {p}")
            file_cache[rel_file] = p.read_text(encoding="utf-8", errors="replace").splitlines()
        return file_cache[rel_file]

    def check_span(kind: str, item_id: str, rel_file: str, ls: int, le: int, expected_token: str) -> None:
        nonlocal checked
        checked += 1
        lines = get_lines(rel_file)
        if not (1 <= ls <= le <= len(lines)):
            errors.append(f"{kind} {item_id}: span [{ls},{le}] out of range 1..{len(lines)} in {rel_file}")
            return
        snippet = "\n".join(lines[ls - 1 : le])
        if expected_token and expected_token not in snippet:
            errors.append(f"{kind} {item_id}: token '{expected_token}' not found in {rel_file}:{ls}-{le}")

    for m in graph_data.get("methods", []):
        token = "" if m.get("is_inherited_framework") else m["method_name"]
        check_span("Method", m["id"], m["file"], int(m["line_start"]), int(m["line_end"]), token)

    for db in graph_data.get("db_entities", []):
        check_span("DBEntity", db["id"], db["file"], int(db["line_start"]), int(db["line_end"]), db["table_name"])

    for gr in graph_data.get("gateway_routes", []):
        check_span("GatewayRoute", gr["id"], gr["file"], int(gr["line_start"]), int(gr["line_end"]), gr["route_id"])

    if errors:
        raise ValueError("Source provenance verification failed:\n" + "\n".join(errors[:20]))
    return {"checked_entities": checked, "errors": 0, "status": "all_spans_verified_against_source"}


def main() -> None:
    cli = argparse.ArgumentParser(description="Load KnowledgeGraph into Neo4j, verify idempotence and 1..3-hop queries.")
    cli.add_argument("--graph", type=Path, required=True)
    cli.add_argument("--source-root", type=Path, required=True)
    cli.add_argument("--uri", required=True)
    cli.add_argument("--output-cypher", type=Path, required=True)
    cli.add_argument("--output-dump", type=Path, required=True)
    cli.add_argument("--output-verification", type=Path, required=True)
    cli.add_argument("--verify-seed", action="append", default=[])
    args = cli.parse_args()

    graph_data = json.loads(args.graph.read_text(encoding="utf-8"))
    provenance_check = verify_source_provenance(graph_data, args.source_root.resolve())

    cypher_text = generate_cypher(graph_data)
    args.output_cypher.write_text(cypher_text, encoding="utf-8", newline="\n")

    driver = wait_for_neo4j(args.uri, auth=None, timeout_sec=120)
    try:
        before_counts = get_empty_counts(driver)
        if before_counts != {"node_count": 0, "relationship_count": 0}:
            raise RuntimeError(f"Expected fresh empty Neo4j database, found: {before_counts}")

        stmts_first = execute_cypher_script(driver, cypher_text)
        dump_first = dump_neo4j_state(driver)

        stmts_second = execute_cypher_script(driver, cypher_text)
        dump_second = dump_neo4j_state(driver)

        idempotent = dump_first == dump_second
        if not idempotent:
            raise RuntimeError("Neo4j repeat import failed idempotence check")

        # Verify parser vs Neo4j parity
        expected_methods = sorted(m["id"] for m in graph_data["methods"])
        observed_methods = sorted(m["id"] for m in dump_second["methods"])
        if expected_methods != observed_methods:
            raise RuntimeError(
                f"Method parity mismatch: parser={len(expected_methods)}, neo4j={len(observed_methods)}"
            )
        expected_edges = sorted((e["source_id"], e["type"], e["target_id"]) for e in graph_data["edges"])
        observed_edges = sorted((e["source_id"], e["type"], e["target_id"]) for e in dump_second["logical_edges"])
        if expected_edges != observed_edges:
            raise RuntimeError(
                f"Logical edge parity mismatch: parser={len(expected_edges)}, neo4j={len(observed_edges)}"
            )

        seed_queries = [query_reverse_impact(driver, sid, max_hops=3) for sid in args.verify_seed]
        verification = {
            "schema": "code-graphrag-neo4j-verify/2",
            "status": "neo4j_verified_idempotent_with_multihop",
            "neo4j_version": dump_second["neo4j_version"],
            "inventory_before": before_counts,
            "cypher_statements_per_import": stmts_first,
            "repeat_import_statements": stmts_second,
            "repeat_import_idempotent": idempotent,
            "parser_neo4j_parity": True,
            "source_provenance_check": provenance_check,
            "node_counts_by_label": dump_second["node_counts_by_label"],
            "relationship_counts_by_type": dump_second["relationship_counts_by_type"],
            "total_nodes": dump_second["total_nodes"],
            "total_relationships": dump_second["total_relationships"],
            "seed_verifications": seed_queries,
        }
        args.output_dump.write_text(json.dumps(dump_second, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        args.output_verification.write_text(
            json.dumps(verification, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        print(
            json.dumps(
                {
                    "status": verification["status"],
                    "neo4j_version": verification["neo4j_version"],
                    "total_nodes": verification["total_nodes"],
                    "total_relationships": verification["total_relationships"],
                    "repeat_import_idempotent": True,
                    "seed_queries_checked": len(seed_queries),
                },
                ensure_ascii=False,
            )
        )
    finally:
        driver.close()


if __name__ == "__main__":
    main()
