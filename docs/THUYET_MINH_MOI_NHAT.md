# Thuyết minh đề tài NCKH cấp trường của sinh viên (Bản chuẩn giảng viên hướng dẫn đã chỉnh sửa)

> **Provenance (Nguồn gốc tài liệu chuẩn):**
> - **File gốc `.docx`:** `docs/Thuyết minh NCKH GraphRAG (thầy sửa).docx`
> - **SHA-256 file gốc:** `6af5fcdbaee2d79823d645ea24efa77652530137f32e6480d0305d33d4bc2f55` (`43,701` bytes)
> - **Metadata XML (`docProps/core.xml`):** `lastModifiedBy = Sang Vu`, `modified = 2026-12-07T02:15:00Z`, `revision = 49` (0 Comments, 0 Track Changes còn treo — toàn bộ chỉnh sửa đã áp trực tiếp vào văn bản).
> - **Quy ước sử dụng:** Đây là bản chuyển đổi nguyên văn sang Markdown từ `word/document.xml` của bản thuyết minh thầy sửa để các thành viên và AI agent tra cứu chính xác. Không tự ý sửa đổi nội dung văn bản gốc dưới đây.

---

**ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH — TRƯỜNG ĐẠI HỌC SÀI GÒN**  
**CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM — Độc lập – Tự do – Hạnh phúc**

*Thành phố Hồ Chí Minh, ngày ... tháng ... năm 2026*

# THUYẾT MINH ĐỀ TÀI NGHIÊN CỨU KHOA HỌC CẤP TRƯỜNG CỦA SINH VIÊN

## 1–3. Thông tin chung
- **1. Tên đề tài:** Nghiên cứu ứng dụng GraphRAG trong phân tích tác động mã nguồn đa dịch vụ cho kiến trúc Microservices
- **Mã số đề tài:** *(do phòng QLKH ghi)*
- **2. Lĩnh vực nghiên cứu:**
  - [ ] Khoa học Tự nhiên
  - [x] Khoa học Kỹ thuật và Công nghệ
  - [ ] Khoa học Y, dược
  - [ ] Khoa học Nông nghiệp
  - [ ] Khoa học Xã hội
  - [ ] Khoa học Nhân văn
- **Loại đề tài:** [ ] A | [x] **B1** | [ ] B2 | [ ] C
- **3. Thời gian thực hiện:** **7 tháng**, từ tháng **10/2026** đến tháng **04/2027**

## 4. Chủ nhiệm đề tài
- **Họ và tên:** Ngô Đức Huy
- **Chương trình đào tạo:** Công Nghệ Thông Tin - CLC
- **MSSV:** 3123411117 — **Lớp:** DCT123C1 — **Khoa:** Công nghệ thông tin
- **Điện thoại:** 0388764276 — **E-mail:** ngoduchuy17082005@gmail.com

## 5. Các thành viên tham gia thực hiện đề tài

| STT | Họ và tên | Thông tin sinh viên (MSSV, lớp, CTĐT) | Nội dung nghiên cứu cụ thể được giao |
|---|---|---|---|
| 1 | **Ngô Đức Huy** | 3123411117 — DCT123C1 — Công nghệ thông tin - CLC | Chủ nhiệm đề tài; Chịu trách nhiệm quản lý tiến độ chung; Nghiên cứu thiết kế kiến trúc hệ thống Code GraphRAG; Phát triển module Graph Traversal và tích hợp LLM; Chủ trì viết bài báo khoa học và báo cáo tổng kết. |
| 2 | **Giảng Văn Hiển** | 3123411091 — DCT123C1 — Công nghệ thông tin - CLC | Thu thập mã nguồn các hệ thống Microservices mẫu; Phát triển pipeline tổng quát; Thiết kế schema và ánh xạ vào CSDL đồ thị; Thực hiện đo lường đánh giá; Hỗ trợ viết báo cáo. |
| 3 | **Phạm Nguyên Phát** | 3123411221 — DCT123C1 — Công nghệ thông tin – CLC | Xây dựng hệ thống đối chứng Vector RAG; Xây dựng bộ dữ liệu kiểm thử (Benchmark); Tổng hợp số liệu thực nghiệm. |

