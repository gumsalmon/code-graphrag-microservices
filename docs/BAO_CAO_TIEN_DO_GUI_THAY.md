# Báo cáo tiến độ đề tài NCKH sinh viên

**Đề tài:** Nghiên cứu ứng dụng GraphRAG trong phân tích tác động mã nguồn đa dịch vụ cho kiến trúc Microservices  
**Giảng viên hướng dẫn:** Hoàng Mạnh Hà  
**Nhóm thực hiện:** Ngô Đức Huy (3123411117), Giảng Văn Hiển (3123411091), Phạm Nguyên Phát (3123411221)  
**Ngày báo cáo:** 09/12/2026 *(cập nhật hiện trạng Web Demo: 16/12/2026)*  
**Xem nhanh trên GitHub:** [Bảng & 4 biểu đồ kết quả](results/m9-heldout/README.md) · [Web Demo trực quan (kèm ảnh)](../demo/petclinic-workbench/README.md) · [Bộ 18 kịch bản kiểm thử](../benchmark/v1/PROTOCOL.md) · [Phân tích lỗi chi tiết](results/m9-heldout/error_analysis_report.md)

---

## 1. Tóm tắt công việc đã làm

Đối chiếu với 4 bước kỹ thuật trong bản thuyết minh, nhóm đã hoàn thành phần xây dựng hệ thống và chạy thử nghiệm ban đầu trên cả hai hệ thống mẫu:

