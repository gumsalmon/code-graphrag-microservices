# Code GraphRAG — Microservices Change Impact Workbench

Giao diện web trực quan phục vụ trình diễn hội đồng, rà soát cùng giảng viên hướng dẫn và kiểm kỹ thuật cục bộ. Toàn bộ số liệu đều đọc trực tiếp từ dữ liệu thực nghiệm đã khóa và kiểm toán (`docs/results/m9-heldout/`, `benchmark/v1/`, và thư mục `handoff-out/` cục bộ nếu có) — **không dùng dữ liệu giả lập hay số liệu cứng**.

Màn hình gồm 4 phần (chuyển nhanh bằng thanh điều hướng phía trên):
1. **Tổng quan M8–M9**: Chỉ số KPI chính trên hai hệ thống **Spring PetClinic** (Java/REST) và **Online Boutique** (Go+Python/gRPC), độ sâu 1–3 hop, Containment Specificity, Ragas LLM-Judge và định vị Semantic-Seed.
2. **Trình khám phá 18 kịch bản (`PC-01..09`, `OB-01..09`)**: Lọc theo hệ thống / phân tập (`test`/`dev`) / loại thay đổi, xem diff `change.patch` tô màu, nhấp nút trên đồ thị đường phụ thuộc 1–3 hop để mở đúng mã nguồn gốc (baseline), và so sánh trực tiếp 3 cột **B1 (Graph-Only) · B4 (Vector-RAG) · B5 (Code-GraphRAG)** cùng các cấu hình Ablation (`hop=1/2/3`, `Topology-Only`, `Semantic-Seed`), bật/tắt đối chiếu Ground Truth (TP/FP/FN), trích dẫn nguyên văn và lỗi validator.
3. **Biểu đồ & Bảng công bố M9**: 4 biểu đồ 300 DPI (nhấp để phóng to) và toàn bộ 5 bảng số liệu chuẩn + bảng phân tích lỗi 26/154 + bảng Semantic-Seed 12/14.
4. **Sandbox kiểm kỹ thuật PetClinic P02/P03 (Bản gốc 05/11)**: Giữ nguyên toàn bộ luồng parser → hai Neo4j → retrieval 1/2/3 hop → bảy context previews (chưa gọi LLM) cùng các bài test bảo mật và Browser QA cũ.

## Mở màn hình

Từ gốc repository, với Node.js 24+:

```powershell
# Chế độ chỉ xem (không cần Docker — mở đủ 18 ca, biểu đồ M9 và bằng chứng đã lưu):
node demo/petclinic-workbench/server.mjs

# Chế độ cho phép chạy lại sandbox P02/P03 bằng Docker:
node demo/petclinic-workbench/server.mjs --allow-run
```

Mở **http://127.0.0.1:8790**. Nếu port đang dùng, thêm `--port 8791`. Server chỉ lắng nghe loopback (`127.0.0.1`), áp dụng CSP nghiêm ngặt, kiểm tra Host/Origin/Token và danh sách route/ảnh allowlist cố định.

## Ảnh chụp màn hình thực tế (xem nhanh trên GitHub)

### 1. Tổng quan chỉ số M8–M9 & bộ lọc 18 kịch bản
![Tổng quan KPI M8-M9 và bộ lọc kịch bản](screenshots/01_overview_kpis.png)

### 2. Đồ thị đường phụ thuộc 1–3 hop & Patch thay đổi (`OB-07` · Online Boutique gRPC)
![Đồ thị phụ thuộc 1-3 hop và Patch thay đổi OB-07](screenshots/02_explorer_ob07_graph_diff.png)

### 3. So sánh trực tiếp 3 cột `B1` · `B4` · `B5` (`OB-07`: B4 bỏ sót 6 hàm, B5 đạt 7/7)
![So sánh 3 phương pháp B1 B4 B5 trên OB-07](screenshots/03_explorer_ob07_b1_b4_b5.png)

---

## Chi tiết phần Sandbox PetClinic P02/P03 (Bản gốc 05/11)

Một màn hình cho P02/P03: xem source/patch, chạy mới parser → hai Neo4j → retrieval 1/2/3 hop → bảy context previews. Phân biệt bằng chứng đã lưu với kết quả lượt chạy mới. **Chưa gọi LLM, sinh prediction CIA hoặc chấm điểm.**

