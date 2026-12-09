# Bàn giao dự án cho AI trên máy mới

**Mốc tổng hợp:** 29/11/2026  
**Repo:** `E:\NCKH\code-graphrag-microservices`  
**Nhánh đang mở:** `codex/petclinic-review-20261105`  
**HEAD đã kiểm tra:** `7027268bcabbcbb9562d75564bc2e04be4245690` — `docs: record verified GitHub review publication`

## Đọc phần này trước khi làm tiếp

Đây là bản tóm tắt để tiếp tục công việc, không thay thế lịch sử Git, hồ sơ bằng chứng, quyết định của Huy hoặc các tài liệu gốc. Một số tài liệu phạm vi là đề xuất có AI hỗ trợ, không tự động trở thành quyết định của thầy hay của nhóm.

Trước khi sửa bất kỳ thứ gì trên máy mới:

1. Chạy `git status --short --branch` và lưu lại kết quả.
2. Giữ nguyên mọi thay đổi sẵn có; không reset, checkout đè, dọn file untracked hoặc chép bản mới lên file cũ khi chưa đối chiếu.
3. Xác định máy mới nhận được **toàn bộ working tree** hay chỉ clone GitHub. Working tree hiện có nhiều thay đổi chưa commit và artifact cục bộ; một clone sạch không chứa chúng. `handoff-out/` là dữ liệu cục bộ/ignored và không được đưa lên Git bằng việc clone.
4. Không ghi nhãn chính thức, khóa test, chấm điểm, gọi model, merge hay công bố kết quả chỉ dựa vào bản bàn giao này.

## 1. Mục tiêu nghiên cứu và bài báo

Dự án hướng tới một bài báo khoa học quốc tế về dùng **Code GraphRAG để phân tích ảnh hưởng của thay đổi mã nguồn trong microservices**. Hệ thống cần truy xuất mã nguồn và phụ thuộc liên dịch vụ, lập ngữ cảnh có provenance, rồi dự đoán phạm vi ảnh hưởng ở mức `Method`, `API` và `Service`.

Giả thuyết cần kiểm tra là thông tin cấu trúc từ đồ thị mã nguồn có thể giúp phân tích impact tốt hơn hoặc giải thích được kết quả hơn so với RAG chỉ dùng vector. Đây chưa phải kết luận đã được chứng minh. Thiết kế dự kiến đối chiếu:

- Vector/Naive RAG + LLM;
- chỉ duyệt đồ thị, không LLM;
- Code GraphRAG + LLM.

Đánh giá khoa học cần dùng cùng scenario, patch, seed, corpus, ngân sách và điều kiện mô hình; báo precision, recall, F1 theo cấp nhãn cùng lỗi, `unknown`, coverage và chi phí/thời gian. Chỉ tính điểm sau khi universe, nhãn và quy trình test được chốt đúng thẩm quyền. Ragas nếu dùng chỉ là số đo bổ sung, không thay ground truth về impact.

Các yêu cầu thầy đã nêu cần được thể hiện rõ trong sản phẩm:

1. Có mã nguồn thật của 2–3 microservices tương tác chéo.
2. Có đồ thị phụ thuộc mã nguồn thật, không chỉ kế hoạch hoặc mock data.
3. Trích xuất và trực quan hóa Function/Method, API, DB cùng Calls/Requests bằng parser và Neo4j.
4. Có truy vấn phân tích tác động và minh họa dễ xem.
5. So sánh GraphRAG với Naive RAG trên cùng điều kiện.

PetClinic là mốc đầu vì có Gateway, Customers, Visits và REST/WebClient. PetClinic hiện vẫn là **demo/pilot kỹ thuật**, chưa phải bằng chứng hoàn tất nghiên cứu hoặc đủ để kết luận phương pháp tốt hơn baseline. Online Boutique/gRPC là hướng mở rộng tương lai, chưa được triển khai trong hồ sơ hiện tại.

## 2. Tài liệu cần đọc trước, theo thứ tự

