"""Whole-slice AST-aware ChromaDB offline indexer for Spring PetClinic & Online Boutique.

Invariants (AGENTS.md):
- Strictly offline (`--network none`), read-only ONNX model cache (`all-MiniLM-L6-v2`),
  archive SHA-256 verified before loading (`ONNXMiniLM_L6_V2._download` blocked).
- Indexes the ENTIRE analyzed multi-service slice (every explicit Method, Endpoint,
  GatewayRoute, DBEntity, and Protobuf contract block) so Vector-RAG operates on a
  realistic whole-repository corpus rather than a 3-file toy subset.
- Computes exact offline `tiktoken` (`cl100k_base`) token counts for every chunk.
- Reopens the persisted ChromaDB store to verify retrieval determinism.
"""
from __future__ import annotations

import hashlib
import json
import tarfile
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import chromadb
from chromadb.utils.embedding_functions.onnx_mini_lm_l6_v2 import ONNXMiniLM_L6_V2
import tiktoken

ONNX_ARCHIVE_SHA256 = "913d7300ceae3b2dbc2c50d1de4baacab4be7b9380491c27fab7418616a16ec3"
ONNX_REQUIRED_FILES = (
    "config.json",
    "model.onnx",
    "special_tokens_map.json",
    "tokenizer_config.json",
    "tokenizer.json",
    "vocab.txt",
)
TIKTOKEN_ENCODING = "cl100k_base"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_text(text: str) -> str:
    return sha256_bytes(text.encode("utf-8"))


def get_offline_tokenizer() -> tiktoken.Encoding:
    return tiktoken.get_encoding(TIKTOKEN_ENCODING)


def count_tokens(text: str, enc: Optional[tiktoken.Encoding] = None) -> int:
    tokenizer = enc or get_offline_tokenizer()
    return len(tokenizer.encode(text))


@dataclass
class CodeChunk:
    chunk_id: str
    kind: str  # method | endpoint | gateway_route | db_entity | proto_contract
    entity_id: str
    service: str
    file: str
    line_start: int
    line_end: int
    document: str
    tokens: int
    content_sha256: str


def verify_offline_onnx_cache() -> Dict[str, Any]:
    """Verify the pinned ONNX archive and extracted files match bit-for-bit without downloading."""
    cache_dir = Path(ONNXMiniLM_L6_V2.DOWNLOAD_PATH)
    archive_path = cache_dir / "onnx.tar.gz"
    if not archive_path.is_file():
        raise FileNotFoundError(f"Pinned ONNX archive missing in cache: {archive_path}")
    actual_archive_sha = sha256_bytes(archive_path.read_bytes())
    if actual_archive_sha != ONNX_ARCHIVE_SHA256:
        raise ValueError(
            f"ONNX archive SHA-256 mismatch: expected {ONNX_ARCHIVE_SHA256}, got {actual_archive_sha}"
        )

    extracted_dir = cache_dir / ONNXMiniLM_L6_V2.EXTRACTED_FOLDER_NAME
    extracted_hashes: Dict[str, str] = {}
    with tarfile.open(archive_path, "r:gz") as tar:
        for fname in ONNX_REQUIRED_FILES:
            fpath = extracted_dir / fname
            if not fpath.is_file():
                raise FileNotFoundError(f"Missing extracted ONNX model file: {fpath}")
            disk_sha = sha256_bytes(fpath.read_bytes())
            member = tar.getmember(f"{ONNXMiniLM_L6_V2.EXTRACTED_FOLDER_NAME}/{fname}")
            h = hashlib.sha256()
            with tar.extractfile(member) as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    h.update(block)
            if h.hexdigest() != disk_sha:
                raise ValueError(f"Extracted ONNX file differs from pinned archive: {fname}")
            extracted_hashes[fname] = disk_sha

    return {
        "model": "all-MiniLM-L6-v2",
        "archive_sha256": actual_archive_sha,
        "extracted_files_sha256": extracted_hashes,
    }


def _read_lines(source_root: Path, rel_file: str, cache: Dict[str, List[str]]) -> List[str]:
    if rel_file not in cache:
        abs_p = source_root / rel_file
        if not abs_p.is_file():
            raise FileNotFoundError(f"Source file missing for chunking: {abs_p}")
        cache[rel_file] = abs_p.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n").splitlines()
    return cache[rel_file]


