# PetClinic — màn hình chạy kiểm kỹ thuật

Một màn hình cho P02/P03: xem source/patch, chạy mới parser → hai Neo4j → retrieval 1/2/3 hop → bảy context previews. Phân biệt bằng chứng đã lưu với kết quả lượt chạy mới. **Chưa gọi LLM, sinh prediction CIA hoặc chấm điểm.**

Đây là output phương pháp cho nhóm phát triển sau checkpoint D20. Reviewer dùng gói source-first riêng trước khi xem màn hình này. Giữ nguyên nhãn, scope, receipt và các artifacts cũ; không áp hợp đồng output nháp.

## Mở màn hình

Từ gốc repository, với Node.js 24+:

```powershell
node demo/petclinic-workbench/server.mjs --allow-run
```

Mở **http://127.0.0.1:8790**. Nếu port đang dùng, thêm `--port 8791`. Bỏ `--allow-run` để chỉ xem bằng chứng đã công bố, không cần Docker. Server chỉ lắng nghe loopback; không tự mở trình duyệt hoặc nhận đường dẫn/lệnh tùy ý từ web.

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