## 6. Mô tả năng lực nghiên cứu của chủ nhiệm và các thành viên
- **Chủ nhiệm đề tài Ngô Đức Huy:** Có tìm hiểu cơ bản về LLM và RAG. Có kinh nghiệm làm việc nhóm, kỹ năng tìm kiếm và đọc hiểu tài liệu bằng tiếng Anh. Biết sử dụng các công cụ AI để hỗ trợ trong quá trình học tập và làm việc.
- **Thành viên Giảng Văn Hiển:** Có khả năng tìm kiếm, chọn lọc dữ liệu và làm sạch dữ liệu. Có tư duy phản biện, khả năng sáng tạo và ứng dụng AI hỗ trợ lập trình, tìm kiếm thông tin.
- **Thành viên Phạm Nguyên Phát:** Có kỹ năng tìm kiếm các repo mã nguồn mở trên GitHub, thực hiện gán nhãn dữ liệu thủ công, thu thập số liệu chạy thực nghiệm.

## 7. Cán bộ hướng dẫn sinh viên thực hiện đề tài

| Họ và tên | Số điện thoại | Khoa |
|---|---|---|
| **Hoàng Mạnh Hà** | +84 916 607 700 | Công nghệ thông tin |

## 8. Tình hình nghiên cứu liên quan đến đề tài

### 8.1 Tình hình nghiên cứu trong nước
Nghiên cứu về kiến trúc Microservices: Các công trình nghiên cứu trong nước hiện chủ yếu tập trung vào việc thiết kế hệ thống phân tán, tối ưu hóa hiệu năng truyền thông giữa các dịch vụ hoặc triển khai giải pháp cân bằng tải và giám sát vận hành. Việc phân tích tác động phụ thuộc khi thay đổi mã nguồn lớn phần nhiều vẫn thực hiện thủ công hoặc dựa vào bộ kiểm thử tích hợp có sẵn. Kỹ thuật RAG bước đầu được nghiên cứu và ứng dụng trong các bài toán tra cứu văn bản quy chế, hỏi đáp tài liệu nghiệp vụ hoặc trích xuất thông tin doanh nghiệp. Tuy nhiên, hiện vẫn chưa có công bố nào trong nước kết hợp cơ sở dữ liệu đồ thị với kỹ thuật GraphRAG nhằm giải quyết triệt để bài toán phân tích tác động mã nguồn liên dịch vụ trong các hệ thống Microservices phức tạp.

### 8.2 Tình hình nghiên cứu trên thế giới
Trên thế giới, việc phân tích tác động khi thay đổi mã nguồn trong kiến trúc Microservices đang đối mặt với nhiều rào cản do tính chất phân tán và mối quan hệ tương tác phức tạp giữa các dịch vụ [1], [2]. Các phương pháp truyền thống dựa trên phân tích tĩnh cục bộ hoặc mô hình Vector RAG thông thường bộc lộ hạn chế rõ rệt, do việc phân mảnh mã nguồn làm đứt gãy ngữ cảnh toàn cục và thiếu khả năng suy luận các chuỗi phụ thuộc đa bước (multi-hop) [3], [4].

Để giải quyết vấn đề này, hướng tiếp cận GraphRAG nổi lên như một giải pháp hiệu quả. Việc xây dựng đồ thị tri thức mã nguồn tất định từ cây cú pháp trừu tượng (AST) kết hợp dữ liệu vết thực thi (traces) đã chứng minh độ tin cậy, tính bao phủ và tối ưu chi phí vượt trội so với việc để mô hình ngôn ngữ lớn (LLM) tự sinh đồ thị [3], [5]. Các nghiên cứu tiên tiến hiện nay đang tích hợp đồng thời nhúng ngữ nghĩa (vector embeddings), đồ thị phụ thuộc và năng lực lập luận của LLM để truy vết sự lan truyền thay đổi qua đồ thị bộ nhớ [4], lượng hóa điểm số tác động (Code Impact Score) [4], cũng như mô hình hóa đường truyền lỗi nhằm tự động chẩn đoán nguyên nhân gốc rễ [6], [7]. Mặc dù đã đạt nhiều kết quả tích cực, thách thức trọng tâm hiện nay vẫn là việc phát hiện và nắm bắt chính xác các phụ thuộc ngữ nghĩa động (semantic dependencies)—vốn có thể phát sinh độc lập với các liên kết gọi hàm trực tiếp [2]. Điều này đặt ra nhu cầu cấp thiết về những khung kiến trúc phân tích mới nhằm đảm bảo tính ổn định và khả năng bảo trì cho toàn bộ hệ sinh thái Microservices [1].

