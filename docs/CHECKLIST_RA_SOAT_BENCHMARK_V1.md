# Biên bản & Checklist Rà soát Chéo Bộ Benchmark v1.0 (Chuẩn *How2Bench* — ICML 2026)

> **Mục đích tài liệu:** Thực hiện kiểm tra chéo thủ công bởi con người (*Human Cross-Review*) trên toàn bộ **18 kịch bản** của `Microservice Impact Benchmark v1.0` (`4` ca `dev` + `14` ca `test`) **trước khi** mở khóa thực nghiệm chính thức trên tập Held-out `test` (Mốc M8).  
> **Nguyên tắc kỷ luật (`AGENTS.md` Mục 4):**
> - Toàn bộ file trong `benchmark/v1/` hiện đang được niêm phong bằng mã băm SHA-256 `d7f043687753e8c18cd284896614f8acdef040bd75e9f2ebe6863277b8729ea3` (`92` file, `18/18` patch đã kiểm `git apply --check` sạch).
> - Không ai được chỉnh sửa nhãn sau khi đã chạy mô hình trên tập `test`. Nếu trong quá trình rà soát dưới đây nhóm hoặc Thầy hướng dẫn điều chỉnh/bổ sung kịch bản (ví dụ nâng từ 18 lên 24 ca), toàn bộ chỉnh sửa phải hoàn tất và tạo mã khóa `BENCHMARK_LOCK.sha256` mới **trước khi** bấm chạy M8.
> - **Tình trạng ký duyệt hiện tại:** **CHƯA KÝ DUYỆT** (mọi ô kiểm `[ ]` dưới đây cố tình để trống cho các thành viên thực tế kiểm tra và ký tên).

---

## 1. Thông tin Phiên Rà soát & Thành phần Tham gia

- **Phiên bản Benchmark:** `v1.0` (`benchmark/v1/`)
- **Hệ thống chuẩn đã ghim SHA:**
  - `spring-petclinic-microservices`: `3858f9c630cf989bb6809a86edf47c2be78dc9f1` (`4` services: `api-gateway`, `customers-service`, `visits-service`, `vets-service`)
  - `google-cloud-online-boutique`: `38e7348eb289eb5b87c0c6e8cb19ced0449dc389` (`6` services: `frontend`, `checkoutservice`, `productcatalogservice`, `shippingservice`, `recommendationservice`, `emailservice`)
- **Tài liệu quy ước gắn nhãn:** [PROTOCOL.md](../benchmark/v1/PROTOCOL.md)
- **Nhật ký kỹ thuật tự động:** [REVIEW_LOG.json](../benchmark/v1/REVIEW_LOG.json)
- **Mã khóa hiện hành (`BENCHMARK_LOCK.sha256`):** `d7f043687753e8c18cd284896614f8acdef040bd75e9f2ebe6863277b8729ea3`

| Vai trò | Họ và tên | Trạng thái duyệt | Ngày ký | Ghi chú |
| --- | --- | --- | --- | --- |
| Chủ nhiệm đề tài | Ngô Đức Huy (3123411117) | [ ] Chưa ký | `..../..../2026` | |
| Thành viên đối chứng & Benchmark | Phạm Nguyên Phát (3123411221) | [ ] Chưa ký | `..../..../2026` | |
| Thành viên đồ thị & Đánh giá | Giảng Văn Hiển (3123411091) | [ ] Chưa ký | `..../..../2026` | |
| Cán bộ hướng dẫn duyệt chốt | **ThS./TS. Hoàng Mạnh Hà** | [ ] Chưa ký | `..../..../2026` | |

---

## 2. Tiêu chí Kiểm tra Bắt buộc cho Mỗi Kịch bản (5 Điểm)

Khi đọc từng kịch bản (`scenario.json`, `proposed.patch`, `evidence_notes.md`, `labels/<ID>.labels.json`), người rà soát cần đối chiếu độc lập trên mã nguồn gốc (KHÔNG nhìn đầu ra của parser/LLM):

