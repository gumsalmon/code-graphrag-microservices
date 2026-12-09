"""Unit tests for Online Boutique Protobuf, Go gRPC, and Python gRPC parsers (Milestone M3)."""
from __future__ import annotations

import json
from pathlib import Path

from src.graph_builder.boutique_builder import OnlineBoutiqueGraphBuilder
from src.graph_builder.neo4j_loader import generate_cypher, split_cypher_statements
from src.graph_builder.proto_parser import parse_proto_file, parse_proto_text


def _write(tmp: Path, rel: str, content: str) -> Path:
    p = tmp / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8", newline="\n")
    return p


def test_proto_parser_extracts_services_rpcs_and_field_numbers():
    proto = """
syntax = "proto3";
package hipstershop;

/* Block comment with fake rpc Foo(A) returns (B) */
service ProductCatalogService {
    // Line comment
    rpc ListProducts(Empty) returns (ListProductsResponse) {}
    rpc GetProduct(GetProductRequest) returns (Product) {}
}

message GetProductRequest {
    string id = 1; // field number 1
}

message Product {
    string id = 1;
    repeated string categories = 6;
}
"""
    schema = parse_proto_text(proto, "protos/demo.proto")
    assert schema.package == "hipstershop"
    assert list(schema.services.keys()) == ["ProductCatalogService"]
    rpc = schema.get_rpc("ProductCatalogService", "GetProduct")
    assert rpc is not None
    assert rpc.fqn == "hipstershop.ProductCatalogService/GetProduct"
    assert rpc.request_type == "GetProductRequest"
    assert rpc.response_type == "Product"

    msg = schema.messages["Product"]
    assert [(f.name, f.number, f.repeated) for f in msg.fields] == [
        ("id", 1, False),
        ("categories", 6, True),
    ]


