# Chuẩn bị họp với giảng viên — tối 18/11/2026

Tài liệu cầm tay cho Huy. Đây là **đề xuất để thảo luận**, chưa là quyết định của thầy/nhóm, phân công mới hoặc quyền chạy model, áp schema, chấm điểm, merge/push. Không thay PROJECT_CONTEXT, nhãn hoặc các record frozen.

## 1. Điều cần nói rõ ngay từ đầu

> Dạ thầy, tụi em đã có phần chạy trên source PetClinic thật, parser, Neo4j và màn hình kiểm kỹ thuật. Tuy nhiên các phần còn rời rạc; bản GitHub được trình bày thiên về hồ sơ benchmark, chưa thể hiện rõ một demo E2E và chưa có so sánh GraphRAG với Naive RAG hoàn chỉnh. Tụi em xin điều chỉnh ưu tiên: hoàn thiện một bản PetClinic chạy xuyên suốt trên 2–3 dịch vụ, có đồ thị và hai cấu hình trả lời cùng một truy vấn, rồi mới mở rộng hệ thống. Nhờ thầy thống nhất giúp phạm vi và tiêu chí của mốc demo này ạ.

Không báo “đã hoàn thành toàn bộ PetClinic”, “đã có nhãn chuẩn”, “GraphRAG tốt hơn” hoặc lấy số test kỹ thuật làm kết quả nghiên cứu.

## 2. Trạng thái đã đối chiếu ngày 18/11

| Nội dung | Trạng thái thật |
|---|---|
| Source/runtime | Có source PetClinic tại commit cố định, các ca baseline/mutated và runtime evidence thật. Phạm vi parser mới ở các file được chọn, không toàn repo. |
| Graph | Có native dependency graph và Neo4j thật. P03 đã kiểm 35 native Method nodes, 48 DB nodes/49 relationships, nhưng chỉ 3 cạnh phụ thuộc; các số còn lại có quan hệ chứa và thực thể cấu trúc. Không quảng bá 49 quan hệ gọi hoặc full coverage. |
| Demo 09/11 | Bấm từ web local để chạy mới source → parser → hai DB → retrieval → context cho P02/P03. Chưa LLM, dense/vector retrieval P02/P03, prediction hoặc score. |
| Bản public | Main vẫn là `924f07f`, PR #3 open tại `7027268`, chưa merge; kiểm qua GitHub CLI ngày 18/11. Demo 09/11 còn untracked/local, chưa push. |
| LLM | P01 có smoke và adapter. Cặp theo contract mới chưa hoàn tất: lần Graph+Vector đã lưu gặp 503, không phải xác nhận tình trạng provider hôm nay. |
| Benchmark | P01/P02/P03 có drafts/checkpoints với các giới hạn; nhãn vẫn pending_review. Chưa có quyết định thẩm định nhãn được xác minh. |
| Kiểm phần mềm | 549 Node tests đạt tại lượt 09/11, gồm 12 tests mới; 9 browser checks và 12 portable tests. Đây không phải số scenario, độ chính xác CIA hoặc bằng chứng hiệu quả GraphRAG. |

