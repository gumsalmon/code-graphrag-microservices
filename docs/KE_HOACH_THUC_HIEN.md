# Kế hoạch Triển khai Chi tiết 4 Tuần (Hệ thống Code GraphRAG & Bài báo Tạp chí Quốc tế)

**Ngày phê duyệt:** 07/12/2026  
**Chủ trì phê duyệt:** Ngô Đức Huy  
**Tài liệu kỷ luật bắt buộc đi kèm:** [`AGENTS.md`](../AGENTS.md)  
**Chuẩn phạm vi cao nhất:** [`docs/THUYET_MINH_MOI_NHAT.md`](THUYET_MINH_MOI_NHAT.md)  

---

## 0. Hiện trạng điểm xuất phát trên Laptop mới (đã xác minh ngày 07/12/2026)

Thông tin nền tảng để AI thực thi (Neon) bắt đầu ngay từ **Mốc M1** mà không cần quét lại từ đầu:
- **Git & Gói chuyển máy:**
  - Nhánh hiện tại: `codex/petclinic-review-20261105`, HEAD `7027268` (`7027268bcabbcbb9562d75564bc2e04be4245690`).
  - Gói chuyển `C:\Tapchiquocte\Tailieu_goichuyen\code-graphrag-transfer.zip` khớp 100% SHA-256 (`4dbb1c66463a32b89f11f4f348514dd309ca3278c5a297c8edd80f497b7d1b9f`).
  - Đủ 6/6 thư mục bằng chứng trong `handoff-out/` (`p02-build`, `p02-baseline`, `p01-pipeline`, `petclinic-source-setup`, `literature-foundations-20261119`, `literature-review-20261120`).
- **Môi trường trên Laptop mới:**
  - **Đã sẵn sàng:** Git `2.45.1.windows.1`, Node.js `v24.19.0` (`npm 11.17.0`), Docker Desktop `29.8.0` (Linux Engine `x86_64` đang chạy, RAM cấp cho engine ~7.57 GiB / `8,130,293,760` bytes).
  - **Cần thiết lập ở Mốc M1:**
    - Docker chưa có image nào của dự án (cần build Python 3.11 image + pull `neo4j@sha256:5a015e53de1895e7eee1574ae0325cf8c4b89587222778108c594bdd45a474b5`).
    - Chưa có `handoff-out/p01-deps/model-cache` (ONNX `all-MiniLM-L6-v2`) và `handoff-out/p01-deps/implementation`.
    - Trên host Windows: `py` trỏ tới Python 3.14 nhưng `python` đang trỏ vào Windows Store alias; host chỉ có JRE 1.8 (`java`), không có JDK 17/Maven. **Quyết định kiến trúc:** chạy toàn bộ môi trường Python 3.11 + Tree-sitter + ChromaDB + Neo4j + Scorer/Ragas **bên trong Docker container chuẩn hóa** để đảm bảo tái lập 100% và không phụ thuộc cấu hình lẻ trên host.

---

## 1. Năm lỗ hổng kỹ thuật & rủi ro khoa học lớn nhất cần giải quyết trước

1. **Nghẽn quy trình thủ công (Process Over-Engineering) làm rỗng phần thực nghiệm lõi:**
   Repo hiện có gần 90 script đóng gói/kiểm nhận riêng lẻ cho P01–P03 nhưng **0 cặp dự đoán LLM hợp lệ hoàn chỉnh**, **0 dòng code chấm điểm (scorer) chạy ra P/R/F1** và **0 kết quả Ragas**. Giải pháp: Chuyển sang **1 Unified Pipeline CLI duy nhất** chạy chung cho mọi kịch bản, giữ nguyên tính bất biến của `handoff-out/` và tính độc lập của nhãn.
2. **Độ lệch giữa Thuyết minh mới và Code hiện có:**
   - Thuyết minh cam kết **2 hệ thống** (**Spring PetClinic** REST + **Google Cloud Online Boutique** gRPC), truy vết **1–3 hop**, phân tích cấp **Method / API / Service**, truy xuất lai (**semantic search tìm seed + duyệt đồ thị 1–3 hop**) và đo **P/R/F1 + Ragas (Faithfulness, Context Precision)**.
   - Code hiện tại mới chỉ có **1 hệ thống (PetClinic Java)**, tối đa **2-hop**, chỉ có `known-seed`, và JSON đầu ra mới chỉ xuất cấp `Method`.
3. **Bẫy "Corpus 3 file" làm mất tính công bằng khi so sánh Vector RAG với GraphRAG:**
   Pilot P01 chỉ nạp 3 file Java vào ChromaDB với `top-k = 5`. Phải nâng lên **index toàn bộ lát cắt mã nguồn đa dịch vụ của từng hệ thống** vào cả ChromaDB và Neo4j dưới **cùng một trần Token thực tế (token ceiling)**.
