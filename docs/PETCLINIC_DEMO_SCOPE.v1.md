# Phạm vi triển khai demo PetClinic v1

Ngày 21/11/2026. Lấy phạm vi kỹ thuật của bản AI do Huy gửi làm đầu vào. Các quyết định D16 và D20, quy tắc hop, review nhãn và khóa test theo [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md). Bản này ghi quyết định triển khai cục bộ và các điểm còn chờ con người chốt.

## Triển khai theo thứ tự

| Mốc | Đầu vào | Điều kiện hoàn thành |
|---|---|---|
| A. Source sạch | Hai upstream và SHA trong [manifest](../data/MANIFEST.md) | Checkout source và config sạch. Build đúng ba dịch vụ ứng dụng và hai thành phần hỗ trợ ở sandbox riêng. Kiểm baseline GET bằng runner hiện có. |
| B. Đồ thị demo | Lát cắt WebClient P01, source Customers, cấu hình Gateway và JPA Visits | Neo4j sinh mới có Method, Class, Service, Endpoint, GatewayRoute và một lát cắt DBEntity có provenance. Cypher và ảnh phải lần được đường Gateway–Visits, một đường tới bảng `visits` và ca kiểm overload. Giữ witness và các trường hợp unresolved. |
| C. Truy vấn và cấu hình | Graph đã kiểm, baseline source/config và proposed patch | 10 truy vấn trong gói demo, phân loại kiểm cấu trúc và câu hỏi CIA. P01 có ba màn kết quả: Vector RAG + LLM, chỉ duyệt graph 1–3 hop, Graph+Vector + LLM. Hai nhánh LLM ghép cặp với cùng seed, corpus hợp lệ, model, tham số và ngân sách. |
| D. Bàn giao | Graph, ảnh, truy vấn, hai phản hồi LLM hợp lệ của P01, output duyệt graph và provenance | Người khác tái lập từ checkout sạch. Sau review code và quyền công bố, một trang GitHub dẫn tới source, lệnh, đồ thị và kết quả. Kế hoạch đưa lên main qua PR đã kiểm. |

Runtime dùng để đối chiếu hành vi và hỗ trợ lập nhãn. Đầu vào dự đoán là source/config baseline và proposed patch được phép. Bước gọi LLM cần model, quota và quyền chạy được Huy xác nhận. Nếu một vế trả lỗi, giữ attempt và ghi cặp chưa hoàn tất. [Pipeline P01](../pipeline/p01/README.md) · [Thiết kế đối chứng](experiments/EXPERIMENT_DESIGN.v0.1.DRAFT.md)

## Các điều chỉnh với bản phạm vi gửi vào