1. [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md) — nguồn bối cảnh, quyết định D16/D20, quy tắc provenance, nhãn, reviewer và giới hạn quyền. Nội dung có lịch sử dài; đọc cả phần hiện trạng lẫn decision log, đừng lấy một đoạn cũ làm trạng thái mới nhất.
2. [`PHAM_VI_CHOT_V1.md`](PHAM_VI_CHOT_V1.md) nếu được chuyển riêng sang máy mới. Bản đang có ở `E:\Claude\PHAM_VI_CHOT_V1.md`, ngoài repo nên clone GitHub không có file này. Đây là phạm vi do AI đề xuất thay nhóm; chính tài liệu nói nếu mâu thuẫn thì `PROJECT_CONTEXT.md` được ưu tiên. Không coi mọi con số hoặc DoD của nó là quyết định đã được thầy phê duyệt.
3. [`data/MANIFEST.md`](data/MANIFEST.md) — revision và cách dựng source PetClinic. App pin `3858f9c630cf989bb6809a86edf47c2be78dc9f1`, config pin `323993ce2519c6d02df63e08bf4458d123d3b611`.
4. [`docs/PETCLINIC_DEMO_SCOPE.v1.md`](docs/PETCLINIC_DEMO_SCOPE.v1.md) — phạm vi kỹ thuật đã điều chỉnh cho bản demo và kết quả kiểm cục bộ 21/11. Đây là file mới/untracked tại thời điểm bàn giao, không có trong clone GitHub sạch.
5. [`tasks/meetings/SUPERVISOR_PLAN_2026-11-18.md`](tasks/meetings/SUPERVISOR_PLAN_2026-11-18.md) — ghi chú chuẩn bị trao đổi, bản thân tài liệu nói đây là đề xuất chứ không phải biên bản quyết định mới. Đối chiếu với tin nhắn thầy và PROJECT_CONTEXT.
6. [`tasks/P02_P04_EXECUTION_PLAN.md`](tasks/P02_P04_EXECUTION_PLAN.md), [`tasks/PETCLINIC_WORKBOARD.md`](tasks/PETCLINIC_WORKBOARD.md) và JSON đi kèm — kế hoạch, owner, blocker và trạng thái các ca; kiểm lại ngày/evidence vì một số dòng là snapshot lịch sử.
7. [`tasks/research/PETCLINIC_WORKBENCH_2026-11-09.md`](tasks/research/PETCLINIC_WORKBENCH_2026-11-09.md) và [`demo/petclinic-workbench/README.md`](demo/petclinic-workbench/README.md) — demo web local đã có và giới hạn của nó.
8. [`tasks/P01_CLOSEOUT.md`](tasks/P01_CLOSEOUT.md), [`pipeline/p01/README.md`](pipeline/p01/README.md), [`pipeline/p02/README.md`](pipeline/p02/README.md) và [`pipeline/p02/F03_RUNTIME.md`](pipeline/p02/F03_RUNTIME.md) — trạng thái và cách chạy các pipeline; tách rõ chuẩn bị, baseline, paired runtime và gọi model.
9. [`benchmark/p02/README.md`](benchmark/p02/README.md), `benchmark/p03/`, `tasks/CHECKPOINT_INTAKE_2026-10-31.md` và các status/receipt tương ứng — phiên bản input/nhãn và điều kiện tiếp tục từng ca. Không suy ra trạng thái `accepted` từ việc checksum đúng.
10. [`docs/experiments/EXPERIMENT_DESIGN.v0.1.DRAFT.md`](docs/experiments/EXPERIMENT_DESIGN.v0.1.DRAFT.md), [`docs/contracts/README.md`](docs/contracts/README.md), [`review/README.md`](review/README.md) — đều là thiết kế/quy trình có version; phân biệt draft với thứ đã được chốt.

Thuyết minh đã nộp của nhóm và gói tài liệu lý thuyết không có trong danh sách file hiện có ở repo này. Nếu AI mới cần diễn giải mục tiêu/related work, hãy chuyển các tài liệu gốc đó riêng và ưu tiên nguyên văn thuyết minh đã duyệt; không tự sửa thuyết minh đã nộp.

## 3. Việc đã làm và bằng chứng đã kiểm

**Lưu ý về thời điểm:** Git status được kiểm ngày 29/11/2026. Các lần chạy kỹ thuật gần nhất được ghi trong hồ sơ phạm vi là ngày **21/11/2026**. Trong lượt tạo tài liệu bàn giao này không chạy lại test, Docker hoặc pipeline; các số dưới đây là kết quả được ghi trong log/hồ sơ đã có, không phải kiểm tra mới hôm nay.

### Source, build và runtime baseline

- [`data/MANIFEST.md`](data/MANIFEST.md) ghim source và config PetClinic bằng commit SHA. `scripts/prepare_petclinic_sources.mjs` có đường tải từ GitHub và đường chuẩn bị offline từ checkout local.
- Lượt 21/11 đã tạo checkout sạch đúng hai pin cả theo đường tải và offline; đầu vào sai SHA bị từ chối. Bằng chứng nằm dưới `handoff-out/petclinic-source-setup/`.
- Năm service/hạ tầng đã build offline trong sandbox riêng từ source đã pin. Sau đó baseline kiểm 9 GET và 4 phản hồi config/registry; checker đạt 146 file evidence và manifest build có 21 file. Gateway và provider đều trả bốn visits theo fixture. Đây **không** phải paired baseline/mutated, không có POST hoặc kết luận impact.
- Run cụ thể được ghi trong [`docs/PETCLINIC_DEMO_SCOPE.v1.md`](docs/PETCLINIC_DEMO_SCOPE.v1.md): `handoff-out/p02-build/20261121T152015728Z-1fcf6c0e` và `handoff-out/p02-baseline/20261121T152213300Z-1b4c09fa`.