### 8.3 Danh mục tài liệu tham khảo (IEEE)
- `[1]` A. S. Abdelfattah, "Fostering Microservice Maintainability Assurance through a Comprehensive Framework," arXiv preprint arXiv:2407.16873, 2024. doi: 10.48550/arXiv.2407.16873.
- `[2]` A. S. Abdelfattah, K. E. Cordes, A. M. Gago, and T. Černý, "Semantic Dependency in Microservice Architecture: A Framework for Definition and Detection," arXiv preprint arXiv:2501.11787, 2025. doi: 10.48550/arXiv.2501.11787.
- `[3]` M. R. Chinthareddy, "Reliable Graph-RAG for Codebases: AST-Derived Graphs vs LLM-Extracted Knowledge Graphs," arXiv preprint arXiv:2601.08773, 2026. doi: 10.48550/arXiv.2601.08773.
- `[4]` A. Khandelwal and M. Malepati, "Cross Pipeline Code Impact Analysis using Vector Embeddings, Telemetry Traces, Graph and LLMs," in *Proc. 2025 6th Int. Conf. Innovative Data Communication Technologies and Application (ICIDCA)*, 2025, pp. 1053–1060. doi: 10.1109/ICIDCA66325.2025.11280467.
- `[5]` X. Guo, X. Peng, H. Wang, W. Li, H. Jiang, D. Ding, T. Xie, and L. Su, "Graph-based trace analysis for microservice architecture understanding and problem diagnosis," in *Proc. 28th ACM Joint Meeting Eur. Software Eng. Conf. Symp. Foundations of Software Eng. (ESEC/FSE)*, 2020, pp. 1387–1397. doi: 10.1145/3368089.3417066.
- `[6]` Y. Tian, Y. Liu, Z. J. Chong, Z. C. Huang, and H. Jacobsen, "GALA: Can Graph-Augmented Large Language Model Agentic Workflows Elevate Root Cause Analysis?," arXiv preprint arXiv:2508.12472, 2025. doi: 10.48550/arXiv.2508.12472.
- `[7]` H. Wang, X. Peng, X. Guo, W. Li, H. Jiang, and D. Ding, "ImpactTracer: Root Cause Localization in Microservices Based on Fault Propagation Modeling," in *Proc. 2023 Design, Automation & Test in Europe Conf. & Exhibition (DATE)*, 2023, pp. 1–6. doi: 10.23919/DATE56975.2023.10137078.

## 9. Tính cấp thiết của đề tài
Trong kỷ nguyên số, kiến trúc Microservices trở thành tiêu chuẩn công nghiệp cho các hệ thống phần mềm quy mô lớn nhờ tính độc lập và khả năng mở rộng linh hoạt. Tuy nhiên, tính phân tán trên nhiều kho mã nguồn (multi-repo) và giao tiếp động qua mạng khiến bài toán trở nên phức tạp. Khi sửa đổi một hàm nội bộ hay một API endpoint, việc xác định các dịch vụ chịu ảnh hưởng dây chuyền đòi hỏi quá trình rà soát thủ công tốn nhiều công sức và dễ sót lỗi. Các công cụ phân tích tĩnh truyền thống khó liên kết xuyên suốt các dịch vụ độc lập, trong khi các giải pháp AI dựa trên Vector RAG thông thường lại thất bại do chia nhỏ code (chunking) làm mất cấu trúc ngữ cảnh và không có năng lực suy luận chuỗi phụ thuộc đa bước (multi-hop traversal).