Nguồn: [context hiện hành](../../PROJECT_CONTEXT.md), [báo cáo demo](../research/PETCLINIC_WORKBENCH_2026-11-09.md), [status](../PETCLINIC_WORKBENCH_STATUS_2026-11-09.json), [hồ sơ P01 lịch sử](../P01_CLOSEOUT.md), [PR #3](https://github.com/gumsalmon/code-graphrag-microservices/pull/3).

## 3. Phạm vi MVP đề nghị chốt với thầy

**Một hệ thống PetClinic, ba thành phần ứng dụng:** API Gateway, Customers và Visits. Config/Discovery là hạ tầng hỗ trợ, không dùng để làm tăng số dịch vụ nghiệp vụ trong báo cáo.

Luồng thực tế có thể trình bày: Gateway lấy thông tin owner/pets từ Customers và lấy visits từ Visits. Một thay đổi hợp đồng của provider có thể làm lời gọi consumer thất bại hoặc làm dữ liệu trả về sai/thiếu.

- Dùng REST/HTTP/WebClient trước. Cụm “API/gRPC/Message Queue” trong phản hồi chưa tự trở thành yêu cầu phải triển khai cả ba. Hỏi rõ thầy có yêu cầu thêm loại giao tiếp ngay trong MVP không.
- Source phải được tổ chức để người review nhận ra từng service và chạy được sau bước setup có tài liệu. Đề nghị đưa source đúng pin/license vào vị trí rõ ràng; nếu dùng script lấy source/submodule thay cho vendor, cần thầy chấp thuận cách bàn giao đó.
- Mục tiêu tác động vẫn là Method/API/Service. Chốt contract dùng chung trước khi nối output mới, giữ unknown và lỗi đúng nghĩa.
- Graph ưu tiên Service/Method/API và quan hệ gọi có source/file/dòng. Hiện API có metadata endpoint/handler, chưa mặc định là node API độc lập trong mọi schema. Nếu thêm node API, cạnh chứa/ánh xạ không tự tăng logical hop.
- Hỏi rõ DB node và quan hệ READS/WRITES có bắt buộc ở MVP không. Hiện chưa có bộ trích xuất DB entity/quan hệ đọc–ghi được kiểm; nếu thêm, phải xác định loại DB và bằng chứng từ source/repository/query, không suy bảng từ tên tùy ý hoặc nhờ LLM tạo graph làm chuẩn.
- Không mở Online Boutique/P04 để thay cho việc hoàn thiện bản PetClinic hiện tại. Sau nghiệm thu demo và xử lý các vấn đề dữ liệu, Huy/thầy quyết định mở hệ thống kế tiếp.

## 4. Luồng mục tiêu — đề xuất, chưa phải toàn bộ đã triển khai

```mermaid
flowchart LR
    A[Source baseline + proposed patch + seed] --> P[Parser và phân giải quan hệ]
    P --> G[Neo4j / đồ thị phụ thuộc]
    A --> I[Chung corpus / chunking / vector index]
    I --> N[Naive RAG: context không graph]
    I --> C[GraphRAG: retrieval + mở rộng theo graph]
    G --> C
    N --> L[Cùng LLM và cấu hình]
    C --> L
    L --> O[Hai output cùng contract / citations / unknown]
```

Naive RAG trong đề xuất này là **vector retrieval + LLM, không graph**; cần thống nhất định nghĩa với thầy. BM25 hiện có cho P02/P03 là lexical, không được đổi tên thành vector baseline. Không đưa graph-selected corpus, đường gọi hoặc metadata đã suy ra vào nhánh đối chứng không graph.

Hai cấu hình dùng cùng source có sẵn, patch/seed/truy vấn, chunking và embedding, cùng model/prompt/output schema và giới hạn token/context/output/call đã chốt. Graph là phần bổ sung cần đo. Ceiling chung không đồng nghĩa token sử dụng bằng nhau; ghi lượng dùng thực tế và không chọn kết quả đẹp nhất.

Prompt/index của track dự đoán chỉ dùng baseline source/config và proposed patch được phép. Mutated runtime, nhãn, notes reviewer, output cũ và patch sửa chữa dùng kiểm nhãn/phân tích sau, không đưa vào làm đáp án.

## 5. Bốn mốc có đầu ra kiểm được

Ước lượng dưới đây để thảo luận nguồn lực, **chưa cam kết deadline**. Tùy phạm vi DB/gRPC, môi trường, quota API và thời gian thực tế của từng thành viên. Đề nghị MVP trong khoảng 1–2 tuần làm việc nếu giữ scope REST và tận dụng phần đã có; kế hoạch bài báo cần thời gian riêng.

| Mốc | Đầu ra / cách nghiệm thu | Ước lượng đề nghị |
|---|---|---|
| A — Source và chạy ứng dụng | Source 2–3 service đúng pin/license, fixture/config và lệnh setup/chạy; xác nhận lời gọi liên dịch vụ trên ứng dụng thật, có log/raw. README tìm được ngay từ main. | 1–2 ngày |
| B — Graph từ source | Một lệnh tạo graph mới từ scope đã chốt; UI xem được nodes/edges/source; báo coverage, unresolved và mẫu không hỗ trợ. Không dùng graph dựng tay làm kết quả extraction. | 2–3 ngày, có thể song song A |
| C — Hai cấu hình cùng truy vấn | Nối baseline vector và graph-assisted retrieval tới cùng adapter LLM; output chung có citations/unknown, lưu cả lỗi và usage/time. Chạy trên ca development, không tự mở official score. | 2–3 ngày sau khi chốt contract/model/quota |
| D — Demo và bàn giao nghiệm thu | Từ môi trường mới làm theo README, xem được source → graph → hai output; có bảng đối chiếu, video/ảnh và artifact tải được trên GitHub. Chốt reviewer/nhãn và quyền chấm riêng để có quality metrics đúng nghĩa. | 1–2 ngày sau C |

Mốc demo kỹ thuật D không tự là nghiệm thu nhãn hay đủ điều kiện nộp tạp chí. Điểm số chính thức cần nhãn/phạm vi/score policy được chốt; có thể demo và rà chức năng trước đó.

## 6. Phân công đề nghị, chưa giao chính thức

| Người | Phần việc | Đầu vào / đầu ra và DoD |
|---|---|---|
| Hiển | Source/service bootstrap, parser/resolver và Neo4j | Input: source/config/patch/scope đã chốt. Output: ứng dụng chạy, extraction/graph/Cypher/query mới và báo coverage/unresolved. DoD: source/file/dòng đối chiếu được, import/query tái lập, không hardcode impact set; không lập/duyệt nhãn của implementation. |
| Huy | Tích hợp pipeline, vector baseline/LLM/UI và bàn giao | Input: code/graph đã kiểm, contract/model/budget đã thống nhất. Output: hai cấu hình cùng request, output/time/usage/failure, demo và README GitHub. DoD: pipeline thật từ source, không dùng stored output giả chạy mới, không lộ key và không tự nghiệm thu ground truth. |
| Phát | Bằng chứng và nhãn nháp độc lập; chuẩn bị đánh giá | Input: source/contract/fixture/raw runtime, không output phương pháp. Output: per-ID rationale/evidence, notes/exposure/version/hash và danh sách thiếu. DoD: không auto-negative, không tự duyệt nhãn; phối hợp scorer sau khi score policy và quyền chấm được chốt. |
| Thầy/anh hỗ trợ | Rà hệ thống và góp ý phạm vi; thẩm định nhãn nếu nhận vai trò riêng | Review demo hệ thống khác với label acceptance. Nếu cùng người kiêm cả hai, cần xử lý exposure và thứ tự xem phù hợp; không suy broad feedback thành ký duyệt nhãn. |

Trong buổi họp chốt thời gian thực tế từng bạn; không mặc định ai đang rảnh hoặc đã nhận task mới.

## 7. Câu hỏi có thể gặp và cách trả lời

**1. Đề tài thực chất giải quyết việc gì?**
Từ một thay đổi ở một dịch vụ, dự đoán Method/API/Service nào có thể bị ảnh hưởng và chỉ ra bằng chứng. Có đường gọi là candidate dependency, chưa đủ kết luận hành vi đổi hoặc mã bắt buộc sửa.

**2. Code thật ở đâu, có phải mock hết không?**
Đã dùng PetClinic đúng source pin, chạy ứng dụng và thu raw thật. Unit tests có dữ liệu tổng hợp để kiểm phần mềm và được tách riêng. Source đang bàn giao rời rạc/khó thấy; MVP cần trình bày source của ba service và cách chạy rõ ràng trong repo.

**3. Graph đã có chưa? Vì sao nhìn repo như chưa có?**
Có dependency graph và Neo4j trong phần kỹ thuật/PR #3. Main thiên về source-first benchmark; demo mới chưa push. Không biết chắc người review đã xem nhánh nào, nên nhận thiếu sót bàn giao và đưa bằng chứng cụ thể, không tranh luận rằng thầy đã xem sai.

**4. Các node/edge hiện có nghĩa gì? Có DB node không?**
Có Methods và các thực thể cấu trúc, endpoint metadata, CALLS/INVOKES_API với evidence. Chưa có extraction DB entity/READS/WRITES đã kiểm. Chốt graph schema mong đợi trước khi bổ sung; không gọi graph hiện tại là bao phủ toàn hệ thống.

**5. Tree-sitter, Neo4j và GitNexus làm gì?**
Trong pipeline hiện tại, Tree-sitter đọc cú pháp và code resolver xác định quan hệ; Neo4j lưu/truy vấn graph. GitNexus mới là nguồn tham khảo, chưa được tích hợp/kiểm trong pipeline. Có thể so công cụ trên scope nhỏ; không khẳng định đã dùng đủ ba hoặc thay toàn bộ chỉ theo tên công cụ.

**6. GraphRAG khác Naive RAG ở điểm nào?**
Naive lấy code qua vector search. GraphRAG bổ sung quan hệ phụ thuộc và evidence để chọn/mở rộng context rồi cùng LLM phân tích. Đây là định nghĩa phương án đề nghị; lợi ích còn phải đo bằng so sánh công bằng.

**7. Tại sao không chỉ hỏi LLM trực tiếp?**
Có thể dùng làm đối chứng. Graph được kỳ vọng giúp tìm các phần mã xa về từ vựng nhưng có quan hệ sử dụng, đồng thời tạo đường giải thích. Đây là giả thuyết, graph lỗi hoặc quá nhiều context có thể làm kém đi.

**8. Cho một ví dụ cụ thể đã quan sát.**
P01: Visits thêm includeDetails bắt buộc; client cũ không gửi → provider trả 400. Gateway có fallback nên vẫn trả 200 nhưng response visits từ bốn xuống rỗng ở fixture đã chạy. Đó là dữ liệu thiếu trong response, không chứng minh dữ liệu bị xóa khỏi DB. P02 là thay đổi optional để kiểm trường hợp tương thích; P03 đổi pets→animals và đã ghi lỗi downstream/gateway trong phạm vi đo.

**9. Có bao nhiêu kết quả/độ chính xác rồi?**
Chưa có P/R/F1 chính thức hoặc so sánh GraphRAG–Naive RAG hoàn chỉnh. Tests phần mềm, số node và số DB rerun là bằng chứng kỹ thuật. P01–P03 là development; P01/P02 gần trùng. Không dùng ba ca hay nhiều repetitions để tuyên bố tổng quát.

**10. Tại sao cần reviewer? Có làm chậm xây demo không?**
Reviewer nhãn giúp hạn chế người xây hệ thống tự tạo và tự duyệt đáp án. Nhóm có thể tiếp tục dựng demo/chạy kỹ thuật đúng scope mà không chờ duyệt nhãn; công nhận ground truth và điểm chính thức là bước riêng. Không yêu cầu thầy điền toàn bộ hồ sơ nhãn mới được xem demo hệ thống.

**11. Nhãn lấy từ graph hoặc LLM có được không?**
Không dùng output phương pháp làm chuẩn đánh giá chính nó. Nhãn dựa vào source/contract/runtime, có phiên bản và người khác rà; thiếu bằng chứng giữ unresolved. AI hỗ trợ phải khai exposure, không ký thay người thật.

**12. API 200 có nghĩa là không ảnh hưởng không? Unknown có phải negative không?**
Không. Phải xét nội dung/điều kiện thử; fallback có thể che lỗi. Unknown, không trả output, lỗi chạy và negative được giữ khác nhau, không ép thành không ảnh hưởng để tính điểm đẹp.

**13. Model nào, chi phí và API key thế nào?**
Cấu hình lịch sử dùng Gemini ở project đã khai Free Tier. Model/provider, quota thực tế và ngân sách lượt thử cần xác minh/chốt trước khi chạy tiếp; không hứa Free Tier đủ mọi thí nghiệm. Hai cấu hình phải dùng cùng model/params và lưu usage/failure. Key giữ local, không GitHub hoặc đưa vào browser. Chưa có quyết định mới trong cuộc họp thì không tự gọi thêm.

**14. Đánh giá bằng gì?**
P/R/F1 tác động theo Method/API/Service với nhãn và universe được thẩm định; thêm coverage, unknown/invalid/failure, latency/token/cost. Kiểm extraction/edge correctness và explanation riêng. Ragas bổ sung khi có scope/budget, không thay nhãn CIA. Chưa chốt policy thì chưa chấm chính thức.

**15. Đóng góp mới cho bài báo là gì?**
Ghép Tree-sitter/Neo4j/LLM chưa đủ là novelty. Đóng góp ứng viên là context phụ thuộc/contract/consumer usage cho CIA xuyên service và benchmark có provenance/independent review. Cần đối chiếu literature, định nghĩa thuật toán và thực nghiệm/ablation; chưa tuyên bố novelty hoặc journal readiness đã được chứng minh.

**16. Khi nào sang Online Boutique, có cần gRPC ngay không?**
Sau khi demo PetClinic đáp ứng DoD và xử lý góp ý, Huy/thầy quyết định phạm vi hệ thống kế tiếp. Nó mở hướng đa ngôn ngữ/gRPC. Chưa có benchmark/runtime của Online Boutique trong dự án; không gọi nó là đã triển khai.

**17. AI làm phần nào, nhóm có hiểu và kiểm lại không?**
Nhóm có AI hỗ trợ code/tài liệu/audit; phải khai đúng phần hỗ trợ và kiểm của từng người. Có log/code/provenance để đối chiếu nhưng không giả đó là người thật đã đọc mọi file. Mỗi thành viên cần giải thích được phần mình chịu trách nhiệm và kiểm nhận định bằng source/raw, không chỉ chuyển tiếp báo cáo AI.

**18. Tại sao trước báo xong mà giờ còn nhiều?**
Đã nhầm mức “hồ sơ pilot sẵn review” với “hệ thống E2E sẵn nghiệm thu”. Nhận thiếu sót đó, nêu phần đã có và phần chưa có, rồi dùng DoD mới để tránh tiếp tục báo hoàn thành quá rộng. Không đổ toàn bộ cho 503 hoặc người review chưa thấy đúng nhánh.

**19. Nếu GraphRAG không tốt hơn thì sao?**
Báo kết quả thật, phân tích loại ca, retrieval coverage, graph errors, context noise và cost; không sửa nhãn/chọn ca theo score. Kết quả âm có giá trị phân tích nhưng không tự bảo đảm đủ đóng góp cho venue; thảo luận hướng cải tiến với thầy.

**20. Bao giờ xong và đầu ra buổi sau là gì?**
Đề nghị bốn mốc A–D, ưu tiên bản demo có thể chạy và hai output cùng truy vấn. Chỉ chốt ngày sau khi xác nhận scope, nguồn lực, model/quota. Mỗi mốc giao artifact/DoD rõ; kế hoạch thực nghiệm đủ cho tạp chí là giai đoạn tiếp sau MVP, không gộp vào lời hứa 1–2 tuần.

## 8. Những quyết định nên mang ra khỏi buổi họp

1. Chấp thuận/điều chỉnh phạm vi ba thành phần PetClinic, REST trước; DB nodes/gRPC/MQ có bắt buộc ngay không.
2. Định nghĩa Naive RAG, GraphRAG và output Method/API/Service; phần nào là mốc đầu, phần nào vẫn là yêu cầu toàn đề tài.
3. DoD demo: source thật, graph mới, cùng truy vấn/hai output/citations/provenance, clean-workspace run và nội dung dễ tìm trên GitHub.
4. Model/provider, call/token/cost budget và phần quyền chạy demo/model/scoring/publication cần thống nhất. Phê duyệt plan không tự là nhãn accepted hay chốt test.
5. Phân công, nguồn lực và ngày demo tiếp theo; thời điểm/người nhận vai trò review hệ thống và review nhãn. Giữ mục tiêu tạp chí, nhưng tách mốc phần mềm khỏi mốc chứng minh đóng góp khoa học.

Sau họp ghi lại nguyên văn những quyết định thật, vấn đề chưa chốt và phạm vi được phép; mới cập nhật context/task packets. Tài liệu này không tự mở các gate đó.
