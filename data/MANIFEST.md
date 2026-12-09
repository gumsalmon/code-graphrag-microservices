# Đầu vào PetClinic cho demo

## Hai revision nguồn

| Đầu vào | Repository upstream | Commit | Giấy phép tại commit |
|---|---|---|---|
| Mã ứng dụng | [spring-petclinic-microservices](https://github.com/spring-petclinic/spring-petclinic-microservices) | `3858f9c630cf989bb6809a86edf47c2be78dc9f1` | Apache-2.0 |
| Cấu hình | [spring-petclinic-microservices-config](https://github.com/spring-petclinic/spring-petclinic-microservices-config) | `323993ce2519c6d02df63e08bf4458d123d3b611` | Apache-2.0 |

Từ gốc repo, lấy hai checkout sạch tại đúng SHA bằng Git và Node.js 24+:

```powershell
node scripts/prepare_petclinic_sources.mjs --download
```

Với hai checkout upstream đã có tại đúng SHA, có thể làm bước tương đương offline:

```powershell
node scripts/prepare_petclinic_sources.mjs --local PATH_TO_PETCLINIC PATH_TO_PETCLINIC_CONFIG
```

Script tạo một thư mục run mới trong `handoff-out/petclinic-source-setup/`, in đường dẫn và ghi `sources.json` sau khi kiểm cả hai HEAD và working tree. Chế độ offline lấy đối tượng Git đã commit, do đó file local không track và thay đổi working tree đầu vào không đi vào bản demo. Truyền hai đường dẫn mới vào [runner build PetClinic đã có](../pipeline/p02/README.md#build-offline). Đây là lệnh dựng đầu vào. Build Java, kiểm runtime và dựng Neo4j là các bước riêng trong giai đoạn tích hợp.

## Dịch vụ và phạm vi phân tích

| Thành phần | Vai trò | Bằng chứng dự kiến |
|---|---|---|
| `spring-petclinic-api-gateway` | Consumer và REST ingress | `ApiGatewayController`, `VisitsServiceClient`, `CustomersServiceClient` và route trong `src/main/resources/application.yml` |
| `spring-petclinic-customers-service` | Provider REST trong luồng chủ nuôi | `OwnerResource` và mapping JPA liên quan theo phạm vi kiểm |
| `spring-petclinic-visits-service` | Provider REST và dữ liệu của ca P01 | `VisitResource`, `VisitRepository`, `Visit` có `@Table(name = "visits")` |
| Config Server, Discovery Server | Hạ tầng hỗ trợ tái lập | File YAML/config revision, registry và log luồng chạy |
| Vets | Dịch vụ đối chứng trong lát cắt 4 service | `VetResource`, `VetRepository`, `Vet` có `@Table(name = "vets")` |

P01 sử dụng patch đã đánh số trong [hồ sơ P01](../tasks/P01_CLOSEOUT.md). Mọi checkout trên đây giữ nguyên byte commit. Cách tải source bằng SHA cho phép tái lập từ GitHub. Việc đưa source trực tiếp vào cây repo để nghiệm thu cần thống nhất với giảng viên.

---

# Đầu vào Google Cloud Online Boutique (gRPC / Đa ngôn ngữ — Mốc M3)

## Revision nguồn đã ghim

| Đầu vào | Repository upstream | Commit | Giấy phép tại commit |
|---|---|---|---|
| Mã ứng dụng & Protobuf | [GoogleCloudPlatform/microservices-demo](https://github.com/GoogleCloudPlatform/microservices-demo) | `38e7348eb289eb5b87c0c6e8cb19ced0449dc389` | Apache-2.0 |

Từ gốc repo, lấy checkout sạch tại đúng SHA bằng Git và Node.js 24+:

```powershell
node scripts/prepare_boutique_sources.mjs --download
```

Hoặc từ clone local đã ghim đúng SHA (offline):

```powershell
node scripts/prepare_boutique_sources.mjs --local PATH_TO_MICROSERVICES_DEMO
```

Script tạo thư mục run riêng trong `handoff-out/boutique-source-setup/<RUN_ID>/`, ghi `sources.json` (kèm SHA-256 của `protos/demo.proto`) và `checksums.sha256`.

## Dịch vụ và phạm vi phân tích gRPC

| Thành phần | Ngôn ngữ | Vai trò & tuyến liên dịch vụ 1–3 hop |
|---|---|---|
| `protos/demo.proto` | Protobuf v3 | Hợp đồng giao diện gRPC chính thức (`hipstershop` services, RPCs, request/response messages & field numbers) |
| `src/frontend` | Go | Ingress HTTP & gRPC client gọi `checkoutservice`, `productcatalogservice`, `recommendationservice`, `shippingservice`, `cartservice`, `currencyservice` |
| `src/checkoutservice` | Go | Bộ điều phối đặt hàng gRPC (`PlaceOrder`), gọi liên dịch vụ sang `productcatalogservice`, `shippingservice`, `emailservice`, `cartservice`, `currencyservice`, `paymentservice` |
| `src/productcatalogservice` | Go | Provider gRPC (`ListProducts`, `GetProduct`, `SearchProducts`) tạo chuỗi 2–3 hop với `frontend` → `checkoutservice` và `frontend` → `recommendationservice` |
| `src/shippingservice` | Go | Provider gRPC (`GetQuote`, `ShipOrder`) gọi bởi cả `frontend` và `checkoutservice` |
| `src/recommendationservice` | Python | Provider & Consumer gRPC (`ListRecommendations` → gọi `ProductCatalogService.ListProducts`) |
| `src/emailservice` | Python | Provider gRPC (`SendOrderConfirmation`) gọi bởi `checkoutservice` |