4. **Cỡ mẫu quá nhỏ (`N = 3` pilot) và thiếu Baseline không dùng LLM:**
   Cần tối thiểu **18 kịch bản kiểm thử có kiểm soát** (9 PetClinic REST + 9 Online Boutique gRPC; tách 4 Dev + 14 Held-out Test) và bắt buộc có nhánh **B1 (`Graph-Only` không dùng LLM)** để chứng minh `Code GraphRAG + LLM` giảm thiểu dương tính giả (over-approximation) trên các thay đổi tương thích ngược hoặc có cơ chế fallback.
5. **Giới hạn RAM Docker (~7.57 GiB) và vướng mắc công cụ `PyCG` trong thuyết minh:**
   - Tách luồng kiểm chứng runtime (chỉ bật cặp container provider–consumer tối giản khi cần thu bằng chứng nhãn) khỏi luồng thực nghiệm tĩnh (chỉ chạy Neo4j + container Python/ChromaDB tốn <1.5 GB RAM).
   - Dùng **Tree-sitter** làm nền tảng phân tích tĩnh đa ngôn ngữ (`Java`, `Go`, `Python`) kết hợp bộ đọc `.proto`; riêng với các dịch vụ Python của Online Boutique (`recommendationservice` / `emailservice`), bổ sung bộ trích xuất Call Graph Python (kèm kiểm tra tương thích `PyCG`/Python `ast` và ghi nhận phạm vi kỹ thuật minh bạch trong bài báo).

---

## 2. Phân loại phạm vi: Cắt phần thừa — Giữ nguyên chuẩn khoa học

### (A) Hạng mục BẮT BUỘC PHẢI HOÀN CHỈNH
1. **Hai hệ thống mã nguồn mở thật, ghim cứng commit SHA:**
   - **Spring PetClinic Microservices (Java / Spring REST, commit `3858f9c630cf989bb6809a86edf47c2be78dc9f1`, config `323993ce2519c6d02df63e08bf4458d123d3b611`):** lát cắt đầy đủ 4 dịch vụ ứng dụng (`api-gateway`, `customers-service`, `visits-service`, `vets-service` + cấu hình route YAML).
   - **Google Cloud Online Boutique (gRPC / Protobuf + Go + Python, commit `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`):** lát cắt cốt lõi 6 dịch vụ Go + Python (`frontend`, `checkoutservice`, `productcatalogservice`, `shippingservice`, `recommendationservice`, `emailservice`) tạo chuỗi gọi liên dịch vụ **1-hop, 2-hop, 3-hop thật** (xem `data/MANIFEST.md`).
2. **Đồ thị tri thức mã nguồn tất định trên Neo4j:**
   Schema thống nhất (`Service`, `Class`, `Method`, `Endpoint` và cạnh `CONTAINS`, `EXPOSES`, `CALLS`, `INVOKES_API`, `INVOKES_RPC`, `ROUTES_TO`) kèm metadata hợp đồng (tham số required/default, kiểu dữ liệu, field Protobuf, circuit-breaker/fallback) và danh sách `unresolved` trung thực.
3. **Unified Pipeline với 3 phương pháp đối chứng công bằng + Ablation:**
   - **B1 (`Graph-Only`):** Duyệt ngược đồ thị 1–3 hop trên Neo4j, không dùng LLM.
   - **B4 (`Vector-RAG`):** Chunking mã nguồn toàn lát cắt hệ thống → ChromaDB (`all-MiniLM-L6-v2`) → `top-k` → cùng model LLM, cùng prompt schema, cùng trần token.
   - **B5 (`Code-GraphRAG`):** Định vị seed (`known-seed` chính + thực nghiệm `semantic-seed`) → duyệt ngược 1–3 hop kèm metadata hợp đồng & đoạn mã chứng cứ → cùng model LLM dự đoán 3 cấp (**`Method`**, **`API`**, **`Service`**) có trích dẫn (`evidence_id`, `quote`, `dependency_path`).
   - **3 trục Ablation:** Độ sâu (`1-hop` vs `2-hop` vs `3-hop`); Thành phần biểu diễn (`Topology-only` vs `Contract-enriched`); Định vị seed (`Known-seed` vs `Semantic-seed`).
4. **Bộ Microservice Impact Benchmark v1.0 (18 kịch bản có nhãn thẩm định độc lập):**
   9 ca PetClinic REST + 9 ca Online Boutique gRPC (4 ca Development + 14 ca Held-out Evaluation), phủ đủ 1–3 hop, có cả breaking input, breaking response schema, subtle behavioral/fallback và non-breaking negative controls. Người lập nhãn ≠ người rà soát; khóa `BENCHMARK_LOCK.sha256` trước khi chấm tập Held-out.