def test_polyglot_go_python_grpc_chains_and_unresolved_tracking(tmp_path: Path):
    _write(
        tmp_path,
        "protos/demo.proto",
        """syntax = "proto3";
package hipstershop;

service ProductCatalogService {
    rpc ListProducts(Empty) returns (ListProductsResponse) {}
    rpc GetProduct(GetProductRequest) returns (Product) {}
}
service RecommendationService {
    rpc ListRecommendations(ListRecommendationsRequest) returns (ListRecommendationsResponse) {}
}
service CheckoutService {
    rpc PlaceOrder(PlaceOrderRequest) returns (PlaceOrderResponse) {}
}
service EmailService {
    rpc SendOrderConfirmation(SendOrderConfirmationRequest) returns (Empty) {}
}
service CartService {
    rpc GetCart(GetCartRequest) returns (Cart) {}
}
message Empty {}
message GetProductRequest { string id = 1; }
message Product { string id = 1; }
message ListProductsResponse { repeated Product products = 1; }
message ListRecommendationsRequest { string user_id = 1; }
message ListRecommendationsResponse { repeated string product_ids = 1; }
message PlaceOrderRequest { string user_id = 1; string email = 5; }
message PlaceOrderResponse { string order_id = 1; }
message SendOrderConfirmationRequest { string email = 1; }
message GetCartRequest { string user_id = 1; }
message Cart { string user_id = 1; }
""",
    )

    # Go: productcatalogservice
    _write(
        tmp_path,
        "src/productcatalogservice/product_catalog.go",
        """package main
import (
    "context"
    pb "demo/genproto"
)
type productCatalog struct {
    pb.UnimplementedProductCatalogServiceServer
}
func (p *productCatalog) ListProducts(ctx context.Context, req *pb.Empty) (*pb.ListProductsResponse, error) {
    return &pb.ListProductsResponse{Products: p.parseCatalog()}, nil
}
func (p *productCatalog) GetProduct(ctx context.Context, req *pb.GetProductRequest) (*pb.Product, error) {
    _ = p.parseCatalog()
    return nil, nil
}
func (p *productCatalog) parseCatalog() []*pb.Product { return nil }
""",
    )

    # Go: checkoutservice (uses local stub variable `cl := pb.NewProductCatalogServiceClient(...)` + calls Python EmailService + out-of-slice CartService)
    _write(
        tmp_path,
        "src/checkoutservice/main.go",
        """package main
import (
    "context"
    pb "demo/genproto"
)
type checkoutService struct {
    pb.UnimplementedCheckoutServiceServer
    productCatalogSvcConn any
    emailSvcConn any
    cartSvcConn any
}
func (cs *checkoutService) PlaceOrder(ctx context.Context, req *pb.PlaceOrderRequest) (*pb.PlaceOrderResponse, error) {
    _ = cs.prepOrderItems(ctx)
    _ = cs.sendOrderConfirmation(ctx, req.Email)
    return &pb.PlaceOrderResponse{}, nil
}
func (cs *checkoutService) prepOrderItems(ctx context.Context) error {
    cl := pb.NewProductCatalogServiceClient(cs.productCatalogSvcConn)
    _, _ = cl.GetProduct(ctx, &pb.GetProductRequest{Id: "X"})
    _, _ = pb.NewCartServiceClient(cs.cartSvcConn).GetCart(ctx, &pb.GetCartRequest{UserId: "u"})
    return nil
}
func (cs *checkoutService) sendOrderConfirmation(ctx context.Context, email string) error {
    _, err := pb.NewEmailServiceClient(cs.emailSvcConn).SendOrderConfirmation(ctx, &pb.SendOrderConfirmationRequest{Email: email})
    return err
}
""",
    )

    # Go: frontend (calls CheckoutService + Python RecommendationService + registers Gorilla Mux HTTP routes)
    _write(
        tmp_path,
        "src/frontend/main.go",
        """package main
import (
    "net/http"
    "github.com/gorilla/mux"
)
var baseUrl = ""
func main() {
    svc := new(frontendServer)
    r := mux.NewRouter()
    r.HandleFunc(baseUrl+"/cart/checkout", svc.placeOrderHandler).Methods(http.MethodPost)
    r.HandleFunc(baseUrl+"/product/{id}", svc.productHandler).Methods(http.MethodGet, http.MethodHead)
}
""",
    )
    _write(
        tmp_path,
        "src/frontend/handlers.go",
        """package main
import (
    "context"
    "net/http"
    pb "demo/genproto"
)
type frontendServer struct {
    checkoutSvcConn any
    recommendationSvcConn any
}
func (fe *frontendServer) placeOrderHandler(w http.ResponseWriter, r *http.Request) {
    _, _ = pb.NewCheckoutServiceClient(fe.checkoutSvcConn).PlaceOrder(r.Context(), &pb.PlaceOrderRequest{})
    _ = fe.getRecommendations(r.Context())
}
func (fe *frontendServer) productHandler(w http.ResponseWriter, r *http.Request) {
    _ = fe.getRecommendations(r.Context())
}
func (fe *frontendServer) getRecommendations(ctx context.Context) error {
    _, err := pb.NewRecommendationServiceClient(fe.recommendationSvcConn).ListRecommendations(ctx, &pb.ListRecommendationsRequest{})
    return err
}
""",
    )

    # Python: recommendationservice (receives from Go frontend, calls Go ProductCatalogService!)
    _write(
        tmp_path,
        "src/recommendationservice/recommendation_server.py",
        """import demo_pb2, demo_pb2_grpc

class RecommendationService(demo_pb2_grpc.RecommendationServiceServicer):
    def ListRecommendations(self, request, context):
        cat_response = product_catalog_stub.ListProducts(demo_pb2.Empty())
        return demo_pb2.ListRecommendationsResponse()

if __name__ == "__main__":
    product_catalog_stub = demo_pb2_grpc.ProductCatalogServiceStub(None)
    service = RecommendationService()
    demo_pb2_grpc.add_RecommendationServiceServicer_to_server(service, None)
""",
    )

    # Python: emailservice (Dockerfile ENTRYPOINT filters out standalone CLI email_client.py!)
    _write(
        tmp_path,
        "src/emailservice/Dockerfile",
        'FROM python:3.11\nENTRYPOINT [ "python", "email_server.py" ]\n',
    )
    _write(
        tmp_path,
        "src/emailservice/email_client.py",
        """import demo_pb2, demo_pb2_grpc
def send_confirmation_email(email, order):
    stub = demo_pb2_grpc.EmailServiceStub(None)
    stub.SendOrderConfirmation(demo_pb2.SendOrderConfirmationRequest())
""",
    )
    _write(
        tmp_path,
        "src/emailservice/email_server.py",
        """import demo_pb2, demo_pb2_grpc

class BaseEmailService(demo_pb2_grpc.EmailServiceServicer):
    pass

class EmailService(BaseEmailService):
    def SendOrderConfirmation(self, request, context):
        return demo_pb2.Empty()

class DummyEmailService(BaseEmailService):
    def SendOrderConfirmation(self, request, context):
        return demo_pb2.Empty()

def start():
    service = DummyEmailService()
    demo_pb2_grpc.add_EmailServiceServicer_to_server(service, None)
""",
    )

    builder = OnlineBoutiqueGraphBuilder(commit_sha="test-boutique-sha")
    svcs = ["frontend", "checkoutservice", "productcatalogservice", "recommendationservice", "emailservice"]
    g1 = builder.build_from_directory(tmp_path, services=svcs).to_dict()
    g2 = builder.build_from_directory(tmp_path, services=svcs).to_dict()

    # 1. Determinism
    assert json.dumps(g1, sort_keys=True) == json.dumps(g2, sort_keys=True)

    # 2. Cross-language & multi-boundary INVOKES_RPC edges
    rpc_edges = {(e["source_id"], e["target_id"]): e for e in g1["edges"] if e["type"] == "INVOKES_RPC"}
    # Go frontend -> Go checkoutservice
    assert (
        "frontend::frontend.main.frontendServer#placeOrderHandler(http.ResponseWriter,*http.Request)",
        "checkoutservice::checkoutservice.main.checkoutService#PlaceOrder(context.Context,*pb.PlaceOrderRequest)",
    ) in rpc_edges
    # Go frontend HTTP ingress EndpointNodes extracted from Gorilla Mux
    ep_map = {ep["id"]: ep for ep in g1["endpoints"]}
    assert "frontend::REST::POST::/cart/checkout" in ep_map
    assert ep_map["frontend::REST::POST::/cart/checkout"]["handler_id"] == (
        "frontend::frontend.main.frontendServer#placeOrderHandler(http.ResponseWriter,*http.Request)"
    )
    assert "frontend::REST::GET::/product/{id}" in ep_map
    assert ep_map["frontend::REST::GET::/product/{id}"]["path_parameters"] == [{"name": "id", "type": "string"}]
    # Standalone email_client.py excluded by Dockerfile ENTRYPOINT -> no self-service RPC edge!
    assert not any("email_client" in m["id"] for m in g1["methods"])
    assert not any(e["source_service"] == "emailservice" and e["target_service"] == "emailservice" for e in g1["edges"])
    # Go checkoutservice (via local stub `cl`) -> Go productcatalogservice
    assert (
        "checkoutservice::checkoutservice.main.checkoutService#prepOrderItems(context.Context)",
        "productcatalogservice::productcatalogservice.main.productCatalog#GetProduct(context.Context,*pb.GetProductRequest)",
    ) in rpc_edges
    # Go frontend -> Python recommendationservice
    assert (
        "frontend::frontend.main.frontendServer#getRecommendations(context.Context)",
        "recommendationservice::recommendationservice.recommendation_server.RecommendationService#ListRecommendations(self,request,context)",
    ) in rpc_edges
    # Python recommendationservice -> Go productcatalogservice
    assert (
        "recommendationservice::recommendationservice.recommendation_server.RecommendationService#ListRecommendations(self,request,context)",
        "productcatalogservice::productcatalogservice.main.productCatalog#ListProducts(context.Context,*pb.Empty)",
    ) in rpc_edges
    # Go checkoutservice -> Python emailservice (active DummyEmailService)
    assert (
        "checkoutservice::checkoutservice.main.checkoutService#sendOrderConfirmation(context.Context,string)",
        "emailservice::emailservice.email_server.DummyEmailService#SendOrderConfirmation(self,request,context)",
    ) in rpc_edges

    # 3. Evidence carries Protobuf field numbers for wire-compatibility reasoning
    get_prod_edge = rpc_edges[(
        "checkoutservice::checkoutservice.main.checkoutService#prepOrderItems(context.Context)",
        "productcatalogservice::productcatalogservice.main.productCatalog#GetProduct(context.Context,*pb.GetProductRequest)",
    )]
    assert get_prod_edge["evidence"]["request_fields"] == [
        {"name": "id", "type": "string", "number": 1, "repeated": False}
    ]

    # 4. Out-of-slice CartService call preserved in unresolved (never silently dropped)
    assert any(u["kind"] == "grpc_call" and "CartService" in u["reason"] for u in g1["unresolved"])

    # 5. Unified Cypher generation works cleanly with INVOKES_RPC
    cypher = generate_cypher(g1)
    assert "MERGE (src)-[r:INVOKES_RPC" in cypher
    stmts = split_cypher_statements(cypher)
    assert any("MERGE (src)-[r:INVOKES_RPC" in s for s in stmts)