def build_whole_slice_chunks(
    graph_data: Dict[str, Any],
    source_root: Path,
    proto_rel_path: Optional[str] = None,
) -> List[CodeChunk]:
    """Construct deterministic AST-aligned source chunks covering the entire analyzed microservice slice."""
    enc = get_offline_tokenizer()
    file_cache: Dict[str, List[str]] = {}
    chunks: List[CodeChunk] = []
    seen_ids: set[str] = set()

    def add_chunk(
        chunk_id: str,
        kind: str,
        entity_id: str,
        service: str,
        rel_file: str,
        ls: int,
        le: int,
        raw_code: str,
    ) -> None:
        if chunk_id in seen_ids:
            return
        seen_ids.add(chunk_id)
        header = f"// File: {rel_file} | Service: {service} | Kind: {kind} | ID: {entity_id} | Lines: {ls}-{le}"
        doc = f"{header}\n{raw_code.rstrip()}"
        chunks.append(
            CodeChunk(
                chunk_id=chunk_id,
                kind=kind,
                entity_id=entity_id,
                service=service,
                file=rel_file,
                line_start=ls,
                line_end=le,
                document=doc,
                tokens=count_tokens(doc, enc),
                content_sha256=sha256_text(doc),
            )
        )

    # 1. All explicit Method/Function chunks across all services in the slice
    for m in sorted(graph_data.get("methods", []), key=lambda x: x["id"]):
        if m.get("is_inherited_framework", False):
            continue
        lines = _read_lines(source_root, m["file"], file_cache)
        ls = max(1, int(m["line_start"]))
        le = min(len(lines), int(m["line_end"]))
        snippet = "\n".join(lines[ls - 1 : le])
        add_chunk(
            chunk_id=f"chunk::method::{m['id']}",
            kind="method",
            entity_id=m["id"],
            service=m["service"],
            rel_file=m["file"],
            ls=ls,
            le=le,
            raw_code=snippet,
        )

    # 2. GatewayRoute YAML chunks
    for gr in sorted(graph_data.get("gateway_routes", []), key=lambda x: x["id"]):
        lines = _read_lines(source_root, gr["file"], file_cache)
        ls = max(1, int(gr["line_start"]))
        le = min(len(lines), int(gr["line_end"]))
        snippet = "\n".join(lines[ls - 1 : le])
        add_chunk(
            chunk_id=f"chunk::gateway_route::{gr['id']}",
            kind="gateway_route",
            entity_id=gr["id"],
            service=gr["service"],
            rel_file=gr["file"],
            ls=ls,
            le=le,
            raw_code=snippet,
        )

    # 3. DBEntity JPA chunks (class header + column annotations)
    for db in sorted(graph_data.get("db_entities", []), key=lambda x: x["id"]):
        lines = _read_lines(source_root, db["file"], file_cache)
        ls = max(1, int(db["line_start"]))
        # Include entity class header and field declarations up to line_end (capped to keep entity summary focused)
        le = min(len(lines), int(db["line_end"]), ls + 45)
        snippet = "\n".join(lines[ls - 1 : le])
        add_chunk(
            chunk_id=f"chunk::db_entity::{db['id']}",
            kind="db_entity",
            entity_id=db["id"],
            service=db["service"],
            rel_file=db["file"],
            ls=ls,
            le=le,
            raw_code=snippet,
        )

    # 4. Protobuf contract service/message chunks (for gRPC systems)
    if proto_rel_path:
        proto_abs = source_root / proto_rel_path
        if proto_abs.is_file():
            from src.graph_builder.proto_parser import parse_proto_file

            pschema = parse_proto_file(proto_abs, rel_file=proto_rel_path)
            lines = _read_lines(source_root, proto_rel_path, file_cache)
            for svc_name, psvc in sorted(pschema.services.items()):
                snippet = "\n".join(lines[psvc.line_start - 1 : psvc.line_end])
                add_chunk(
                    chunk_id=f"chunk::proto_service::{psvc.fqn}",
                    kind="proto_contract",
                    entity_id=psvc.fqn,
                    service="proto-contract",
                    rel_file=proto_rel_path,
                    ls=psvc.line_start,
                    le=psvc.line_end,
                    raw_code=snippet,
                )
            for msg_name, pmsg in sorted(pschema.messages.items()):
                snippet = "\n".join(lines[pmsg.line_start - 1 : pmsg.line_end])
                add_chunk(
                    chunk_id=f"chunk::proto_message::{pmsg.fqn}",
                    kind="proto_contract",
                    entity_id=pmsg.fqn,
                    service="proto-contract",
                    rel_file=proto_rel_path,
                    ls=pmsg.line_start,
                    le=pmsg.line_end,
                    raw_code=snippet,
                )

    chunks.sort(key=lambda c: c.chunk_id)
    return chunks


