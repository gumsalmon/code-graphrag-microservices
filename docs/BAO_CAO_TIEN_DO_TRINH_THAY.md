# Báo cáo Tiến độ Kỹ thuật & Kết quả Thực nghiệm Chính thức (M1 – M9)
## Ứng dụng Code GraphRAG trong Phân tích Tác động Mã nguồn Đa dịch vụ cho Kiến trúc Microservices

- **Cán bộ hướng dẫn:** ThS./TS. Hoàng Mạnh Hà — Khoa Công nghệ thông tin, Trường Đại học Sài Gòn  
- **Nhóm thực hiện:** Ngô Đức Huy (Chủ nhiệm, `3123411117`), Giảng Văn Hiển (`3123411091`), Phạm Nguyên Phát (`3123411221`)  
- **Đối chiếu chuẩn:** [THUYET_MINH_MOI_NHAT.md](file:///c:/Tapchiquocte/code-graphrag-microservices/docs/THUYET_MINH_MOI_NHAT.md) (bản Thầy đã chỉnh sửa, SHA-256 `6af5fcdb...`)  
- **Trạng thái hiện tại (09/12/2026):** **Hoàn tất 100% Tuần 1–3 (Mốc M1 → M9)**: đã xây dựng hoàn chỉnh đồ thị Neo4j 2 hệ thống, Unified Pipeline chuẩn hóa truy vấn **100% provider-only (không rò rỉ tên consumer)**, niêm phong Benchmark v1.0 (`18` kịch bản), hoàn thành chiến dịch thực nghiệm chính thức trên toàn bộ **14 ca Held-out `test`** (`154/154` lời gọi Gemini thật, `0` lỗi hạ tầng, lặp `R = 3` + 3 trục Ablation + Ragas `0.4.4` LLM-Judge `23/23`), và sinh toàn bộ 5 bảng LaTeX/CSV + 4 biểu đồ 300 DPI với kiểm toán tự động **`773/773` phép kiểm (`0` sai lệch)**. Sẵn sàng bước vào **Tuần 4 (M10–M12)**: biên soạn bản thảo bài báo tiếng Anh chuẩn tạp chí quốc tế và hồ sơ nghiệm thu.

---

## 1. Kiến trúc Hệ thống & Thống kê Đồ thị Neo4j 5.26.0 Thực tế

Toàn bộ pipeline chạy offline trong container Docker chuẩn hóa `code-graphrag-env:py311` (`--network none` cho AST parsing, `all-MiniLM-L6-v2` ONNX, `tiktoken cl100k_base`, `ragas==0.4.4`, `matplotlib 3.10.1`) và `neo4j:5.26.0`.

| Hệ thống (Commit SHA đã ghim) | Lát cắt dịch vụ thực tế | Tổng Node | Phân rã Node | Tổng Cạnh | Cạnh liên dịch vụ | Lỗi tọa độ dòng | Thời gian Index (TB) | Token LLM dựng đồ thị |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| **Spring PetClinic** (`3858f9c6`) | 4 (`api-gateway`, `customers-service`, `visits-service`, `vets-service`) | **193** | `4` Service, `42` Class, `123` Method, `14` REST Endpoint, `4` GatewayRoute, `6` DBEntity | **261** | `5` (`2` `INVOKES_API`, `3` `ROUTES_TO`) | **0** (`133` thực thể) | `6.13s` | **0** |
| **Online Boutique** (`38e7348e`) | 6 Go+Python (`frontend`, `checkoutservice`, `productcatalogservice`, `shippingservice`, `recommendationservice`, `emailservice`) | **200** | `6` Service, `34` Class, `141` Method, `19` Endpoint (`8` gRPC + `11` HTTP Ingress Gorilla Mux) | **337** | `10` (`INVOKES_RPC`) | **0** (`141` thực thể) | `10.98s` | **0** |

- **Bằng chứng Neo4j lũy đẳng:** PetClinic ([neo4j_verification.json](file:///c:/Tapchiquocte/code-graphrag-microservices/handoff-out/graph-petclinic/20261207T071041181Z-4aa3745b/neo4j_verification.json)), Online Boutique ([neo4j_verification.json](file:///c:/Tapchiquocte/code-graphrag-microservices/handoff-out/graph-boutique/20261207T071014797Z-7c8e39ec/neo4j_verification.json)).
- **Đối chiếu `Tree-sitter` & `PyCG` (Mục 12.1 Thuyết minh):** Do gói `PyCG` gốc (*Salis et al., ICSE 2021*) dừng tương thích ở AST Python `<= 3.8`, module [python_grpc_parser.py](file:///c:/Tapchiquocte/code-graphrag-microservices/src/graph_builder/python_grpc_parser.py) hiện thực hóa thuật toán lan truyền đồ thị gán tĩnh điểm bất động theo đúng nguyên lý `PyCG` (`self.<stub>` và bí danh bắc cầu) trực tiếp trên Python `3.11` + `tree-sitter-python`.
- **Thiết kế công bằng tuyệt đối (Zero Consumer Leakage & Equal Token Ceiling):** Cả `B4 (Vector-RAG)` và `B5 (Code-GraphRAG)` dùng chung `Candidate ID Catalog`, chung trần `10.000` token đo bằng `tiktoken`, chung mô hình `gemini-3.5-flash-lite` (`T = 0`, `PROMPT_VERSION 2.3`), chung bộ kiểm chứng cứng [validator.mjs](file:///c:/Tapchiquocte/code-graphrag-microservices/pipeline/unified/validator.mjs), và truy vấn ChromaDB được tổng hợp **100% từ thông tin phía provider** (`change_description` + `change_intent_query` + chữ ký `seed` + dòng diff `+`/`-`, tuyệt đối không rò rỉ tên consumer).

---

## 2. Bộ Dữ liệu `Microservice Impact Benchmark v1.0` (Đã Khóa SHA-256)

- **Quy mô:** `18` kịch bản (`9` PetClinic REST + `9` Online Boutique gRPC), chia tách cứng **`4` ca `dev`** và **`14` ca Held-out `test`** (`18/18` patch vượt `git apply --check`, `92` file khóa SHA-256 `d7f043687753e8c18cd284896614f8acdef040bd75e9f2ebe6863277b8729ea3`).
- **Phiếu ký rà soát chéo con người (*How2Bench* ICML 2026):** [CHECKLIST_RA_SOAT_BENCHMARK_V1.md](file:///c:/Tapchiquocte/code-graphrag-microservices/docs/CHECKLIST_RA_SOAT_BENCHMARK_V1.md) (đang sẵn sàng cho Huy, Phát, Hiển và Thầy ký rà soát chéo).

---

## 3. Kết quả Thực nghiệm Chính thức trên Tập Held-out `test` (`n = 14` ca, `238` bản ghi)

Mọi con số dưới đây truy vết 1-1 tới gói bằng chứng bất biến đã kiểm toán `773/773` phép kiểm (`0` sai lệch):
- **Chiến dịch M8 (provider-only, 154 calls, `0` infra fail):** [campaign_manifest.json](file:///c:/Tapchiquocte/code-graphrag-microservices/handoff-out/campaign/20261209T035035142Z-039224cd/campaign_manifest.json)
- **Chấm điểm CIA + Ragas 238 bản ghi:** [cia_metrics.json](file:///c:/Tapchiquocte/code-graphrag-microservices/handoff-out/evaluation/20261209T042259080Z-f7403bee/cia_metrics.json) · [ragas_metrics.json](file:///c:/Tapchiquocte/code-graphrag-microservices/handoff-out/evaluation/20261209T042259080Z-f7403bee/ragas_metrics.json)
- **Ragas `0.4.4` LLM-Judge (`23/23` valid judged):** [ragas_metrics.json](file:///c:/Tapchiquocte/code-graphrag-microservices/handoff-out/evaluation/20261209T042321355Z-1c17e759/ragas_metrics.json)
- **Gói xuất bản M9 (5 bảng LaTeX/CSV, 4 biểu đồ, phân tích lỗi):** [manifest.json](file:///c:/Tapchiquocte/code-graphrag-microservices/handoff-out/paper-artifacts/20261209T043752988Z-5cdcfa2b/manifest.json) · [error_analysis_report.md](file:///c:/Tapchiquocte/code-graphrag-microservices/handoff-out/paper-artifacts/20261209T043752988Z-5cdcfa2b/error_analysis_report.md)

### 3.1 So sánh Chính (`known-seed`, `R = 3` cho LLM — trích nguyên văn Bảng 2)

| Phạm vi | Phương pháp | Bản ghi | Valid Rate | Method Micro **F1** | Method Macro **F1** | API Micro **F1** | Service Micro **F1** | Recall Hop 1 / **2** / **3** | **Containment Spec.** |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Toàn bộ (`n=14`)** | `B1: Graph-Only (hop=3)` | 14 | `1.000` | `0.840` | `0.781` | `0.857` | `0.842` | `1.000 / 1.000 / 1.000` | **`0.000`** |
| | `B4: Vector-RAG (R=3)` | 42 | `0.929` | `0.679` | `0.689` | `0.700` | `0.957` | `0.875 / 0.389 / 0.000` | `0.897` |
| | **`B5: Code-GraphRAG (hop=3, R=3)`** | 42 | `0.810` | **`0.901`** | `0.780`\* | **`0.917`** | `0.911` | `0.854 / 0.778 / 0.944` | **`0.923`** |
| **PetClinic (`n=7`)** | `B4: Vector-RAG (R=3)` | 21 | `0.905` | `0.817` | `0.757` | `0.875` | `0.976` | `0.833 / 0.750 / 0.000` | `1.000` |
| | **`B5: Code-GraphRAG (hop=3, R=3)`** | 21 | `0.857` | **`0.917`** | **`0.857`** | **`0.941`** | `0.923` | `0.875 / 0.750 / 1.000` | **`1.000`** |
| **Online Boutique (`n=7`)** | `B4: Vector-RAG (R=3)` | 21 | `0.952` | `0.574` | `0.622` | `0.538` | `0.943` | `0.917 / 0.208 / 0.000` | `0.879` |
| | **`B5: Code-GraphRAG (hop=3, R=3)`** | 21 | `0.762` | **`0.891`** | **`0.703`** | **`0.899`** | `0.902` | `0.833 / 0.792 / 0.933` | **`0.909`** |

> **\* Lưu ý minh bạch về `Strict End-to-End` vs. `Valid-Only Method F1`:** Trên các lượt vượt bộ kiểm chứng trích dẫn cứng (`34/42` của `B5` vs. `39/42` của `B4`), **`B5` đạt `Valid-Only Micro F1 = 0.972` và `Valid-Only Macro F1 = 0.964`**, bỏ xa **`B4` (`0.687` Micro / `0.743` Macro)**. `8/42` lượt bị phạt `0.000` của `B5` chủ yếu do lỗi khoảng trắng tab `\t` khi trích diff Go (`OB-09`) hoặc phát hiện hàm lambda phản ứng `addVisitsToOwner` chưa có cạnh gọi trực tiếp trên call graph (`PC-04`).

### 3.2 Kết quả 3 Trục Ablation & Ragas `0.4.4` + Độ trễ Thật (trích Bảng 3 & Bảng 4)
1. **Ablation Độ sâu (`B5`: `1-hop` → `2-hop` → `3-hop`):** Method Micro F1 tăng mạnh **`0.489` → `0.786` → `0.901`** (`+0.412`), API Micro F1 **`0.563` → `0.765` → `0.917`** (`+0.354`), kiểm định hoán vị ghép cặp `B5 hop=3` vs `B5 hop=1` đạt **`p = 0.0254 < 0.05`**.
2. **Ablation Biểu diễn Hợp đồng (`Topology-Only` vs `Contract-Enriched`, `hop=3`):** Bổ sung siêu dữ liệu hợp đồng nâng Method Micro F1 từ **`0.759` → `0.901` (`+14.2%`)**, Method Macro F1 từ **`0.607` → `0.780` (`+17.3%`)**, API Micro F1 từ **`0.789` → `0.917` (`+12.7%`)**, và Valid Rate từ **`0.643` → `0.810` (`+16.7%`)**.
3. **Ablation Định vị Seed (`Semantic-Seed`, Top-1 chính xác `12/14 = 85.7%`):** Ngay cả khi tự tìm seed bằng ngữ nghĩa, **`B5 (semantic, hop=3)`** vẫn đạt Method Micro F1 **`0.885`** (+24.4% vs `B4 semantic` `0.642`), API Micro F1 **`0.895`** (+17.7%), Hop-3 Recall **`0.833`** (vs `0.000` của `B4`), và Containment Specificity **`1.000`**.
4. **Ragas `0.4.4` & Hiệu năng Thực thi (không nhiễu sleep):**
   - **Ragas LLM `Faithfulness`:** `B5 = 0.965` vs `B4 = 0.920` (**`+0.044`**).
   - **Ragas LLM `ContextPrecisionWithReference`:** `B5 = 0.843` vs `B4 = 0.569` (**`+0.273`**).
   - **IR `Context Precision (AP)` / Ragas `IDBasedContextRecall`:** `B5 = 0.987 / 1.000` vs `B4 = 0.645 / 0.830` (**`+0.342 / +0.170`**).
   - **Độ trễ thực tế (`Median` / `Mean`):** `B4 = 3.91s / 4.15s` (~11.386 prompt tok, ~1.185 out tok); `B5 = 5.28s / 6.39s` (~11.795 prompt tok, ~2.023 out tok — chỉ tăng `+1.37s` trung vị cho báo cáo đa bước đầy đủ đường đi chứng nhân).

---

## 4. Kế hoạch Tuần 4 (M10 – M12) Xin Ý kiến Thầy Hướng dẫn

1. **Mốc M10–M11 (Biên soạn Bản thảo Bài báo Tiếng Anh 8 Mục + Truy vết 1-1):** Viết hoàn chỉnh `docs/manuscript/v1_journal/main.tex` và `references.bib` (định vị so với *MICROSCOPE* ICSE'25, *SAVAT* ECSA'25, *Chinthareddy* 2026, *CodexGraph* NAACL'25, *Han et al.* KDD'26, *GraphRAG-Bench* ICLR'26, *How2Bench* ICML'26, *Abdelfattah* 2025) gắn trực tiếp 5 bảng `.tex` và 4 hình `.pdf` đã kiểm toán `0` sai lệch từ M9.
2. **Mốc M12 (Gói Tái lập Phòng sạch, Demo Học liệu & Báo cáo Tổng kết Tiếng Việt):** Hoàn thiện `REPRODUCIBILITY.md`, `scripts/verify_reproducibility_package.mjs`, cập nhật chế độ xem kết quả M8 cho `demo/petclinic-workbench`, và lập dự thảo Báo cáo tổng kết nghiệm thu đề tài.
3. **Điểm xin Thầy xác nhận trước khi chốt format nộp bài:** Tên tạp chí đích (0,75–1,0 điểm HĐGSNN — IEEE / Elsevier / Springer) để định dạng đúng template `.tex` ngay từ M10, và xác nhận biên bản rà soát chéo 18 kịch bản trong `CHECKLIST_RA_SOAT_BENCHMARK_V1.md`.