Để vượt qua giới hạn trên, đề tài đề xuất giải pháp Code GraphRAG: chuyển hóa mã nguồn thành Đồ thị tri thức (Code Knowledge Graph) dựa trên cây cú pháp trừu tượng (AST) và đồ thị lời gọi hàm (Call Graph), kết hợp với kỹ thuật duyệt đồ thị để cung cấp ngữ cảnh quan hệ hoàn chỉnh cho mô hình ngôn ngữ lớn (LLM) suy luận. Việc thực hiện đề tài là rất cấp thiết nhằm tự động hóa quy trình đánh giá rủi ro trước khi triển khai mã nguồn, ngăn chặn các lỗi phát sinh ngoài dự kiến và rút ngắn thời gian kiểm thử trong quy trình CI/CD hiện đại.

**Đóng góp của đề tài:**
- **Đối với ngành và lĩnh vực nghiên cứu:** Đề xuất một kiến trúc kết hợp giữa đồ thị cấu trúc mã nguồn tất định và LLM, giải quyết triệt để điểm nghẽn đứt gãy ngữ cảnh của Vector RAG trong hệ thống phân tán. Đề tài cung cấp một pipeline thực nghiệm mã nguồn mở và bộ dữ liệu đánh giá chuẩn (Microservice Impact Benchmark) phục vụ cộng đồng nghiên cứu kỹ thuật phần mềm.
- **Đối với tổ chức chủ trì (Khoa / Trường):** Thúc đẩy phong trào nghiên cứu khoa học chuyên sâu của sinh viên ở các hướng công nghệ mới nổi (Generative AI, Graph Database, Software Architecture); hướng tới mục tiêu công bố 01 bài báo khoa học; tạo nguồn học liệu và mã nguồn tham khảo cho sinh viên các khóa sau.

## 10. Mục tiêu đề tài

### 10.1 Mục tiêu tổng quát
Nghiên cứu và đề xuất giải pháp ứng dụng kỹ thuật GraphRAG nhằm hỗ trợ phân tích tác động khi có sự thay đổi mã nguồn trong các hệ thống theo kiến trúc Microservices.

### 10.2 Mục tiêu cụ thể
- Nghiên cứu tổng quan cơ sở lý thuyết về phân tích tác động thay đổi mã nguồn, kiến trúc Microservices, biểu diễn đồ thị mã nguồn và kỹ thuật GraphRAG kết hợp mô hình ngôn ngữ lớn (LLM).
- Xây dựng quy trình trích xuất và biểu diễn cấu trúc mã nguồn cùng các mối quan hệ phụ thuộc liên dịch vụ dưới dạng đồ thị tri thức.
- Thiết kế và cài đặt thử nghiệm mô hình ứng dụng GraphRAG hỗ trợ truy vết, suy luận tác động lan truyền giữa các dịch vụ khi có thay đổi mã nguồn.
- Thực nghiệm và đánh giá hiệu quả của giải pháp đề xuất so với hướng tiếp cận RAG truyền thống trên các hệ thống Microservices mã nguồn mở mẫu.

## 11. Đối tượng và phạm vi nghiên cứu
Đối tượng nghiên cứu của đề tài là kỹ thuật GraphRAG kết hợp các mô hình ngôn ngữ lớn LLM, cùng phương pháp mô hình hóa cấu trúc mã nguồn thành đồ thị tri thức thông qua cây cú pháp trừu tượng AST, đồ thị lời gọi hàm và quan hệ giao tiếp liên dịch vụ trong bài toán phân tích tác động thay đổi mã nguồn.

Về phạm vi nghiên cứu, đề tài tập trung phân tích tác động ở cấp độ hàm và điểm cuối API, giới hạn phạm vi truy vết phụ thuộc cùng suy luận lan truyền từ 1-hop đến 3-hop. Về mặt kỹ thuật, nghiên cứu tập trung triển khai và so sánh định lượng hiệu năng giữa giải pháp Code GraphRAG xây dựng trên Neo4j với mô hình đối chứng Vector RAG.

## 12. Phương pháp nghiên cứu
Đề tài áp dụng cách tiếp cận thực nghiệm kỹ thuật, kết hợp giữa phân tích tĩnh mã nguồn, cơ sở dữ liệu đồ thị và mô hình ngôn ngữ lớn thông qua kiến trúc Code GraphRAG.

