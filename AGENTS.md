# AGENTS.md — Quy tắc Bắt buộc cho Mọi AI Agent và Phiên Làm Việc

Tài liệu này là quy ước kỷ luật cao nhất áp dụng cho mọi AI agent (Antigravity, Codex, Claude, v.v.) và mọi phiên làm việc trên repository `code-graphrag-microservices`. Mọi hành vi vi phạm các quy tắc dưới đây đều bị coi là kết quả không hợp lệ.

## 0. Thứ tự tài liệu chuẩn bắt buộc đọc khi bắt đầu phiên làm việc
1. `AGENTS.md` (quy tắc kỷ luật bắt buộc — file này).
2. `docs/THUYET_MINH_MOI_NHAT.md` (chuẩn cao nhất về mục tiêu, phạm vi, phương pháp và sản phẩm nghiệm thu theo bản thuyết minh giảng viên hướng dẫn đã chỉnh sửa).
3. `docs/KE_HOACH_THUC_HIEN.md` (lộ trình triển khai 4 tuần / 12 mốc M1–M12 đã được phê duyệt).
4. `PROJECT_CONTEXT.md` và `data/MANIFEST.md` (lịch sử quyết định, provenance commit SHA và quy tắc độc lập benchmark).

## 1. Tính trung thực khoa học & Cấm tuyệt đối dữ liệu giả (Zero-Mock Policy)
- **TUYỆT ĐỐI KHÔNG dùng dữ liệu giả (`mock`, `stub`, `hardcode`, hằng số gán sẵn, hay phản hồi LLM giả lập)** trong pipeline thực nghiệm chính (`src/`, `pipeline/`, `evaluation/`, `scripts/`) hoặc trong bất kỳ bảng biểu, báo cáo, bản thảo bài báo nào.
- Dữ liệu giả lập/tổng hợp (synthetic fixtures) **chỉ** được phép nằm trong các file kiểm thử đơn vị (`*.test.mjs`, `test_*.py`) để kiểm tra logic hàm, và tuyệt đối không bao giờ được xuất ra hoặc trích dẫn như kết quả thực nghiệm.
- Mọi con số đưa vào báo cáo hoặc bản thảo bài báo (Precision, Recall, F1, Ragas, số node/cạnh, độ trễ, số token, p-value) bắt buộc phải truy vết ngược được 1-1 tới file kết quả thực tế trong `handoff-out/` kèm mã kiểm chứng.

## 2. Bảo vệ tính toàn vẹn của Kiểm thử & Tiêu chí Đánh giá
- **TUYỆT ĐỐI KHÔNG tự ý sửa bài test, xóa assertion, thêm cờ `skip`, nới lỏng validator, hay hạ tiêu chí đánh giá (scorer/schema)** chỉ để làm "xanh" kết quả chạy hoặc làm đẹp điểm số của mô hình đề xuất.
- Nếu bài test hoặc bộ kiểm tra (checker) báo đỏ: phải tìm đúng nguyên nhân gốc trong mã nguồn/dữ liệu, sửa đúng bản chất kỹ thuật, hoặc báo cáo trung thực giới hạn/lỗi cho người chủ trì (Huy).

## 3. Cấm che giấu lỗi & Cấm bàn giao mã nguồn dở dang
- **KHÔNG bỏ qua lỗi bằng `try/catch` hoặc `try/except` im lặng** (trả về mảng rỗng, `null`, hoặc giá trị mặc định để nuốt lỗi). Khi gặp lỗi phân giải tĩnh, lỗi Docker, lỗi mạng hoặc lỗi JSON schema từ LLM, phải ghi nhận tường minh vào log/trường `unresolved` hoặc `failed_attempts` và trả mã thoát (exit code) đúng quy định.
- **KHÔNG để lại `TODO`, `FIXME`, `pass`, `NotImplementedError` hoặc hàm rỗng** trong các module được báo cáo là đã hoàn thành.

## 4. Độc lập tuyệt đối giữa Ground Truth và Hệ thống Đánh giá
- Không bao giờ dùng đầu ra của parser, đồ thị Neo4j, bộ truy xuất ChromaDB hay dự đoán của LLM làm nhãn chuẩn (Ground Truth) hoặc dùng kết quả dự đoán để quay lại chỉnh sửa nhãn/tập thực thể (`universe`) của Benchmark.
- Bộ nhãn kiểm thử (`benchmark/`) phải được khóa mã băm SHA-256 trước khi chạy chấm điểm chính thức trên tập Held-out Evaluation.
- Context đưa vào mô hình dự đoán chỉ được phép chứa mã nguồn/cấu hình baseline đã ghim SHA và bản thay đổi đề xuất (`patch`/mô tả thay đổi); tuyệt đối không rò rỉ nhãn, ghi chú của reviewer, hay mã nguồn đã sửa hoàn chỉnh phía consumer vào prompt.

## 5. Bất biến Bằng chứng Thực nghiệm (`handoff-out/`)
- **Mọi lượt chạy thực nghiệm, build đồ thị, truy xuất, gọi LLM hoặc chấm điểm mới BẮT BUỘC phải ghi vào một thư mục run riêng biệt** có định danh duy nhất (`<YYYYMMDDTHHMMSSZ>-<short_uuid>`) bên trong `handoff-out/` kèm danh sách mã băm `checksums.sha256` và thông tin provenance (`git rev-parse HEAD`, `git status`, tham số cấu hình).
- **TUYỆT ĐỐI KHÔNG ghi đè, chỉnh sửa tay hoặc xóa bất kỳ thư mục bằng chứng cũ nào** trong `handoff-out/` hay `evidence/` (kể cả các lượt chạy bị lỗi như HTTP 503 — các lượt lỗi vẫn là hồ sơ lịch sử cần bảo toàn).

## 6. Điều kiện Tuyên bố Hoàn thành Nhiệm vụ (Verification-First Completion)
- **Chỉ được tuyên bố hoàn thành một nhiệm vụ khi đã trực tiếp chạy lệnh kiểm chứng thật trên môi trường thực tế** (unit test + lệnh chạy module/checker thực tế) và **trích dẫn nguyên văn lệnh đã chạy, exit code, đường dẫn artifact sinh ra và kết quả đầu ra**.
- Không bao giờ suy diễn "code viết đúng logic nghĩa là đã chạy đạt" khi chưa thực thi lệnh kiểm chứng.

## 7. An toàn Git, Dữ liệu & Bảo mật API Key
- Không tự ý chạy `git reset --hard`, `git checkout -- .`, `git clean -fd`, `git push --force` hoặc xóa các file chưa theo dõi (untracked) khi chưa có chỉ thị rõ ràng của người dùng.
- Không bao giờ ghi cứng (hardcode), in ra stdout/stderr, hoặc lưu API key / thông tin xác thực vào bất kỳ file mã nguồn, kịch bản cấu hình, log hay gói bằng chứng nào trong repository.
- Tài liệu chuẩn cao nhất về mục tiêu và phạm vi đề tài là bản thuyết minh mới nhất đã được giảng viên hướng dẫn chỉnh sửa (`docs/Thuyết minh NCKH GraphRAG (thầy sửa).docx` / `docs/THUYET_MINH_MOI_NHAT.md`).