class OfflineChromaIndex:
    """Persistent offline ChromaDB store backed by pinned ONNX all-MiniLM-L6-v2."""

    def __init__(self, persist_dir: Path, collection_name: str = "code_graphrag_slice") -> None:
        self.persist_dir = persist_dir
        self.collection_name = collection_name
        self.cache_provenance = verify_offline_onnx_cache()

        def _blocked_download(*_args: Any, **_kwargs: Any) -> None:
            raise RuntimeError("ONNX model download is strictly forbidden during offline indexing/retrieval")

        ONNXMiniLM_L6_V2._download = _blocked_download
        self.embedding_fn = ONNXMiniLM_L6_V2(preferred_providers=["CPUExecutionProvider"])
        self.client = chromadb.PersistentClient(path=str(persist_dir))
        self.collection = self.client.get_or_create_collection(
            name=collection_name,
            embedding_function=self.embedding_fn,
            metadata={"hnsw:space": "l2"},
        )

    def index_chunks(self, chunks: List[CodeChunk]) -> Dict[str, Any]:
        if not chunks:
            raise ValueError("Refusing to index empty chunk list")
        started = time.perf_counter()
        self.collection.upsert(
            ids=[c.chunk_id for c in chunks],
            documents=[c.document for c in chunks],
            metadatas=[
                {
                    "kind": c.kind,
                    "entity_id": c.entity_id,
                    "service": c.service,
                    "file": c.file,
                    "line_start": c.line_start,
                    "line_end": c.line_end,
                    "tokens": c.tokens,
                }
                for c in chunks
            ],
        )
        # Reopen store from disk to verify persistence and dimension=384
        reopened = chromadb.PersistentClient(path=str(self.persist_dir)).get_collection(
            name=self.collection_name,
            embedding_function=self.embedding_fn,
        )
        if reopened.count() != len(chunks):
            raise RuntimeError(f"ChromaDB count mismatch after reopen: {reopened.count()} != {len(chunks)}")
        sample_emb = reopened.get(ids=[chunks[0].chunk_id], include=["embeddings"])["embeddings"][0]
        if len(sample_emb) != 384:
            raise RuntimeError(f"Unexpected embedding dimension: {len(sample_emb)}")

        elapsed_ms = round((time.perf_counter() - started) * 1000)
        return {
            "collection_name": self.collection_name,
            "chunk_count": len(chunks),
            "chunks_by_kind": _count_kinds(chunks),
            "embedding_dimension": len(sample_emb),
            "distance_metric": "l2_squared",
            "index_elapsed_ms": elapsed_ms,
            "onnx_cache": self.cache_provenance,
            "model_downloads": 0,
        }

    def query(
        self,
        query_text: str,
        top_k: int,
        kind_filter: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        total = self.collection.count()
        if total == 0:
            raise RuntimeError("Cannot query empty ChromaDB collection")
        where = {"kind": kind_filter} if kind_filter else None
        # Bound n_results to matching count when filtered
        if where:
            matching_ids = self.collection.get(where=where, include=[])["ids"]
            effective_k = min(top_k, len(matching_ids))
        else:
            effective_k = min(top_k, total)
        if effective_k <= 0:
            return []

        res = self.collection.query(
            query_texts=[query_text],
            n_results=effective_k,
            where=where,
            include=["documents", "metadatas", "distances"],
        )
        ids = res["ids"][0]
        docs = res["documents"][0]
        metas = res["metadatas"][0]
        dists = res["distances"][0]

        ranked = [
            {
                "chunk_id": cid,
                "distance": float(dist),
                "document": doc,
                "metadata": meta,
            }
            for cid, doc, meta, dist in zip(ids, docs, metas, dists)
        ]
        # Deterministic tie-break by (distance, chunk_id)
        ranked.sort(key=lambda item: (item["distance"], item["chunk_id"]))
        return ranked


def _count_kinds(chunks: List[CodeChunk]) -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for c in chunks:
        counts[c.kind] = counts.get(c.kind, 0) + 1
    return dict(sorted(counts.items()))


def serialize_chunks(chunks: List[CodeChunk]) -> List[Dict[str, Any]]:
    return [asdict(c) for c in chunks]