Nguồn dữ liệu thực nghiệm được thu thập trực tiếp từ các kho lưu trữ mã nguồn mở tiêu chuẩn trên GitHub, cụ thể là hệ thống **Google Cloud Online Boutique** và **Spring PetClinic Microservices**.

Quy trình nghiên cứu và thực nghiệm được triển khai tuần tự qua bốn bước chính:
1. **Trích xuất và xây dựng đồ thị mã nguồn:** Sử dụng công cụ phân tích tĩnh Tree-sitter và PyCG để phân tích cú pháp mã nguồn, trích xuất cây cú pháp trừu tượng AST, đồ thị lời gọi hàm cùng các liên kết giao tiếp liên dịch vụ. Toàn bộ cấu trúc thực thể và quan hệ phụ thuộc được mô hình hóa và lưu trữ trên cơ sở dữ liệu đồ thị Neo4j.
2. **Xây dựng pipeline Code GraphRAG:** Thiết lập quy trình truy xuất lai kết hợp tìm kiếm ngữ nghĩa để xác định vị trí hàm hoặc API phát sinh thay đổi ban đầu, sau đó áp dụng thuật toán duyệt đồ thị từ một đến ba bước trên Neo4j để truy xuất toàn bộ mạng lưới phụ thuộc liên quan và cung cấp làm ngữ cảnh cho LLM suy luận chuỗi tác động.
3. **Xây dựng hệ thống đối chứng:** Thiết lập mô hình Vector RAG truyền thống bằng cách chia nhỏ và nhúng mã nguồn cùng tài liệu API vào cơ sở dữ liệu vector ChromaDB để phục vụ so sánh thực nghiệm.
4. **Đánh giá và phân tích kết quả:** Xây dựng bộ dữ liệu kiểm thử gồm tập hợp các kịch bản sửa đổi mã nguồn và gán nhãn chuẩn các dịch vụ thực tế bị ảnh hưởng dây chuyền. Hiệu năng của giải pháp đề xuất so với mô hình đối chứng được đánh giá định lượng thông qua các thước đo **Precision, Recall, F1-Score** và bộ chỉ số kiểm thử **Ragas** gồm **Faithfulness** cùng **Context Precision**.

## 13. Nội dung nghiên cứu và tiến độ thực hiện

### 13.1 Nội dung nghiên cứu
- **Nội dung 1: Nghiên cứu cơ sở lý thuyết và tổng quan tài liệu**
  - *Gắn với mục tiêu:* Làm rõ nền tảng lý thuyết về phân tích tác động mã nguồn và kiến trúc GraphRAG.
  - *Chi tiết công việc:* Thu thập, tổng hợp các tài liệu học thuật trong và ngoài nước liên quan đến bài toán phân tích tác động mã nguồn trong kiến trúc Microservices; nghiên cứu nguyên lý phân tích cú pháp tĩnh bằng cây cú pháp trừu tượng AST và đồ thị lời gọi hàm; khảo sát những hạn chế của kỹ thuật Vector RAG truyền thống và tiềm năng ứng dụng của GraphRAG.
- **Nội dung 2: Thu thập dữ liệu và xây dựng đồ thị tri thức mã nguồn**
  - *Gắn với mục tiêu:* Thiết kế và triển khai quy trình trích xuất đồ thị mã nguồn liên dịch vụ.
  - *Chi tiết công việc:* Thu thập, chuẩn hóa mã nguồn của hai hệ thống mẫu gồm Google Cloud Online Boutique và Spring PetClinic Microservices; sử dụng công cụ Tree-sitter và PyCG để bóc tách các thực thể hàm, lớp, điểm cuối API cùng các lời gọi liên dịch vụ; thiết kế lược đồ đồ thị và lưu trữ toàn bộ dữ liệu cấu trúc vào cơ sở dữ liệu đồ thị Neo4j.
- **Nội dung 3: Phát triển pipeline Code GraphRAG và hệ thống đối chứng**
  - *Gắn với mục tiêu:* Xây dựng hoàn thiện giải pháp đề xuất Code GraphRAG và mô hình đối chứng.
  - *Chi tiết công việc:* Xây dựng hệ thống đối chứng Vector RAG thông qua việc phân đoạn mã nguồn và nhúng vào cơ sở dữ liệu vector ChromaDB; phát triển pipeline Code GraphRAG kết hợp cơ chế định vị điểm thay đổi ban đầu với thuật toán duyệt đồ thị từ 1-hop đến 3-hop trên Neo4j; thiết kế cấu trúc ngữ cảnh và kết nối LLM để suy luận, giải thích đường truyền tác động.