1. **Tính hợp lệ của bản vá (`Patch Realism`):** Patch phản ánh đúng thay đổi thực tế (REST/gRPC/DB/logic) và `git apply --check` sạch trên commit gốc.
2. **Chống rò rỉ nhãn (`Zero Leakage`):** `change_description`, `change_intent_query`, `retrieval_query` và `proposed_patch` chỉ mô tả thay đổi phía provider, **tuyệt đối không** nhắc tên phương thức consumer bị ảnh hưởng hay ghi chú đáp án.
3. **Đúng ngữ nghĩa tác động (`Behavioral vs. Structural`):** Phân biệt chính xác thay đổi gây lỗi hành vi (`impacted_methods`) với thay đổi tương thích ngược hoặc bị chặn bởi `fallback` / `log.Warnf` / bất đối xứng tham số (`structurally_reachable_non_impacted_methods`).
4. **Đúng 3 cấp & độ sâu hop (`Method / API / Service + Hop 1–3`):** Đếm đúng số hop logic theo đường gọi thực tế và ánh xạ đầy đủ API endpoint / Service sở hữu phương thức bị tác động.
5. **Tách biệt họ biến thể (`Zero Family Overlap`):** Các ca `test` không phải bản sao tầm thường của 4 ca `dev`.

---

## 3. Bảng Kiểm Tra Chi Tiết 18 Kịch Bản (`PC-01..PC-09`, `OB-01..OB-09`)

### 3.1 Hệ thống 1: Spring PetClinic Microservices (Java / Spring Cloud REST — 9 kịch bản)

| Mã ca | Split | Nhóm thay đổi | Hop tối đa | Nhãn chuẩn (`M / A / S / NonImp`) | Tóm tắt thay đổi phía Provider | Bằng chứng & Nhãn | Rà soát 1 (Phát) | Rà soát 2 (Hiển/Huy) | Ý kiến Thầy |
| --- | --- | --- | :---: | :---: | --- | --- | :---: | :---: | --- |
| **PC-01** | `dev` | `breaking_input` | 2 | `2 / 1 / 1 / 0` | Thêm query param bắt buộc `includeDetails` (không `defaultValue`) vào `VisitResource#read` (`GET /pets/visits`). | [notes](../benchmark/v1/scenarios/PC-01/evidence_notes.md) · [label](../benchmark/v1/labels/PC-01.labels.json) | [ ] | [ ] | |
| **PC-02** | `dev` | `non_breaking_negative` | 2 | `0 / 0 / 0 / 2` | Thêm query param tùy chọn `sortOrder` (`required=false`, `defaultValue="asc"`) chỉ ghi log vào `VisitResource#read`. | [notes](../benchmark/v1/scenarios/PC-02/evidence_notes.md) · [label](../benchmark/v1/labels/PC-02.labels.json) | [ ] | [ ] | |
| **PC-03** | `test` | `breaking_input` | 2 | `2 / 1 / 1 / 0` | Yêu cầu HTTP header bắt buộc `X-Client-Version` tại `customers-service GET /owners/{ownerId}`. | [notes](../benchmark/v1/scenarios/PC-03/evidence_notes.md) · [label](../benchmark/v1/labels/PC-03.labels.json) | [ ] | [ ] | |
| **PC-04** | `test` | `breaking_response_schema` | 2 | `2 / 1 / 1 / 0` | Đổi tên trường JSON phản hồi trong `VisitResource.Visits` từ `items` sang `visitRecords`. | [notes](../benchmark/v1/scenarios/PC-04/evidence_notes.md) · [label](../benchmark/v1/labels/PC-04.labels.json) | [ ] | [ ] | |
| **PC-05** | `test` | `breaking_response_schema` | 2 | `2 / 1 / 1 / 0` | Bọc JSON phản hồi của `GET /owners/{ownerId}` trong lớp vỏ `{"data": ...}` thay vì trả thẳng `Owner`. | [notes](../benchmark/v1/scenarios/PC-05/evidence_notes.md) · [label](../benchmark/v1/labels/PC-05.labels.json) | [ ] | [ ] | |
| **PC-06** | `test` | `behavioral_fallback` | 3 | `3 / 2 / 2 / 0` | Thêm JPQL `@Query` trong `VisitRepository#findByPetIdIn` lọc bỏ toàn bộ lịch khám quá khứ/hôm nay (`v.date > CURRENT_DATE`), lan truyền 3-hop từ DB tới Gateway. | [notes](../benchmark/v1/scenarios/PC-06/evidence_notes.md) · [label](../benchmark/v1/labels/PC-06.labels.json) | [ ] | [ ] | |
| **PC-07** | `test` | `breaking_input` | 1 | `2 / 2 / 1 / 0` | Ràng buộc định dạng số điện thoại tiền tố `+` (E.164) trong `OwnerEntityMapper#map`, ném `IllegalArgumentException`. | [notes](../benchmark/v1/scenarios/PC-07/evidence_notes.md) · [label](../benchmark/v1/labels/PC-07.labels.json) | [ ] | [ ] | |
| **PC-08** | `test` | `behavioral_fallback` | 1 | `2 / 2 / 1 / 0` | Đổi `PetResource#save` từ bỏ qua `typeId` không tồn tại / cho phép `birthDate=null` sang ném ngoại lệ `ResourceNotFoundException` / `NullPointerException`. | [notes](../benchmark/v1/scenarios/PC-08/evidence_notes.md) · [label](../benchmark/v1/labels/PC-08.labels.json) | [ ] | [ ] | |
| **PC-09** | `test` | `non_breaking_negative` | 2 | `0 / 0 / 0 / 2` | Chỉ thêm một dòng `log.debug(...)` trong `OwnerResource#findOwner(int)`, không đổi hợp đồng API hay hành vi. | [notes](../benchmark/v1/scenarios/PC-09/evidence_notes.md) · [label](../benchmark/v1/labels/PC-09.labels.json) | [ ] | [ ] | |