5. **Đo lường định lượng đầy đủ:**
   - **Chính:** `Precision`, `Recall`, `F1-Score` (Micro/Macro) ở 3 cấp `Method` / `API` / `Service`, theo hop & theo hệ thống, kèm kiểm định hoán vị ghép cặp (`paired permutation test`) và thống kê `abstention/unknown`, latency, token usage.
   - **Bổ trợ:** **Ragas** (`Faithfulness`, `Context Precision`) cho `Vector-RAG` vs `Code-GraphRAG`.
6. **Bản thảo bài báo tiếng Anh hoàn chỉnh chuẩn tạp chí quốc tế** + script kiểm toán truy vết 1-1 mọi con số về raw JSON trong `handoff-out/`.

### (B) Hạng mục CẮT hoặc đưa vào *Limitations / Future Work*
1. **Cắt** phân tích sâu nội bộ các dịch vụ ngôn ngữ phụ còn lại của Online Boutique (C#, Node.js, Java AdService) ngoài lát cắt 6 dịch vụ Go + Python + `.proto` đã chọn.
2. **Cắt** giao tiếp bất đồng bộ (Kafka/RabbitMQ/Event-driven) và Distributed Tracing động (OpenTelemetry/Jaeger) → đưa vào *Future Work* (khớp Mục 15 thuyết minh mới).
3. **Cắt** việc khởi chạy full 11 container Kubernetes của Online Boutique cho mọi kịch bản → chỉ dùng cặp container tối giản hoặc contract harness khi cần xác minh hành vi runtime.
4. **Cắt** IDE Plugin, GitHub Action CI/CD và việc viết mới hoàn toàn giao diện Web → chỉ mở rộng nhẹ `demo/petclinic-workbench` để hiển thị kết quả Unified Pipeline làm hình minh họa bài báo & học liệu.
5. **Cắt** chạy dàn trải nhiều họ LLM đắt tiền → cố định **1 model LLM chính thức ổn định** cho toàn bộ ma trận so sánh để kiểm soát biến nhiễu.
6. **Cắt** quy trình đóng gói ZIP R1/R2 + HTML riêng cho từng ca lẻ → chuẩn hóa thành một cấu trúc duy nhất trong `benchmark/v1/`.

---

## 3. Lộ trình 12 Mốc Thực hiện Chi tiết (2–3 ngày / mốc — Tổng 28 ngày)

### Bảng theo dõi trạng thái tổng thể
- [x] **M1 (Ngày 1–2):** Thiết lập kỷ luật dự án, dựng môi trường Docker/Cache trên Laptop mới & tái lập P01. *(Hoàn thành ngày 07/12/2026 — bằng chứng: `handoff-out/env-verify/20261207T045131621Z-a5d84665` và `handoff-out/p01-pipeline/20261207T045346876Z-f6e90e16`)*
- [x] **M2 (Ngày 3–5):** Mở rộng Parser Java/Spring & Đồ thị Neo4j toàn lát cắt Spring PetClinic (1–3 hop). *(Hoàn thành ngày 07/12/2026 — bằng chứng: `handoff-out/graph-petclinic/20261207T051938279Z-eb9618fe`)*
- [x] **M3 (Ngày 6–7):** Xây dựng Parser `.proto` + Go/Python & Đồ thị Neo4j cho Google Cloud Online Boutique. *(Hoàn thành ngày 07/12/2026 — bằng chứng: `handoff-out/boutique-source-setup/20261207T052251284Z-41a51d0c` và `handoff-out/graph-boutique/20261207T053227589Z-7f71b93e`)*
- [x] **M4 (Ngày 8–10):** Xây dựng Unified Pipeline Engine (`B1 Graph-only`, `B4 Vector-RAG`, `B5 Code-GraphRAG`, 3 cấp đầu ra, token ceiling `10.000`, truy vấn ChromaDB chuẩn hóa 100% provider-only). *(Hoàn thành & kiểm chứng `14/14` Node test + `11/11` pytest)*
- [x] **M5 (Ngày 11–12):** Tích hợp LLM Runner ổn định & chạy Smoke E2E trên tập Development (`gemini-3.5-flash-lite`, `PROMPT_VERSION 2.3`, DPAPI key). *(Hoàn thành — bằng chứng: `handoff-out/unified-infer/20261208T023517582Z-b7bf7fc6`)*
- [x] **M6 (Ngày 13–14):** Xây dựng, thẩm định độc lập & khóa `BENCHMARK_LOCK.sha256` cho Benchmark v1.0 (18 kịch bản: 4 `dev` + 14 `test`). *(Hoàn thành — khóa SHA-256 `d7f043687753e8c18cd284896614f8acdef040bd75e9f2ebe6863277b8729ea3`)*
- [x] **M7 (Ngày 15–16):** Xây dựng bộ chấm điểm tự động (`P/R/F1` đa cấp + kiểm định thống kê hoán vị ghép cặp + `Ragas 0.4.4`). *(Hoàn thành — `evaluation/cia_scorer.py`, `evaluation/ragas_evaluator.py`, `scripts/run_evaluation.mjs`)*
- [x] **M8 (Ngày 17–19):** Chạy chiến dịch thực nghiệm chính thức & 3 trục Ablation trên tập Held-out `test` (chuẩn hóa 100% provider-only query, `154/154` calls `0` lỗi hạ tầng + Ragas LLM-Judge `23/23`). *(Hoàn thành ngày 09/12/2026 — bằng chứng: `handoff-out/campaign/20261209T035035142Z-039224cd`, `handoff-out/evaluation/20261209T042259080Z-f7403bee`, `handoff-out/evaluation/20261209T042321355Z-1c17e759`)*
- [x] **M9 (Ngày 20–21):** Kiểm toán số liệu, sinh bảng LaTeX/CSV, biểu đồ tự động & phân tích lỗi (`Error Analysis`). *(Hoàn thành ngày 09/12/2026 — bằng chứng: `handoff-out/paper-artifacts/20261209T043752988Z-5cdcfa2b`, `audit_paper_numbers.mjs` đạt `773/773` assertions / `0` sai lệch)*
- [ ] **M10 (Ngày 22–24):** Biên soạn Phần 1–4 bản thảo bài báo tạp chí quốc tế (Tiếng Anh).
- [ ] **M11 (Ngày 25–26):** Biên soạn Phần 5–8 bản thảo bài báo (Results, Ablation, Case Studies, Threats to Validity).
- [ ] **M12 (Ngày 27–28):** Kiểm chứng tái lập phòng sạch (Clean-room), cập nhật Demo học liệu & dự thảo Báo cáo tổng kết.

---

### TUẦN 1: Môi trường, Chuẩn hóa & Đồ thị Tri thức 2 Hệ thống (Ngày 1 – Ngày 7)

#### Mốc M1 (Ngày 1–2): Thiết lập môi trường Docker/Cache trên Laptop mới & Tái lập Baseline P01
- **Mục tiêu:** Dựng đầy đủ Docker images (Python 3.11 kèm dependencies đã ghim version + Neo4j `5.26.0`), khởi tạo ONNX model cache (`all-MiniLM-L6-v2`) và chạy lại thành công luồng `p01` sẵn có trên máy mới để chứng minh nền tảng sạch.
- **File / Module cần làm:**
  - `pipeline/docker/Dockerfile.py311` (kế thừa `pipeline/p01/Dockerfile`, ghim rõ `tree-sitter==0.25.2`, `tree-sitter-java==0.23.5`, `tree-sitter-go==0.25.0`, `tree-sitter-python`, `chromadb==1.5.9`, `neo4j==5.28.1`, `tiktoken`, `ragas`, `scipy`/`numpy`, `pytest==9.1.1`).
  - `scripts/setup_env_laptop.mjs` (kiểm tra Docker Linux engine, chuẩn bị `handoff-out/p01-deps/model-cache` và sparse checkout `implementation` đúng SHA `e95613795133088621117179c9fb9592dab62b16`, ghi biên bản môi trường).
- **Lệnh chạy kiểm chứng:**
  ```powershell
  docker build --platform linux/amd64 -t code-graphrag-env:py311 -f pipeline/docker/Dockerfile.py311 .
  docker pull neo4j@sha256:5a015e53de1895e7eee1574ae0325cf8c4b89587222778108c594bdd45a474b5
  node scripts/setup_env_laptop.mjs
  node scripts/run_p01_pipeline.mjs prepare --python-image code-graphrag-env:py311
  node scripts/check_p01_pipeline.mjs --run handoff-out/p01-pipeline/<NEW_RUN_ID>
  ```
- **Bằng chứng đầu ra & DoD:**
  - `handoff-out/env-verify/<RUN_ID>/env_manifest.json` ghi nhận đủ image digest và SHA-256 ONNX archive (`913d7300ceae3b2dbc2c50d1de4baacab4be7b9380491c27fab7418616a16ec3`).
  - `handoff-out/p01-pipeline/<NEW_RUN_ID>/result.json` đạt `"status": "prepared_fresh_graph_and_retrieval_no_llm"` và `check_p01_pipeline.mjs` thoát với `exit code 0`.

#### Mốc M2 (Ngày 3–5): Mở rộng Parser Java/Spring & Đồ thị Neo4j toàn lát cắt Spring PetClinic (1–3 hop)
- **Mục tiêu:** Mở rộng trích xuất đồ thị tĩnh từ 3–6 file lẻ lên **toàn bộ lát cắt 4 microservices của Spring PetClinic** (`api-gateway`, `customers-service`, `visits-service`, `vets-service` tại commit `3858f9c6...` và config `323993ce...`), bao phủ chuỗi 1–3 hop (Controller → Service/Client → REST Endpoint → Repository/Mapper) và route `application.yml`.
- **File / Module cần làm:** *(Tạo mới trong `src/graph_builder/`, không sửa đè thư mục frozen `implementation/petclinic-reviewed-20261105/`)*
  - `src/graph_builder/schema.py`
  - `src/graph_builder/java_spring_parser.py`
  - `src/graph_builder/neo4j_loader.py`
  - `scripts/build_system_graph.mjs`
  - `tests/test_java_spring_parser.py`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  docker run --rm -v "${PWD}:/work" -w /work code-graphrag-env:py311 pytest -v tests/test_java_spring_parser.py
  node scripts/build_system_graph.mjs --system petclinic
  ```
- **Bằng chứng đầu ra & DoD:**
  - `handoff-out/graph-petclinic/<RUN_ID>/` chứa `graph.json`, `import.cypher`, `neo4j_dump.json`, `unresolved.json` và `checksums.sha256`.
  - Unit tests xanh 100%; nạp vào container Neo4j thật đảm bảo tính lũy đẳng (import 2 lần không sinh cạnh trùng) và truy vấn Cypher kiểm chứng được đường đi 1-hop, 2-hop, 3-hop có tọa độ file/dòng chính xác.

#### Mốc M3 (Ngày 6–7): Xây dựng Parser `.proto` + Go/Python & Đồ thị Neo4j cho Google Cloud Online Boutique
- **Mục tiêu:** Ghim commit SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389` của Online Boutique, xây dựng bộ parser `.proto` + Go (`tree-sitter-go`) + Python (`tree-sitter-python` / AST call graph) cho lát cắt 6 dịch vụ (`frontend`, `checkoutservice`, `productcatalogservice`, `cartservice`, `currencyservice`, `recommendationservice`) và nạp vào cùng schema Neo4j.
- **File / Module cần làm:**
  - Cập nhật `data/MANIFEST.md` (bổ sung mục Online Boutique SHA `38e7348eb289eb5b87c0c6e8cb19ced0449dc389`).
  - `scripts/prepare_boutique_sources.mjs`
  - `src/graph_builder/proto_parser.py`
  - `src/graph_builder/go_grpc_parser.py`
  - `src/graph_builder/python_grpc_parser.py`
  - `tests/test_boutique_parser.py`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  node scripts/prepare_boutique_sources.mjs --download
  docker run --rm -v "${PWD}:/work" -w /work code-graphrag-env:py311 pytest -v tests/test_boutique_parser.py
  node scripts/build_system_graph.mjs --system online-boutique
  ```
- **Bằng chứng đầu ra & DoD:**
  - `handoff-out/boutique-source-setup/<RUN_ID>/sources.json` xác nhận đúng commit SHA.
  - `handoff-out/graph-boutique/<RUN_ID>/neo4j_verification.json` chứng minh Neo4j nối thành công các cạnh `INVOKES_RPC` và `CALLS` xuyên qua 6 dịch vụ với các tuyến 1-hop, 2-hop và 3-hop thật (ví dụ: `frontend` → `checkoutservice` → `productcatalogservice` / `cartservice` / `currencyservice`).

---

### TUẦN 2: Pipeline Đối chứng Công bằng & Bộ Benchmark 18 Kịch bản (Ngày 8 – Ngày 14)

#### Mốc M4 (Ngày 8–10): Xây dựng Unified Pipeline Engine (B1, B4, B5 + 3 cấp dự đoán + Token Budget)
- **Mục tiêu:** Xây dựng bộ chuẩn bị ngữ cảnh và kiểm tra đầu ra thống nhất cho cả PetClinic và Online Boutique:
  - Index toàn bộ lát cắt hệ thống vào ChromaDB (`all-MiniLM-L6-v2`).
  - Hỗ trợ cả `known-seed` và `semantic-seed`.
  - Xuất ngữ cảnh công bằng dưới cùng trần Token thực (`TOKEN_CEILING` đo bằng tokenizer) cho `B4 (Vector-RAG)` và `B5 (Code-GraphRAG)` (cùng các cờ ablation `hop=1|2|3`, `topology_only`), kèm kết quả tất định của `B1 (Graph-Only)`.
  - Chuẩn hóa JSON Schema đầu ra ở đủ **3 cấp: `Method`, `API`, `Service`** kèm kiểm tra trích dẫn `evidence_id` và `quote`.
- **File / Module cần làm:**
  - `pipeline/unified/indexer.py`
  - `pipeline/unified/seed_locator.py`
  - `pipeline/unified/context_builder.py`
  - `pipeline/unified/output_contract.mjs`
  - `pipeline/unified/validator.mjs`
  - `pipeline/unified/unified.test.mjs`
  - `scripts/run_unified_pipeline.mjs` (chế độ `prepare`)
- **Lệnh chạy kiểm chứng:**
  ```powershell
  node --test pipeline/unified/unified.test.mjs
  node scripts/run_unified_pipeline.mjs prepare --case dev-petclinic-p01 --methods B1,B4,B5 --hops 1,2,3
  node scripts/run_unified_pipeline.mjs prepare --case dev-boutique-p04 --methods B1,B4,B5 --hops 1,2,3
  ```
- **Bằng chứng đầu ra & DoD:**
  - `handoff-out/unified-prepare/<RUN_ID>/` sinh đủ request offline cho B1, B4, B5; kiểm tra tự động xác nhận không vượt trần token, không đọc bất kỳ file nhãn nào (`labels_read: false`), và giữ đầy đủ `checksums.sha256`.

#### Mốc M5 (Ngày 11–12): Tích hợp LLM Runner ổn định & Chạy Smoke E2E trên tập Development
- **Mục tiêu:** Hoàn thiện bộ gọi LLM có kiểm soát lỗi hạ tầng (chỉ retry kèm exponential backoff khi gặp HTTP `429`/`503`/timeout mạng, lưu nguyên vẹn log từng attempt, latency và `usageMetadata`), không hardcode key, và chạy thông suốt E2E trên 4 ca Development.
- **File / Module cần làm:**
  - `pipeline/unified/llm_runner.mjs`
  - `pipeline/unified/llm_runner.test.mjs`
  - Mở rộng lệnh `infer` trong `scripts/run_unified_pipeline.mjs`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  node --test pipeline/unified/llm_runner.test.mjs
  node scripts/run_unified_pipeline.mjs infer --prepare-run handoff-out/unified-prepare/<PREPARE_RUN_ID> --provider gemini --model <APPROVED_MODEL> --confirm-send
  ```
- **Bằng chứng đầu ra & DoD:**
  - `handoff-out/unified-infer/<RUN_ID>/` chứa phản hồi thật từ LLM cho cả `B4` và `B5` trên PetClinic & Online Boutique, vượt qua 100% kiểm tra của `validator.mjs` ở cả 3 cấp `Method`/`API`/`Service`.

#### Mốc M6 (Ngày 13–14): Xây dựng, Thẩm định Độc lập & Khóa Microservice Impact Benchmark v1.0 (18 kịch bản)
- **Mục tiêu:** Thiết lập bộ **Microservice Impact Benchmark v1.0** gồm **18 kịch bản** (**9 ca PetClinic REST + 9 ca Online Boutique gRPC**; chia thành **4 ca Development** và **14 ca Held-out Evaluation**), bao phủ 1–3 hop và 4 nhóm thay đổi (breaking input, breaking response schema, behavioral/fallback, non-breaking negative).
- **File / Module cần làm:**
  - `benchmark/v1/PROTOCOL.md`
  - `benchmark/v1/scenarios/<CASE_ID>/` (`scenario.json`, `change.patch`, `universe.json`, `evidence_notes.md`, kèm log runtime probe nơi áp dụng)
  - `benchmark/v1/labels/<CASE_ID>.labels.json` & `benchmark/v1/REVIEW_LOG.json` (bắt buộc ghi rõ người lập nhãn độc lập từ source/contract/runtime và người rà soát độc lập, hoàn tất trước khi chạy đánh giá tập `test`)
  - `scripts/verify_benchmark_v1.mjs`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  node scripts/verify_benchmark_v1.mjs --benchmark benchmark/v1 --strict --write-lock
  ```
- **Bằng chứng đầu ra & DoD:**
  - File `benchmark/v1/BENCHMARK_LOCK.sha256` được sinh ra và khóa cứng trước khi chạy inference tập `test`; `verify_benchmark_v1.mjs` trả `exit code 0` (18/18 patch apply sạch trên baseline SHA, mọi ID trong nhãn đều hợp lệ trong `universe.json`, không trùng nhóm biến thể giữa `dev` và `test`).

---

### TUẦN 3: Chấm điểm Định lượng (P/R/F1 + Ragas), Chiến dịch Thực nghiệm & Phân tích Lỗi (Ngày 15 – Ngày 21)

#### Mốc M7 (Ngày 15–16): Xây dựng Bộ đánh giá Định lượng (`P/R/F1` đa cấp + Kiểm định thống kê + `Ragas`)
- **Mục tiêu:** Cài đặt bộ chấm điểm chính xác tuyệt đối theo protocol (`Precision`, `Recall`, `F1` Micro/Macro ở 3 cấp `Method`/`API`/`Service`, phân rã theo hop `1/2/3` và hệ thống, xử lý đúng `abstention/unknown` không làm giảm mẫu số Recall, kèm `paired_permutation_test`) và module đo **Ragas** (`Faithfulness`, `Context Precision`).
- **File / Module cần làm:**
  - `evaluation/cia_scorer.py`
  - `evaluation/ragas_evaluator.py`
  - `scripts/run_evaluation.mjs`
  - `tests/test_cia_scorer.py`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  docker run --rm -v "${PWD}:/work" -w /work code-graphrag-env:py311 pytest -v tests/test_cia_scorer.py
  node scripts/run_evaluation.mjs --infer-run handoff-out/unified-infer/<DEV_RUN_ID> --split dev --with-ragas
  ```
- **Bằng chứng đầu ra & DoD:**
  - `pytest` xanh 100% các ca biên của scorer; thư mục `handoff-out/evaluation/<DEV_EVAL_RUN_ID>/` xuất đầy đủ `cia_metrics.json`, `ragas_metrics.json`, `per_case_breakdown.csv` trên tập `dev`.

#### Mốc M8 (Ngày 17–19): Chạy Chiến dịch Thực nghiệm Chính thức & 3 trục Ablation trên tập Held-out
- **Mục tiêu:** Chạy toàn bộ ma trận thực nghiệm chính thức trên tập Held-out (`split=test`, kiểm tra khớp `BENCHMARK_LOCK.sha256` trước khi chạy):
  1. **So sánh chính:** `B1 (Graph-Only)` vs `B4 (Vector-RAG)` vs `B5 (Code-GraphRAG)` (lặp `R=3` lượt cho các cấu hình LLM để đo trung bình và độ lệch chuẩn).
  2. **Ablation độ sâu:** `1-hop` vs `2-hop` vs `3-hop`.
  3. **Ablation biểu diễn:** `Topology-Only` vs `Contract-Enriched`.
  4. **Ablation định vị seed:** `Known-Seed` vs `Semantic-Seed`.
- **File / Module cần làm:**
  - `scripts/run_experiment_campaign.mjs`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  node scripts/run_experiment_campaign.mjs --benchmark benchmark/v1 --split test --lock-file benchmark/v1/BENCHMARK_LOCK.sha256 --confirm-budget
  node scripts/run_evaluation.mjs --campaign-run handoff-out/campaign/<CAMPAIGN_RUN_ID> --with-ragas
  ```
- **Bằng chứng đầu ra & DoD:**
  - `handoff-out/campaign/<CAMPAIGN_RUN_ID>/` và `handoff-out/evaluation/<OFFICIAL_EVAL_RUN_ID>/` chứa trọn bộ raw requests/responses, telemetry (latency, token usage, failed attempts nếu có), kết quả P/R/F1, p-values, Ragas scores và `checksums.sha256`.

#### Mốc M9 (Ngày 20–21): Kiểm toán Số liệu, Sinh Bảng/Biểu đồ Tự động & Phân tích Lỗi (Error Analysis)
- **Mục tiêu:** Sinh tự động bằng script toàn bộ bảng LaTeX/CSV và biểu đồ PDF/PNG từ `handoff-out/evaluation/<OFFICIAL_EVAL_RUN_ID>/`; phân tích chi tiết các ca thành công và thất bại thực tế từ log.
- **File / Module cần làm:**
  - `evaluation/generate_paper_artifacts.py`
  - `scripts/audit_paper_numbers.mjs`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  docker run --rm -v "${PWD}:/work" -w /work code-graphrag-env:py311 python evaluation/generate_paper_artifacts.py --eval-run handoff-out/evaluation/<OFFICIAL_EVAL_RUN_ID>
  node scripts/audit_paper_numbers.mjs --eval-run handoff-out/evaluation/<OFFICIAL_EVAL_RUN_ID>
  ```
- **Bằng chứng đầu ra & DoD:**
  - `handoff-out/paper-artifacts/<RUN_ID>/` sinh đủ 4 bảng chuẩn + biểu đồ chất lượng xuất bản + `error_analysis_report.md`; `audit_paper_numbers.mjs` xác nhận `0` sai lệch giữa bảng xuất ra và dữ liệu JSON gốc.

---

### TUẦN 4: Viết Bản thảo Bài báo Tạp chí Quốc tế & Đóng gói Nghiệm thu (Ngày 22 – Ngày 28)

#### Mốc M10 (Ngày 22–24): Biên soạn Phần 1–4 của Bản thảo Bài báo Quốc tế (Tiếng Anh)
- **Mục tiêu:** Hoàn thành nửa đầu bản thảo bài báo tiếng Anh chuẩn tạp chí quốc tế (nằm trong danh mục tính 0,75–1,0 điểm HĐGSNN thống nhất với giảng viên hướng dẫn): `Abstract`, `1. Introduction`, `2. Background & Related Work`, `3. Proposed Code GraphRAG Architecture`, `4. Benchmark & Experimental Setup`.
- **File / Module cần làm:**
  - `docs/manuscript/v1_journal/main.tex` (hoặc định dạng chuẩn của tạp chí đích)
  - `docs/manuscript/v1_journal/references.bib`
  - `scripts/check_manuscript_citations.mjs`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  node scripts/check_manuscript_citations.mjs --bib docs/manuscript/v1_journal/references.bib --tex docs/manuscript/v1_journal/main.tex
  ```
- **Bằng chứng đầu ra & DoD:**
  - Bản thảo Mục 1–4 hoàn chỉnh, lập luận chặt chẽ, mô tả chính xác 100% thuật toán và kiến trúc trong code; toàn bộ tài liệu trích dẫn có DOI/nguồn thật đã kiểm tra, 0 khóa trích dẫn mồ côi hoặc giả tạo.

#### Mốc M11 (Ngày 25–26): Biên soạn Phần 5–8 (Results, Ablation, Case Studies, Threats to Validity)
- **Mục tiêu:** Hoàn thành nửa sau bản thảo bài báo (`5. Experimental Results & RQ Analysis`, `6. Qualitative Case Studies & Error Analysis`, `7. Threats to Validity`, `8. Conclusion & Future Work`) với bản đồ truy vết từng con số về thư mục `handoff-out/`.
- **File / Module cần làm:**
  - Cập nhật `docs/manuscript/v1_journal/main.tex`
  - `docs/manuscript/v1_journal/NUMBER_TRACEABILITY_MAP.json`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  node scripts/audit_paper_numbers.mjs --eval-run handoff-out/evaluation/<OFFICIAL_EVAL_RUN_ID> --manuscript docs/manuscript/v1_journal/main.tex --map docs/manuscript/v1_journal/NUMBER_TRACEABILITY_MAP.json
  ```
- **Bằng chứng đầu ra & DoD:**
  - Bản thảo bài báo hoàn chỉnh từ đầu đến cuối; `audit_paper_numbers.mjs` trả `exit code 0`, chứng nhận 100% số liệu trong văn bản và bảng biểu khớp tuyệt đối với kết quả chạy thật.

#### Mốc M12 (Ngày 27–28): Kiểm chứng Tái lập Phòng sạch, Cập nhật Demo Học liệu & Hồ sơ Nghiệm thu
- **Mục tiêu:** Kiểm tra toàn bộ test suite và quy trình tái lập từ đầu; cập nhật nhẹ `demo/petclinic-workbench` để xem trực quan đồ thị 1–3 hop & đối chiếu `Vector-RAG` vs `Code-GraphRAG` phục vụ học liệu Khoa (Mục 15 thuyết minh); lập dự thảo Báo cáo tổng kết đề tài tiếng Việt.
- **File / Module cần làm:**
  - Cập nhật `README.md`, tạo `REPRODUCIBILITY.md`, `docs/BAO_CAO_TONG_KET_DU_THAO.md`
  - Bổ sung chế độ đọc run mới cho `demo/petclinic-workbench/server.mjs`
  - `scripts/verify_reproducibility_package.mjs`
- **Lệnh chạy kiểm chứng:**
  ```powershell
  node --test
  docker run --rm -v "${PWD}:/work" -w /work code-graphrag-env:py311 pytest -v
  node scripts/verify_reproducibility_package.mjs
  ```
- **Bằng chứng đầu ra & DoD:**
  - 100% bài test Node.js và Python đạt, không có `skip` hay lỗi ẩn.
  - Gói mã nguồn + dữ liệu benchmark + hướng dẫn tái lập vượt qua kiểm tra `verify_reproducibility_package.mjs`; bản thảo bài báo quốc tế và dự thảo báo cáo tổng kết sẵn sàng trình giảng viên hướng dẫn Hoàng Mạnh Hà.