### Parser, Neo4j và chuẩn bị retrieval

- Quét inventory 30 file Java ở Gateway, Customers và Visits: 95 Method, 13 endpoint metadata, 6 cạnh gọi (2 `INVOKES_API`, 4 `CALLS`) và 2 unresolved. Trace ngược P01 trả hai ứng viên trong 1–2 hop logic, qua một ranh giới service.
- Đây là inventory có phạm vi, **không** chứng minh parser bao phủ toàn source. Graph còn thiếu phần biểu diễn/kiểm chứng `GatewayRoute` và `DBEntity` theo scope demo, truy vấn Cypher/ảnh trực quan và rà coverage toàn lát cắt.
- P01 có pipeline chuẩn bị parser → Neo4j/Chroma và hai request offline; lượt 21/11 checker đạt 46 file. Không gọi LLM trong lượt đó; đây chưa phải cặp kết quả model hoặc chấm điểm.
- Demo web local 09/11 chạy source → parser → hai Neo4j mới → retrieval 1/2/3 hop → context preview cho P02/P03. Hồ sơ ghi 3 lượt/6 DB trên hai ca development, 549/549 Node tests trong lần kiểm đó, 9 browser checks. Demo dừng ở context: chưa prediction bằng LLM, chưa full GraphRAG hoặc điểm CIA.

### Kiểm thử phần mềm đã ghi nhận

- Lượt 21/11: 32/32 Node tests được chọn cho runner/closeout và 39/39 Python parser/importer tests trong image có dependencies cùng packet fixture đúng chỗ.
- Lượt workbench 09/11: 549/549 Node tests, 12 portable tests và 9 browser checks.
- Đây là kiểm thử code và tích hợp kỹ thuật. Không được trình bày số test như số scenario, chất lượng ground truth, độ chính xác impact hoặc bằng chứng GraphRAG thắng Naive RAG.

### P01–P03, nhãn và model

- P01 có kiểm kỹ thuật parser/Neo4j trên baseline/mutated, pipeline retrieval và viewer; phạm vi kết quả/giới hạn nằm trong [`tasks/P01_CLOSEOUT.md`](tasks/P01_CLOSEOUT.md). Lịch sử model có Vector thuần abstention và một lần Graph+Vector lỗi HTTP 503. Vì vậy chưa có cặp phản hồi model hợp lệ hoàn chỉnh, chưa có F1/Ragas chính thức và chưa chứng minh GraphRAG tốt hơn.
- P02/P03 có hồ sơ input, runtime, parser/importer và draft/checkpoint theo version. PROJECT_CONTEXT ghi P02-METHOD ở mức `verified_scoped` và P03-T01 đã đóng trong phạm vi sửa lỗi; các kết quả scoped không đồng nghĩa bao phủ toàn repo hoặc hoàn tất E2E.
- Các draft nhãn P01–P03 vẫn cần đi qua quy trình review độc lập; không gọi chúng là ground truth đã accepted. P01/P02/P03 là development/pilot, P01 đã lộ với nhóm và không thể được mô tả như unseen test.

## 4. Việc còn dở và bước tiếp theo trên máy mới

### Trạng thái Git và chuyển máy

Tại lần kiểm 29/11, working tree **không sạch**. Nhánh `codex/petclinic-review-20261105` ở HEAD `7027268bcabbcbb9562d75564bc2e04be4245690`; có sửa đổi sẵn ở `DEVELOPMENT.md`, `PROJECT_CONTEXT.md`, `README.md`, workboard JSON/Markdown và nhiều file/thư mục untracked gồm `data/`, `demo/petclinic-workbench/`, `pipeline/petclinic-workbench/`, scope, script và báo cáo. Danh sách đầy đủ lấy bằng `git status --short --branch`.

File bàn giao này là file mới duy nhất được tạo theo yêu cầu; nó chưa được commit. Không có thay đổi nào khác được phép thực hiện trong lượt tạo file này. Nếu trên máy mới chỉ clone GitHub, các thay đổi uncommitted/untracked và `handoff-out/` sẽ thiếu; cần chuyển nguyên workspace hoặc đóng gói các thay đổi/artifact đã có bằng cách được nhóm thống nhất. Không dùng lệnh reset/clean để làm repo “gọn”.