1. Chọn P02 hoặc P03. Lần đầu màn hình đọc bộ bằng chứng đã công bố ngày 05/11, có kiểm manifest/hash và source binding.
2. Chọn snapshot và số hop, bấm Method để xem source đúng dòng. Mỗi mũi tên đều thuộc witness path; node thiếu hoặc không nằm trên đường đi không thành negative.
3. Xem patch và đổi route context lexical/graph/kết hợp. Context luôn dùng baseline + proposed patch; chọn mutated chỉ đổi phần kiểm kỹ thuật/source, không đưa đáp án mutated vào context.
4. Bấm **Chạy kiểm tra mới**. Theo dõi các phase thực, đợi cleanup hoàn tất. Kết quả chỉ thay sau khi cả chuỗi thành công; lỗi giữ trạng thái và kết quả trước đó được ghi rõ.
5. Tải JSON trình bày nếu cần. Đây là dữ liệu trình bày dẫn xuất, không phải raw source byte archive hoặc quyết định review. Original artifacts/logs/manifests nằm trong thư mục run riêng.

## Điều kiện chạy mới

- Docker Desktop Linux engine đã sẵn sàng.
- Python image `sha256:63c6e72e510d658265cf956b0e589ec7b55c6049b766b6b68120253f7ee06281` và Neo4j image `sha256:5a015e53de1895e7eee1574ae0325cf8c4b89587222778108c594bdd45a474b5` đã có trong cache. Runner dùng `--pull never`, không tải bù.
- Byte code/input từ `evidence/petclinic-20261105/` còn đúng manifest. Không cần Git checkout implementation bí mật hoặc thư mục intake local cũ để chạy hai profile này.

Không cần API key hoặc model cache. Mỗi snapshot có một DB mới trên internal network thuộc riêng run, không public port/project volume. Python chỉ được mount source/code/probe đọc và thư mục output riêng được ghi; không mount nhãn, notes, credential, toàn repo hoặc Docker socket. P02/P03 dùng đúng parser đã kiểm riêng của từng ca; không đổi parser/schema/hop để làm đẹp kết quả.

Mỗi lượt tạo thư mục mới dưới `handoff-out/petclinic-workbench/`, giữ stdout/stderr/exit, input/code copies, Cypher/DB dumps/retrieval, context, event trail, preservation và cleanup. Không ghi đè run cũ. Khi dừng server bằng Ctrl+C, server chờ run đang chạy kết thúc/cleanup; đóng tab không hủy sandbox giữa chừng.

## CLI và kiểm lại

```powershell
node pipeline/petclinic-workbench/runner.mjs --case P02
node pipeline/petclinic-workbench/runner.mjs --case P03
node scripts/check_petclinic_workbench.mjs --run NEW_RUN_DIRECTORY
node --test pipeline/petclinic-workbench/core.test.mjs demo/petclinic-workbench/server.test.mjs
```

Checker chỉ đọc bộ evidence, đối chiếu code/input/receipt, database trống, full-property parity, witnesses/source chunks, context và cleanup. Không chạy lại parser/DB/model hoặc duyệt nhãn. Browser QA riêng dùng Chrome/Playwright có sẵn và **chạy thật một lượt P03**:

```powershell
node scripts/check_petclinic_workbench_browser.mjs
```

Browser QA có một lỗi HTTP mô phỏng chỉ để kiểm giao diện từ chối, được khai riêng; không phải lỗi runtime PetClinic thật hoặc nhãn benchmark.

## Giới hạn còn mở

- Đây là chuỗi kỹ thuật live đến context; full GraphRAG/Vector RAG + LLM và output Method/API/Service chính thức chưa hoàn tất.
- BM25 là lexical, chưa có dense/vector retrieval cho P02/P03. Cap 32.768 byte preview chưa là token budget/full provider request công bằng.
- Reachability, contract metadata và import parity không chứng minh behavioral impact hoặc repair. P03 record accessor/nested IDs/serialization/dataflow vẫn có phần unsupported; false breaker flag ngoài mẫu hỗ trợ không chứng minh không có protection runtime.
- Không tái chạy HTTP ứng dụng hoặc sửa evidence runtime/labels. Mọi nhãn vẫn pending_review; chưa test lock/scoring/P04 hoặc công bố thêm GitHub từ màn hình.
- Server giữ danh sách job trong phiên chạy, không có lịch sử toàn bộ run sau khi khởi động lại. Artifacts trên đĩa vẫn được giữ để kiểm bằng CLI.