def test_pycg_style_assignment_alias_and_self_stub_propagation(tmp_path: Path):
    from src.graph_builder.python_grpc_parser import PythonGrpcParser

    proto_file = _write(
        tmp_path,
        "protos/demo.proto",
        """syntax = "proto3";
package hipstershop;
service ProductCatalogService {
    rpc ListProducts(Empty) returns (ListProductsResponse) {}
}
message Empty {}
message ListProductsResponse {}
""",
    )
    _write(
        tmp_path,
        "src/rec/server.py",
        """import demo_pb2, demo_pb2_grpc

class RecService(demo_pb2_grpc.RecommendationServiceServicer):
    def ListRecommendations(self, request, context):
        self.cat_client = demo_pb2_grpc.ProductCatalogServiceStub(None)
        alias_client = self.cat_client
        alias_client.ListProducts(demo_pb2.Empty())
        self.cat_client.ListProducts(demo_pb2.Empty())
""",
    )
    schema = parse_proto_file(proto_file)
    res = PythonGrpcParser().parse_service("rec", tmp_path / "src/rec", tmp_path, schema)
    rpcs = [(c.target_proto_service, c.rpc_name, c.raw_expression) for c in res.raw_grpc_calls]
    assert ("ProductCatalogService", "ListProducts", "alias_client.ListProducts(...)") in rpcs
    assert ("ProductCatalogService", "ListProducts", "self.cat_client.ListProducts(...)") in rpcs