### Việc kỹ thuật kế tiếp

1. **Khôi phục đúng working tree và artifact.** Đối chiếu branch, HEAD, `git status`; nhận đủ source code đang sửa, file untracked và run `handoff-out` cần cho tái lập. Không giả định GitHub có bản mới nhất; hồ sơ cuối xác nhận remote trong context đã cũ so với hôm nay.
2. **Kiểm điều kiện chạy.** Dùng Node.js 24+, Docker Linux Engine, image và Maven cache đã có nếu được chuyển. Kiểm `docker image inspect`/cache trước; README yêu cầu không tự pull image/dependency khi chạy offline. Nếu thiếu cache, ghi rõ blocker thay vì đổi sang lượt có network.
3. **Tái lập source/build/baseline khi artifact không được chuyển.** Chạy lệnh ở [`data/MANIFEST.md`](data/MANIFEST.md), rồi theo [`pipeline/p02/README.md`](pipeline/p02/README.md). Lưu log/checker trong thư mục run mới; không ghi đè `handoff-out` cũ.
4. **Hoàn thành phần đồ thị demo còn thiếu.** Theo [`docs/PETCLINIC_DEMO_SCOPE.v1.md`](docs/PETCLINIC_DEMO_SCOPE.v1.md): nối lát cắt Gateway–Customers–Visits; biểu diễn Route từ YAML và DBEntity/JPA có file/dòng provenance; phân biệt route config với WebClient call; giữ unresolved thay vì đoán; sinh Neo4j mới, truy vấn kiểm, đường impact và ảnh Neo4j Browser. Rà mỗi cạnh với source trước khi trình bày.
5. **Soạn gói minh họa dễ chạy.** Chuẩn bị tối thiểu 10 truy vấn được phân loại kiểm kỹ thuật/CIA, cùng một truy vấn và patch cho Vector RAG, graph traversal và GraphRAG. Cố định input/model/token budget và ghi lỗi/abstention. Việc gọi model chỉ thực hiện sau khi người có thẩm quyền xác nhận provider, quota, chi phí và từng lượt; không để key trong repo hoặc giao diện browser.
6. **Giữ riêng quy trình benchmark.** Phát chịu trách nhiệm nhãn nháp và người khác Phát rà độc lập. Hệ thống/AI không tự tạo rồi tự duyệt ground truth. Bảo toàn notes, exposure, raw evidence, version/hash; `unknown`, unresolved, lỗi request và negative là các trạng thái khác nhau.
7. **Review và mở rộng sau demo.** Chuẩn bị source, lệnh chạy, ảnh graph, truy vấn, output có provenance và limitations để thầy/reviewer kiểm. D16 trong PROJECT_CONTEXT yêu cầu review gộp các ca PetClinic đã sẵn sàng, xử lý phản hồi rồi Huy mới quyết định bước tiếp/P04. Không tự mở Online Boutique trước quyết định đó.

### Các giới hạn cần nói đúng

- Chưa hoàn tất demo E2E có hai phản hồi LLM hợp lệ, chưa có kết quả so sánh khoa học, chưa có nhãn chính thức được reviewer chấp nhận và chưa có split/test chính thức khóa.
- Graph hiện mới có inventory hẹp; Route/DBEntity, truy vấn/ảnh và clean-machine reproducibility còn việc.
- Hệ đang làm với PetClinic REST/Java; không tuyên bố đã hỗ trợ gRPC, Message Queue, mọi ngôn ngữ hoặc mọi microservice.
- Các ngưỡng như 12 scenario, tối thiểu 8, 3 lần lặp hoặc mốc ngày trong `PHAM_VI_CHOT_V1.md` là nội dung đề xuất trong file AI, trừ khi có quyết định người thật riêng ghi nhận.
- Gói review GitHub/nhánh/PR được ghi trong PROJECT_CONTEXT là trạng thái tại thời điểm hồ sơ được lập; xác minh trạng thái remote mới trước khi báo cho thầy hoặc reviewer.

## Nguyên tắc cho AI tiếp quản

Đọc source, raw log, manifest và version trước khi kết luận. Phân biệt điều tự kiểm, điều chỉ do thành viên báo cáo và điều do người review xác nhận. Không sửa lịch sử để làm kết quả đẹp hơn, không đưa output hệ thống vào gói annotator trước khi người lập nhãn ghi nhận định độc lập, không tự nâng `pending_review` thành `accepted`. Mọi thay đổi mới cần có mục tiêu, input/output, lệnh tái lập, kiểm tra thật, giới hạn và hồ sơ provenance.