- **Nội dung 4: Xây dựng bộ kiểm thử và thực nghiệm đánh giá định lượng**
  - *Gắn với mục tiêu:* Đo lường, so sánh hiệu năng của mô hình đề xuất với phương pháp đối chứng.
  - *Chi tiết công việc:* Xây dựng bộ dữ liệu kiểm thử gồm các kịch bản thay đổi mã nguồn thực tế và lập nhãn chuẩn các dịch vụ chịu tác động; chạy thử nghiệm độc lập trên cả hai hệ thống; thu thập số liệu và đo lường độ chính xác thông qua Precision, Recall, F1-Score cùng bộ chỉ số Ragas gồm Faithfulness và Context Precision; phân tích chi tiết kết quả đạt được.
- **Nội dung 5: Tổng hợp kết quả, hoàn thiện sản phẩm và công bố khoa học**
  - *Gắn với mục tiêu:* Tổng hợp kết quả thực hiện các mục tiêu nghiên cứu của đề tài, hoàn thiện báo cáo nghiệm thu và sản phẩm công bố khoa học.
  - *Chi tiết công việc:* Rà soát, chuẩn hóa mã nguồn thực nghiệm và tài liệu hướng dẫn triển khai; tổng hợp toàn bộ kết quả để hoàn thiện báo cáo tổng kết nghiệm thu đề tài; phối hợp cùng giảng viên hướng dẫn biên soạn và gửi đăng bản thảo bài báo khoa học đáp ứng yêu cầu sản phẩm của đề tài.

### 13.2 Tiến độ thực hiện

| STT | Công việc chủ yếu | Thời gian | Người thực hiện | Kết quả dự kiến |
|---|---|---|---|---|
| 1 | Nghiên cứu tổng quan lý thuyết về CIA, kiến trúc Microservices, AST và kỹ thuật GraphRAG; khảo sát các nghiên cứu liên quan. | 10/2026 | Ngô Đức Huy, Giảng Văn Hiển, Phạm Nguyên Phát | Báo cáo tổng quan lý thuyết; Báo cáo khảo sát tài liệu. |
| 2 | Thu thập các hệ thống mã nguồn mở mẫu; xây dựng module bóc tách AST/Call Graph bằng Tree-sitter; nạp dữ liệu vào Neo4j. | 11/2026 – 12/2026 | Ngô Đức Huy, Giảng Văn Hiển | Module phân tích cú pháp mã nguồn; Cơ sở dữ liệu đồ thị tri thức trên Neo4j. |
| 3 | Xây dựng hệ thống đối chứng Vector RAG (ChromaDB); phát triển hoàn thiện pipeline Code GraphRAG tích hợp LLM suy luận. | 12/2026 – 01/2027 | Ngô Đức Huy, Phạm Nguyên Phát, Giảng Văn Hiển | Pipeline Code GraphRAG hoàn chỉnh; Hệ thống đối chứng Vector RAG. |
| 4 | Xây dựng bộ kịch bản kiểm thử (Benchmark) có nhãn; chạy thực nghiệm đo lường các chỉ số Precision, Recall, F1 và Ragas. | 01/2027 – 02/2027 | Giảng Văn Hiển, Phạm Nguyên Phát | Bộ dữ liệu kiểm thử có nhãn; Bảng số liệu và biểu đồ phân tích thực nghiệm. |
| 5 | Chuẩn hóa mã nguồn thực nghiệm; hoàn thiện báo cáo tổng kết nghiệm thu đề tài; biên soạn và gửi đăng bản thảo bài báo khoa học. | 02/2027 – 04/2027 | Ngô Đức Huy, Giảng Văn Hiển, Phạm Nguyên Phát | Báo cáo tổng kết đề tài; 01 bản thảo bài báo khoa học; mã nguồn thực nghiệm và tài liệu hướng dẫn. |