### 3.2 Hệ thống 2: Google Cloud Online Boutique (Go + Python / gRPC Protobuf — 9 kịch bản)

| Mã ca | Split | Nhóm thay đổi | Hop tối đa | Nhãn chuẩn (`M / A / S / NonImp`) | Tóm tắt thay đổi phía Provider | Bằng chứng & Nhãn | Rà soát 1 (Phát) | Rà soát 2 (Hiển/Huy) | Ý kiến Thầy |
| --- | --- | --- | :---: | :---: | --- | --- | :---: | :---: | --- |
| **OB-01** | `dev` | `breaking_input` | 3 | `10 / 6 / 2 / 0` | Đổi wire tag `GetProductRequest.id` từ `1` sang `99` trong `protos/demo.proto` phía `productcatalogservice`. | [notes](../benchmark/v1/scenarios/OB-01/evidence_notes.md) · [label](../benchmark/v1/labels/OB-01.labels.json) | [ ] | [ ] | |
| **OB-02** | `dev` | `non_breaking_negative` | 3 | `0 / 0 / 0 / 5` | Bổ sung trường proto3 tùy chọn `string carrier_code = 2;` vào `GetQuoteResponse` (giữ nguyên `cost_usd = 1`). | [notes](../benchmark/v1/scenarios/OB-02/evidence_notes.md) · [label](../benchmark/v1/labels/OB-02.labels.json) | [ ] | [ ] | |
| **OB-03** | `test` | `behavioral_fallback` | 3 | `1 / 0 / 1 / 2` | `emailservice` (Python) trả `INVALID_ARGUMENT` nếu email không kết thúc bằng `@verified.example`; **`checkoutservice#PlaceOrder` chỉ ghi `log.Warnf` và nuốt lỗi** (ngăn lan truyền sang `frontend`). | [notes](../benchmark/v1/scenarios/OB-03/evidence_notes.md) · [label](../benchmark/v1/labels/OB-03.labels.json) | [ ] | [ ] | |
| **OB-04** | `test` | `breaking_input` | 3 | `3 / 2 / 2 / 0` | `shippingservice#ShipOrder` từ chối đơn hàng nếu `in.Address.Country != "US"` (`codes.InvalidArgument`). | [notes](../benchmark/v1/scenarios/OB-04/evidence_notes.md) · [label](../benchmark/v1/labels/OB-04.labels.json) | [ ] | [ ] | |
| **OB-05** | `test` | `breaking_input` | 2 | `2 / 1 / 1 / 3` | **Bất đối xứng tham số:** `shippingservice#GetQuote` yêu cầu `in.Address != nil`. Nhánh `frontend#getShippingQuote` truyền `Address: nil` nên **bị gãy** (`2` hàm), còn nhánh `checkoutservice` truyền đủ `Address` nên **an toàn** (`3` hàm không bị ảnh hưởng). | [notes](../benchmark/v1/scenarios/OB-05/evidence_notes.md) · [label](../benchmark/v1/labels/OB-05.labels.json) | [ ] | [ ] | |
| **OB-06** | `test` | `breaking_response_schema` | 3 | `5 / 2 / 2 / 0` | Đổi wire tag `GetQuoteResponse.cost_usd` từ `1` sang `10` trong `protos/demo.proto` phía `shippingservice`. | [notes](../benchmark/v1/scenarios/OB-06/evidence_notes.md) · [label](../benchmark/v1/labels/OB-06.labels.json) | [ ] | [ ] | |
| **OB-07** | `test` | `breaking_response_schema` | 3 | `7 / 5 / 2 / 0` | **Đa ngôn ngữ Go → Python → Go:** Đổi wire tag `ListProductsResponse.products` từ `1` sang `50`, ảnh hưởng xuyên `productcatalogservice` (Go) ← `recommendationservice` (Python) ← `frontend` (Go). | [notes](../benchmark/v1/scenarios/OB-07/evidence_notes.md) · [label](../benchmark/v1/labels/OB-07.labels.json) | [ ] | [ ] | |
| **OB-08** | `test` | `behavioral_fallback` | 2 | `3 / 2 / 1 / 1` | `recommendationservice` (Python) trả `INVALID_ARGUMENT` khi `product_ids` rỗng; chỉ nhánh gọi truyền danh sách rỗng bị ảnh hưởng. | [notes](../benchmark/v1/scenarios/OB-08/evidence_notes.md) · [label](../benchmark/v1/labels/OB-08.labels.json) | [ ] | [ ] | |
| **OB-09** | `test` | `non_breaking_negative` | 3 | `0 / 0 / 0 / 5` | Tái cấu trúc nội bộ hằng số `8.99` thành `standardFlatShippingUSD` trong `CreateQuoteFromCount(int)`, không đổi đầu ra. | [notes](../benchmark/v1/scenarios/OB-09/evidence_notes.md) · [label](../benchmark/v1/labels/OB-09.labels.json) | [ ] | [ ] | |