1. **Xây dựng đồ thị mã nguồn trên Neo4j (Docker):**
   - **Spring PetClinic (Java / Spring REST, commit `3858f9c6`):** phân tích 4 dịch vụ (`api-gateway`, `customers-service`, `visits-service`, `vets-service`), thu được **193 nút** (123 hàm, 14 API REST, 4 route gateway, 6 thực thể DB) và **261 cạnh**.
   - **Online Boutique (Go + Python / gRPC, commit `38e7348e`):** phân tích 6 dịch vụ (`frontend`, `checkoutservice`, `productcatalogservice`, `shippingservice`, `recommendationservice`, `emailservice`), thu được **200 nút** (141 hàm, 19 endpoint gồm 8 gRPC và 11 HTTP) và **337 cạnh**.
   - *Ghi chú về công cụ:* Thuyết minh có nêu Tree-sitter và PyCG. Do thư viện PyCG gốc đã dừng hỗ trợ ở Python 3.8 và không chạy được trên môi trường Python 3.11 của nhóm, nhóm đã viết phần phân tích gọi hàm tĩnh cho Python (dò biến gán và thuộc tính `self.<stub>`) dựa trên ý tưởng của PyCG kết hợp với Tree-sitter. Với Online Boutique, nhóm chọn 6 dịch vụ viết bằng Go và Python (thay cho `cartservice` viết bằng C# và `currencyservice` viết bằng Node.js) để phân tích trực tiếp mã nguồn thay vì bỏ qua nội dung bên trong.

2. **Xây dựng pipeline đối chứng giữa 3 cách tiếp cận:**
   - **Graph-Only (chỉ duyệt đồ thị, không dùng LLM):** duyệt ngược từ hàm thay đổi lên tối đa 1–3 bước trên Neo4j.
   - **Vector-RAG (đối chứng trên ChromaDB):** đánh chỉ mục toàn bộ mã nguồn của lát cắt dịch vụ bằng `all-MiniLM-L6-v2` (chạy offline), truy vấn chỉ từ mô tả thay đổi và bản vá phía provider (không đưa tên dịch vụ consumer vào câu truy vấn).
   - **Code-GraphRAG (giải pháp đề xuất):** kết hợp duyệt đồ thị 1–3 bước kèm thông tin hợp đồng API/Protobuf và đoạn mã liên quan, sau đó đưa cho LLM suy luận tác động ở 3 cấp (`Method`, `API`, `Service`).
   - Cả Vector-RAG và Code-GraphRAG dùng chung mô hình (`gemini-3.5-flash-lite`, `temperature = 0`), chung định dạng JSON đầu ra, chung giới hạn tối đa **10.000 token** đầu vào, và cùng phải qua bộ kiểm tra đầu ra (ID hàm phải có thật, câu trích dẫn mã nguồn phải khớp nguyên văn).

3. **Xây dựng bộ kịch bản kiểm thử (18 ca) và chạy thực nghiệm:**
   - Nhóm tạo 18 kịch bản sửa mã nguồn (9 ca PetClinic, 9 ca Online Boutique), gồm 4 loại: đổi tham số đầu vào, đổi cấu trúc dữ liệu trả về, đổi hành vi/fallback, và ca âm tính (thay đổi tương thích ngược, không gây lỗi).
   - Chia làm **4 ca phát triển (`dev`)** để chỉnh lỗi hệ thống và **14 ca kiểm thử (`test`)** để đánh giá. Trên 14 ca `test`, nhóm chạy lặp **3 lần** cho cặp đối chứng chính và chạy thêm 3 phép thử bỏ từng thành phần (độ sâu 1/2/3 hop, bỏ thông tin hợp đồng API/Proto, và tự tìm hàm bị sửa bằng tìm kiếm ngữ nghĩa).

4. **Nâng cấp giao diện Web Demo trực quan (`demo/petclinic-workbench/`):**
   - Mở rộng từ bản kiểm kỹ thuật PetClinic P02/P03 cũ thành màn hình tổng hợp hiển thị trực tiếp dữ liệu thật của cả hai hệ thống (18 kịch bản, đồ thị phụ thuộc 1–3 hop bấm xem mã nguồn gốc, bản vá tô màu diff, so sánh trực tiếp 3 cột `B1`/`B4`/`B5` & Ablation, 4 biểu đồ 300 DPI và 5 bảng kết quả M9), chạy cục bộ bằng 1 lệnh `node demo/petclinic-workbench/server.mjs` (không cần Docker ở chế độ chỉ xem; giữ nguyên phần sandbox P02/P03 cũ). Xem ảnh chụp màn hình trực tiếp tại [`demo/petclinic-workbench/README.md`](../demo/petclinic-workbench/README.md).

---

## 2. Kết quả thực nghiệm chính trên 14 ca kiểm thử (`test`)

### 2.1 So sánh 3 phương pháp (lặp 3 lần cho nhánh dùng LLM, tổng 42 lượt/phương pháp)

| Phương pháp | Hợp lệ định dạng | Method Micro F1 | Method Macro F1 | API Micro F1 | Recall Hop 1 / 2 / 3 | Tránh báo động giả\* | Độ trễ trung vị |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Graph-Only (3-hop)** | 14/14 | 0.840 | 0.781 | 0.857 | 1.000 / 1.000 / 1.000 | **0.000** | — |
| **Vector-RAG** | 39/42 (92.9%) | 0.679 | 0.689 | 0.700 | 0.875 / 0.389 / **0.000** | 0.897 | 3.91s |
| **Code-GraphRAG (3-hop)** | 34/42 (81.0%) | **0.901** | 0.780 | **0.917** | 0.854 / 0.778 / **0.944** | **0.923** | 5.28s |

*\*Tránh báo động giả (Containment Specificity): tỷ lệ các hàm có nối đường gọi trên đồ thị nhưng thực tế không bị lỗi (do sửa tương thích ngược hoặc có `fallback` chặn lỗi) không bị hệ thống báo nhầm.*

**Nhận xét chính từ số liệu:**
- **Graph-Only** tìm đủ các hàm có liên kết cấu trúc nhưng luôn báo nhầm ở các thay đổi tương thích ngược hoặc có cơ chế chặn lỗi (`Containment Specificity = 0.000`).
- **Vector-RAG** hoạt động khá tốt ở khoảng cách 1-hop (`Recall = 0.875`), nhưng giảm mạnh ở 2-hop (`0.389`) và bỏ sót hoàn toàn ở 3-hop (`0.000`). Sự sụt giảm rõ nhất trên **Online Boutique** (gRPC đa ngôn ngữ): Method Micro F1 của Vector-RAG chỉ đạt `0.574` (API F1 `0.538`), trong khi Code-GraphRAG đạt `0.891` (API F1 `0.899`). Trên **PetClinic** (REST nhỏ hơn), khoảng cách hẹp hơn (`0.817` so với `0.917`).
- **Code-GraphRAG** giữ được cả khả năng truy vết 2–3 hop (`Hop-3 Recall = 0.944`) lẫn khả năng lọc báo động giả (`0.923`). Tuy nhiên, có `8/42` lượt bị bộ kiểm tra trích dẫn loại (xem mục 3), bị chấm `0.000` nên kéo `Method Macro F1` xuống `0.780`. Nếu chỉ tính trên các lượt qua kiểm tra định dạng (`34/42`), Code-GraphRAG đạt `0.972` Micro F1 / `0.964` Macro F1 (so với `0.687` / `0.743` của Vector-RAG).

![So sánh F1 3 cấp và khả năng tránh báo động giả](results/m9-heldout/fig1_multilevel_f1_and_containment.png)

![Độ phủ Recall theo độ sâu 1-hop, 2-hop, 3-hop](results/m9-heldout/fig2_hop_recall_decay.png)

*(Xem đủ cả 4 biểu đồ và 5 bảng CSV/LaTeX tại [docs/results/m9-heldout/README.md](results/m9-heldout/README.md).)*

### 2.2 Chỉ số Ragas (phiên bản 0.4.4, chạy chấm bằng `gemini-3.5-flash-lite` trên lượt 1 của 14 ca `test`)

| Chỉ số Ragas | Vector-RAG (12 ca hợp lệ) | Code-GraphRAG (11 ca hợp lệ) |
| --- | :---: | :---: |
| **Faithfulness (LLM-Judge)** | 0.920 | **0.965** |
| **Context Precision (LLM-Judge)** | 0.569 | **0.843** |
| **Context Precision theo thứ hạng (AP)** | 0.645 | **0.987** |
| **Context Recall theo ID thực thể** | 0.830 | **1.000** |

### 2.3 Thử nghiệm bỏ từng thành phần (Ablation trên 14 ca `test`)

- **Độ sâu duyệt đồ thị:** Method Micro F1 tăng từ **0.489** (1-hop) → **0.786** (2-hop) → **0.901** (3-hop). Kiểm định hoán vị ghép cặp giữa 3-hop và 1-hop cho `p = 0.0254` (có ý nghĩa thống kê với ngưỡng `0.05`).
- **Thông tin hợp đồng API/Protobuf:** Nếu chỉ giữ khung đồ thị gọi hàm (`Topology-Only`, bỏ thông tin query/header/wire-tag), Method Micro F1 giảm từ **0.901** xuống **0.759** và API Micro F1 giảm từ **0.917** xuống **0.789**.
- **Tự tìm hàm bị sửa bằng ngữ nghĩa (`Semantic-Seed`):** Tìm đúng hàm ở **12/14 ca (85.7%)**, lệch 2 ca (`OB-03` do 2 lớp trùng tên hàm `SendOrderConfirmation`; `PC-04` do sửa trên kiểu `record` lồng nhau). Khi chạy cuối-tới-cuối với `Semantic-Seed`, Code-GraphRAG vẫn đạt `0.885` Method Micro F1 (so với `0.642` của Vector-RAG).

---

## 3. Những điểm còn hạn chế và phần chưa hoàn thành

Nhóm xin báo cáo thẳng các hạn chế hiện có để thầy góp ý trước khi viết bài:

1. **Chưa hoàn tất rà soát chéo bằng tay cho bộ 18 kịch bản:** Nhóm mới lập bộ kịch bản, bản vá và tài liệu giải thích nhãn (`evidence_notes.md`), nhưng 3 thành viên (Huy, Hiển, Phát) chưa ngồi rà soát chéo độc lập và ký xác nhận từng ca. Ngoài ra, toàn bộ 18 ca đều là bản vá tự thiết kế có kiểm soát (chưa có commit lỗi thực tế từ lịch sử GitHub) và số lượng 14 ca `test` còn hơi nhỏ — vì vậy chênh lệch `Method Macro F1` giữa Code-GraphRAG (`0.780`) và Vector-RAG (`0.689`) chưa đạt ngưỡng `p < 0.05` trên kiểm định ghép cặp (`p = 0.275`), dù chênh lệch `Micro F1` khá lớn (`0.901` so với `0.679`).
2. **Tỷ lệ bị loại do lỗi định dạng trích dẫn ở Code-GraphRAG còn cao (8/42 lượt chính, 26/154 lượt toàn bộ):** Lỗi phổ biến nhất là LLM tự đổi ký tự `tab` của mã Go thành dấu cách khi trích từ bản vá (9/26 lỗi), và trường hợp `PC-04` mô hình suy luận thêm một hàm lambda phản ứng (`addVisitsToOwner`) không có cạnh gọi trực tiếp trên đồ thị tĩnh nên bị bộ kiểm tra đường đi từ chối.
3. **Mới thực nghiệm trên 1 mô hình LLM duy nhất (`gemini-3.5-flash-lite` miễn phí):** Nhóm chưa có điều kiện chạy đối chứng thêm với một mô hình mạnh hơn (như GPT-4o hoặc Claude) để kiểm tra mức độ phụ thuộc vào mô hình.
4. **Phần chưa làm (dự kiến triển khai ở giai đoạn tiếp theo sau khi thầy góp ý):**
   - Toàn bộ mã nguồn mới, 18 kịch bản kiểm thử, 5 bảng/4 biểu đồ tổng hợp và giao diện Web Demo nâng cấp đã được đẩy lên nhánh riêng `feat/m1-m9-benchmark-and-results` trên GitHub để thầy xem trực tiếp (còn bộ log thô dung lượng lớn và file mã hóa API key vẫn giữ cục bộ trong `handoff-out/` theo `.gitignore`).
   - Chờ thầy góp ý về quy mô bộ benchmark (18 ca hay mở rộng 24 ca) và việc chạy bổ sung mô hình LLM thứ 2 trước khi chốt số liệu cuối.
   - Chưa bắt đầu viết bản thảo bài báo tiếng Anh (M10–M11) và báo cáo tổng kết đề tài tiếng Việt.

---

## 4. Các nội dung xin ý kiến thầy trước khi viết bản thảo

1. **Về bộ dữ liệu kiểm thử (18 kịch bản):** Thầy xem giúp số lượng 18 ca (`4 dev + 14 test`) trong [`benchmark/v1/`](../benchmark/v1/PROTOCOL.md) đã đủ để viết bài chưa, hay nhóm nên bổ sung thêm kịch bản (ví dụ nâng lên 24 ca) và rà soát lại phần nào?
2. **Về kết quả thực nghiệm hiện tại:** Thầy xem qua các bảng và biểu đồ tại [`docs/results/m9-heldout/`](results/m9-heldout/README.md) xem nhóm có cần chạy bổ sung thêm phép thử hay sửa phần nào trước khi đóng số liệu không?
3. **Về định hướng tạp chí công bố (0,75 – 1,0 điểm HĐGSNN):** Nhờ thầy gợi ý giúp nhóm nhóm tạp chí phù hợp (IEEE, Elsevier, Springer hoặc tạp chí trong nước đạt chuẩn điểm) để nhóm soạn bản thảo đúng khuôn mẫu ngay từ đầu.
