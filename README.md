# Code GraphRAG — phân tích tác động thay đổi trong microservices

## Xem nhanh Tiến độ & Kết quả Thực nghiệm M1–M9

- **[Báo cáo tiến độ gửi giảng viên hướng dẫn (ngắn gọn, kèm biểu đồ)](docs/BAO_CAO_TIEN_DO_GUI_THAY.md)**
- **[Tổng hợp 5 bảng số liệu (CSV/LaTeX), 4 biểu đồ & Phân tích lỗi M8–M9](docs/results/m9-heldout/README.md)**
- **[Giao diện Web Demo trực quan (18 ca PetClinic + Online Boutique, so sánh B1/B4/B5, kèm ảnh chụp màn hình)](demo/petclinic-workbench/README.md)** — chạy cục bộ 1 lệnh: `node demo/petclinic-workbench/server.mjs`
- **[Bộ Benchmark v1.0 — 18 kịch bản (PetClinic REST + Online Boutique gRPC)](benchmark/v1/PROTOCOL.md)**
- **[Kế hoạch triển khai 4 tuần (M1–M12)](docs/KE_HOACH_THUC_HIEN.md)** · **[Quy tắc kỷ luật thực nghiệm (`AGENTS.md`)](AGENTS.md)**

## Bản đồ thư mục chính

| Thư mục | Nội dung |
| --- | --- |
| `docs/` | Thuyết minh mới nhất, báo cáo tiến độ, kế hoạch M1–M12 và gói kết quả công bố [`docs/results/m9-heldout/`](docs/results/m9-heldout/README.md) |
| `benchmark/v1/` | 18 kịch bản kiểm thử đã khóa SHA-256 (`9` Spring PetClinic REST + `9` Online Boutique gRPC, gồm `4 dev + 14 test`) |
| `src/` & `pipeline/` | Bộ phân tích tĩnh AST (Java/Go/Python), nhập đồ thị Neo4j, truy xuất ChromaDB và pipeline đối chứng `B1` / `B4` / `B5` |
| `evaluation/` & `scripts/` | Bộ chấm điểm CIA 3 cấp, Ragas 0.4.4, sinh bảng/biểu đồ M9 và bộ kiểm toán số liệu tự động (`773/773`) |
| `demo/petclinic-workbench/` | Giao diện Web Demo trực quan kết quả M8–M9, 18 kịch bản 1–3 hop và phần sandbox PetClinic P02/P03 |

*(Các thư mục `evidence/`, `review/`, `implementation/`, `prototypes/`, `reasoning/`, `tasks/` được giữ nguyên làm hồ sơ lưu trữ lịch sử giai đoạn kiểm khả thi PetClinic P01–P03.)*

---

## Hồ sơ review lịch sử PetClinic P01–P03 (05/11/2026)

**[Bắt đầu review PetClinic P01–P03 tại đây](review/README.md).**

Hướng dẫn có đầy đủ source, patch, raw requests/responses/logs, mục lục đọc trực tiếp trên GitHub, ZIP tải về, checksum và mẫu hồ sơ review. Không cần cài Docker, Neo4j hoặc có API key để đọc bằng chứng.

[Phạm vi demo PetClinic](docs/PETCLINIC_DEMO_SCOPE.v1.md) · [Mã nguồn upstream, SHA và lệnh tạo checkout sạch](data/MANIFEST.md) · [Mốc lưu trữ lịch sử 05/11 (`archive/petclinic-review-20261105`)](https://github.com/gumsalmon/code-graphrag-microservices/tree/archive/petclinic-review-20261105)