---

## 4. Quyết định Xin Chốt Trước Khi Mở Khóa Mốc M8

- [ ] **Phương án A (Giữ nguyên Benchmark v1.0 — 18 kịch bản):** Giữ đúng `4 dev + 14 test` (`BENCHMARK_LOCK.sha256` giữ nguyên `d7f04368...`), cập nhật bản ghi chữ ký người rà soát rồi tiến hành chạy M8 (`R = 3` lượt lặp, `B1/B4/B5/B5_topology_only`, `known-seed` + `semantic-seed`).
- [ ] **Phương án B (Mở rộng Benchmark v1.1 — 24 kịch bản):** Bổ sung thêm `6` ca `test` (`3` PetClinic + `3` Online Boutique) để đạt `4 dev + 20 test` (mỗi trong 4 nhóm thay đổi có đúng `5` ca trong tập `test`, tăng công suất thống kê `paired permutation test` khi nộp tạp chí quốc tế 0,75–1,0 điểm), sau đó tái khóa `BENCHMARK_LOCK.sha256` trước khi chạy M8.
- [ ] **Quyết định xử lý lỗi trích dẫn đa dòng `E_PATCH` phát hiện trên `OB-02` (`dev`):** Cho phép nâng prompt `v2.2 -> v2.3` (nhấn mạnh trích dẫn `quote` tối đa 1 dòng đơn, không kèm ký tự xuống dòng `\n`, giữ nguyên bộ kiểm chứng `validator.mjs` cứng) trước khi khóa cấu hình chạy M8.