## 14. Sản phẩm khoa học và công nghệ của đề tài

| STT | Chủng loại sản phẩm | Yêu cầu về chất lượng cần đạt của sản phẩm | Số lượng (đơn vị) |
|---|---|---|---|
| 1 | **Bài báo khoa học** | **01 bài báo đăng trên tạp chí khoa học được tính đến 0,75 điểm hoặc được tính đến 1,0 điểm theo danh mục tạp chí khoa học được tính điểm của Hội đồng giáo sư Nhà nước.** | 01 bài |

*Cam kết của chủ nhiệm đề tài:* kết quả thực hiện đề tài này không trùng lặp với sản phẩm, công trình khoa học khác đã công bố, trung thực về số liệu, trích dẫn tài liệu và quyền sở hữu đối với sản phẩm sử dụng trong đề tài.

## 15. Khả năng ứng dụng và phát triển của đề tài
- **Đối tượng sử dụng:**
  - Sinh viên ngành Công nghệ thông tin đặc biệt là sinh viên năm 3, năm 4 đang học các học phần Công nghệ phần mềm, Kiến trúc phần mềm hoặc thực hiện đồ án chuyên ngành, khóa luận tốt nghiệp liên quan đến Microservices và ứng dụng LLM.
  - Giảng viên và các nhóm nghiên cứu khoa học sinh viên cần một nguyên mẫu công cụ và bộ dữ liệu chuẩn để minh họa giảng dạy, thực hành hoặc làm cơ sở tham khảo cho các nghiên cứu tiếp theo về phân tích mã nguồn và GraphRAG.
- **Lợi ích dự kiến:**
  - Giúp sinh viên và người học trực quan hóa, nắm bắt nhanh các chuỗi phụ thuộc đa bước (1-hop đến 3-hop) giữa các dịch vụ trong kiến trúc Microservices thay vì phải dò đọc thủ công qua nhiều kho mã nguồn.
  - Cung cấp một nguyên mẫu thực nghiệm có thể tái lập, giúp kiểm chứng và so sánh định lượng hiệu quả giữa Code GraphRAG và Vector RAG truyền thống trên bài toán phân tích tác động mã nguồn.
  - Hình thành nguồn học liệu, mã nguồn mở và bộ dữ liệu kiểm thử có nhãn phục vụ công tác học tập, nghiên cứu của sinh viên các khóa sau tại Khoa.
- **Khả năng tiếp tục phát triển sau khi kết thúc:**
  - Phát triển mở rộng thành đề tài Khóa luận tốt nghiệp hoặc nghiên cứu sâu hơn về các giao thức truyền thông bất đồng bộ theo sự kiện và dữ liệu vết thực thi động (Distributed Tracing).

## 16. Kinh phí thực hiện đề tài NCKH của sinh viên
- **Tổng kinh phí:** `12.000.000 đ` (Ngân sách Nhà nước: `12.000.000 đ`; Nguồn khác: `0 đ`)
- **Số tiền bằng chữ:** *mười hai triệu đồng.*

| TT | Nội dung chi | Kinh phí (đồng) |
|---|---|---:|
| **1** | **Chi tiền công, thù lao trực tiếp thực hiện đề tài:** | **11.800.000** |
| | - Thù lao chủ nhiệm đề tài, quản lý chung | 5.000.000 |
| | - Xử lý, phân tích dữ liệu và đánh giá kết quả, viết báo cáo | 2.800.000 |
| | - Lập trình, phát triển chương trình | 4.000.000 |
| **2** | **Chi thuê dịch vụ, thuê khoán chuyên môn (nếu có):** | **0** |
| **3** | **Mua nguyên vật liệu:** | **0** |
| **4** | **Chi phí khác (In ấn, photo):** | **200.000** |
| | **Tổng số** | **12.000.000** |

*Ngày ... tháng ... năm 2026*  
Xác nhận của Khoa — Cán bộ hướng dẫn — Chủ nhiệm đề tài  
DUYỆT CỦA TRƯỜNG ĐẠI HỌC SÀI GÒN — KT. HIỆU TRƯỞNG — PHÓ HIỆU TRƯỞNG: **Lê Minh Triết**