- **Nối cạnh và tính hop.** Giữ graph Method→Method hiện có làm quan hệ tác động chuẩn hóa. Mô hình hiển thị có thể tách Endpoint và HANDLES giữa Method và Endpoint. Đường Method→Endpoint→handler được chiếu trở lại một hop INVOKES_API, không cộng tiếp HANDLES. ROUTES_TO, ACCESSES_DB và cạnh chứa là thông tin cấu trúc cho tới khi một protocol riêng định nghĩa cách tính. Giữ bản parser, contract dự đoán và nhãn cũ theo version.
- **Route và dữ liệu.** Đưa GatewayRoute vào lát cắt kiểm từ YAML có provenance. Tách route cấu hình khỏi lời gọi WebClient ở Java. Chỉ xác nhận route đích theo predicate, rewrite/StripPrefix và tên dịch vụ/cấu hình đã giải được. DBEntity bắt đầu từ Visit và bảng `visits` có khai báo JPA. Ghi đọc/ghi riêng khi có bằng chứng từ call tới repository/mapping. S03 hỗ trợ đồ thị gọi qua REST và truy ngược. S05 hỗ trợ recovery theo thành phần và phạm vi. Ngữ nghĩa hop cho DB/route cụ thể **không có căn cứ trong gói**. [S03 SAVAT](https://doi.org/10.1007/978-3-032-04403-7_1) · [S05 Architecture Recovery](https://arxiv.org/abs/2412.08352v1)
- **Vets, ca âm và độ sâu.** Vets là ứng viên đối chứng ngoài demo ba service. Reachability, việc tách service, method đổi nội bộ và trường hợp unresolved đều cần oracle theo ca trước khi gán polarity. Hai lần vượt service và ba hop là hai thuộc tính khác nhau. Overload/URI động là ca kiểm resolver. Chỉ làm mẫu nghiên cứu nếu được định nghĩa và rà riêng theo protocol.
- **Demo và tập đánh giá.** P01–P03 thuộc development. P01/P02 cùng nhóm biến thể. Mục tiêu 12 ca, ngưỡng 8 ca và ít nhất ba lần lặp LLM là đề xuất lấy mẫu/ngân sách, **không có căn cứ trong gói** cho một ngưỡng cố định. Cần chốt nhóm trùng, tập held-out chưa dùng chỉnh hệ thống, universe, score policy và nhãn đã thẩm định trước khi chạy test chính thức. Điểm đếm theo scenario, số lần chạy lặp báo riêng. Chỉ báo Method/API/Service ở cấp có scope, ID và oracle đã chốt.
- **Ranh giới mở rộng và công bố.** D16 giữ review gộp P01–P03 và xử lý phản hồi trước khi Huy quyết định mở P04. ‘P03/P04’ trong tài liệu dự án là ID PetClinic. Online Boutique là hướng gRPC tiếp theo cần chốt riêng, không phát sinh từ deadline ngày 12. Phát lập nhãn dựa trên source/contract/raw, reviewer khác Phát làm R1 rồi R2. Chỉ sau các quyết định tương ứng mới đánh dấu accepted, khóa test, chấm hoặc merge bản bàn giao. [Quyết định D16/D20](../PROJECT_CONTEXT.md#11-nhật-ký-quyết-định-khởi-đầu)

## Lượt kiểm cục bộ 21/11/2026

| Phần | Kết quả | Run cục bộ trong `handoff-out/` |
|---|---|---|
| Bootstrap | Cả đường tải hai repo công khai và đường offline đều tạo checkout sạch đúng pin. Sai SHA đầu vào offline trả exit 1. | `petclinic-source-setup/checkout-mkhfIf/sources.json`, `petclinic-source-setup/checkout-SFQlgq/sources.json` |
| Build/runtime | Năm app build offline từ checkout mới. Baseline dùng fixture P02 có 9 GET và 4 config/registry responses. Checker đạt 146 file và 21 file build, provider và gateway đều có bốn visits. Lượt này chưa chạy cặp HTTP P01 baseline/mutated. | `p02-build/20261121T152015728Z-1fcf6c0e`, `p02-baseline/20261121T152213300Z-1b4c09fa` |
| Quét parser ba module | Quét 30 file Java. Parser hiện có xuất 95 Method, 13 endpoint metadata, 6 cạnh gọi và 2 unresolved. Trace P01 trả hai ứng viên, đi 1–2 hop logic và qua một ranh giới service. Đây là inventory, phạm vi cạnh chưa được rà toàn bộ. | `petclinic-source-setup/checkout-SFQlgq/scope-audit` |
| Prepare P01 | Hai Neo4j riêng cho snapshot baseline/mutated, Chroma cục bộ, hai request offline và checker 46 file. Lượt này phạm vi graph P01 gốc, chưa dùng graph rộng ba module làm predictor. | `p01-pipeline/20261121T152447972Z-5814ae78` |
| Test | 32 Node tests cho runner và closeout. 39 Python tests parser/importer trong image có dependency và packet fixture. | `petclinic-source-setup/checkout-SFQlgq/node-regression.log`, `petclinic-source-setup/checkout-SFQlgq/native-tests.log` |

Việc còn mở ở mốc B là biểu diễn node/cạnh GatewayRoute và DBEntity, truy vấn kiểm dữ liệu và ảnh graph. Lượt chuẩn bị P01 có kết quả duyệt graph theo cấu trúc. Lượt gọi LLM ghép cặp và số liệu đánh giá chính thức vẫn chờ các điều kiện ở trên.
