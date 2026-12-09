"""Deterministic Protobuf v3 (.proto) parser for gRPC service, RPC, and message contracts.

Extracts:
- package name
- service declarations & rpc methods (request/response message types, streaming flags, line spans)
- message declarations & fields (label repeated/optional, field type, field name, wire field number)
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional


@dataclass
class ProtoField:
    name: str
    type: str
    number: int
    repeated: bool = False
    optional: bool = False
    line: int = 0


@dataclass
class ProtoMessage:
    name: str
    fqn: str
    fields: List[ProtoField] = field(default_factory=list)
    file: str = ""
    line_start: int = 0
    line_end: int = 0


@dataclass
class ProtoRpc:
    service_name: str
    rpc_name: str
    fqn: str  # e.g. hipstershop.ProductCatalogService/GetProduct
    request_type: str
    response_type: str
    client_streaming: bool = False
    server_streaming: bool = False
    file: str = ""
    line_start: int = 0
    line_end: int = 0


@dataclass
class ProtoService:
    name: str
    fqn: str
    rpcs: List[ProtoRpc] = field(default_factory=list)
    file: str = ""
    line_start: int = 0
    line_end: int = 0


@dataclass
class ProtoSchema:
    package: str
    file: str
    services: Dict[str, ProtoService] = field(default_factory=dict)
    messages: Dict[str, ProtoMessage] = field(default_factory=dict)

    def get_rpc(self, service_name: str, rpc_name: str) -> Optional[ProtoRpc]:
        svc = self.services.get(service_name)
        if svc is None:
            return None
        for rpc in svc.rpcs:
            if rpc.rpc_name == rpc_name:
                return rpc
        return None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "package": self.package,
            "file": self.file,
            "services": {k: asdict(v) for k, v in sorted(self.services.items())},
            "messages": {k: asdict(v) for k, v in sorted(self.messages.items())},
        }


def _strip_comments_preserve_lines(text: str) -> List[str]:
    """Remove // and /* */ comments while preserving exact 1-based line indexing."""
    # Replace block comments with equivalent number of newlines
    def _block_repl(match: re.Match[str]) -> str:
        return "\n" * match.group(0).count("\n")

    no_block = re.sub(r"/\*.*?\*/", _block_repl, text, flags=re.DOTALL)
    out: List[str] = []
    for line in no_block.splitlines():
        # Strip // comments outside double-quoted strings
        in_str = False
        esc = False
        cut = len(line)
        for i, ch in enumerate(line):
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
            else:
                if ch == '"':
                    in_str = True
                elif ch == "/" and i + 1 < len(line) and line[i + 1] == "/":
                    cut = i
                    break
        out.append(line[:cut])
    return out


_PACKAGE_RE = re.compile(r"^\s*package\s+([A-Za-z0-9_.]+)\s*;")
_SERVICE_RE = re.compile(r"^\s*service\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{")
_MESSAGE_RE = re.compile(r"^\s*message\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{")
_RPC_RE = re.compile(
    r"^\s*rpc\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*(stream\s+)?([A-Za-z0-9_.]+)\s*\)\s*"
    r"returns\s*\(\s*(stream\s+)?([A-Za-z0-9_.]+)\s*\)"
)
_FIELD_RE = re.compile(
    r"^\s*(?:(repeated|optional)\s+)?(map\s*<[^>]+>|[A-Za-z0-9_.]+)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\d+)\b"
)


def parse_proto_text(text: str, rel_file: str = "protos/demo.proto") -> ProtoSchema:
    lines = _strip_comments_preserve_lines(text.replace("\r\n", "\n"))
    package = ""
    services: Dict[str, ProtoService] = {}
    messages: Dict[str, ProtoMessage] = {}

    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        pkg_m = _PACKAGE_RE.match(line)
        if pkg_m:
            package = pkg_m.group(1)
            i += 1
            continue

        svc_m = _SERVICE_RE.match(line)
        if svc_m:
            svc_name = svc_m.group(1)
            start_line = i + 1
            depth = line.count("{") - line.count("}")
            rpcs: List[ProtoRpc] = []
            j = i + 1
            while j < n and depth > 0:
                cur = lines[j]
                rpc_m = _RPC_RE.match(cur)
                if rpc_m and depth == 1:
                    rpc_name = rpc_m.group(1)
                    req_stream = bool(rpc_m.group(2))
                    req_type = rpc_m.group(3)
                    resp_stream = bool(rpc_m.group(4))
                    resp_type = rpc_m.group(5)
                    svc_fqn = f"{package}.{svc_name}" if package else svc_name
                    rpcs.append(
                        ProtoRpc(
                            service_name=svc_name,
                            rpc_name=rpc_name,
                            fqn=f"{svc_fqn}/{rpc_name}",
                            request_type=req_type,
                            response_type=resp_type,
                            client_streaming=req_stream,
                            server_streaming=resp_stream,
                            file=rel_file,
                            line_start=j + 1,
                            line_end=j + 1,
                        )
                    )
                depth += cur.count("{") - cur.count("}")
                j += 1
            end_line = j
            svc_fqn = f"{package}.{svc_name}" if package else svc_name
            services[svc_name] = ProtoService(
                name=svc_name,
                fqn=svc_fqn,
                rpcs=rpcs,
                file=rel_file,
                line_start=start_line,
                line_end=end_line,
            )
            i = j
            continue

        msg_m = _MESSAGE_RE.match(line)
        if msg_m:
            msg_name = msg_m.group(1)
            start_line = i + 1
            depth = line.count("{") - line.count("}")
            fields: List[ProtoField] = []
            # Handle inline fields on the opening line (e.g. `message Foo { string id = 1; }`)
            brace_idx = line.find("{")
            if brace_idx != -1:
                after_brace = line[brace_idx + 1 :]
                if "}" in after_brace:
                    after_brace = after_brace.split("}", 1)[0]
                for part in after_brace.split(";"):
                    f_m = _FIELD_RE.match(part)
                    if f_m:
                        qual = f_m.group(1) or ""
                        fields.append(
                            ProtoField(
                                name=f_m.group(3).strip(),
                                type=f_m.group(2).strip(),
                                number=int(f_m.group(4)),
                                repeated=(qual == "repeated"),
                                optional=(qual == "optional"),
                                line=start_line,
                            )
                        )
            j = i + 1
            while j < n and depth > 0:
                cur = lines[j]
                if depth == 1:
                    f_m = _FIELD_RE.match(cur)
                    if f_m:
                        qual = f_m.group(1) or ""
                        ftype = f_m.group(2).strip()
                        fname = f_m.group(3).strip()
                        fnum = int(f_m.group(4))
                        fields.append(
                            ProtoField(
                                name=fname,
                                type=ftype,
                                number=fnum,
                                repeated=(qual == "repeated"),
                                optional=(qual == "optional"),
                                line=j + 1,
                            )
                        )
                depth += cur.count("{") - cur.count("}")
                j += 1
            end_line = j if j > i + 1 else start_line
            msg_fqn = f"{package}.{msg_name}" if package else msg_name
            messages[msg_name] = ProtoMessage(
                name=msg_name,
                fqn=msg_fqn,
                fields=fields,
                file=rel_file,
                line_start=start_line,
                line_end=end_line,
            )
            i = j
            continue

        i += 1

    return ProtoSchema(package=package, file=rel_file, services=services, messages=messages)


def parse_proto_file(proto_path: Path, rel_file: Optional[str] = None) -> ProtoSchema:
    text = proto_path.read_text(encoding="utf-8")
    return parse_proto_text(text, rel_file=rel_file or proto_path.as_posix())
