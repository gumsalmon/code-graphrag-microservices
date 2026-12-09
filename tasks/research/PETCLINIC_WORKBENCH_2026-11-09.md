# Màn hình tích hợp kỹ thuật PetClinic — 09/11/2026

Đã nối màn hình local với chuỗi thực thi mới source → parser → hai Neo4j mới → truy xuất 1/2/3 hop → context cho P02/P03. Có chế độ chỉ xem evidence 05/11 và chế độ chạy mới; kết quả/phase/lỗi/provenance được phân biệt. Đây là tiến bộ đến context, chưa phải full GraphRAG/Vector RAG + LLM hoặc dự đoán CIA.

[Hướng dẫn mở/chạy](../../demo/petclinic-workbench/README.md) · [status máy đọc được](../PETCLINIC_WORKBENCH_STATUS_2026-11-09.json) · [self-report đã nhắn thầy](../DELIVERY_REPORTED_2026-11-09.md).

## Kết quả thực tế

| Ca | Run được kiểm | Native Methods / DB nodes / relationships mỗi snapshot | Reverse candidates 1/2/3 hop |
|---|---|---|---|
| P02 | `20261109t104501072z-3735a51e` | 9 / 18 / 18 | 1 / 2 / 2 |
| P03, bấm chạy qua browser | `20261109t104848428z-d8e2d024` | 35 / 48 / 49 | 1 / 2 / 2 |

P03 initial CLI run `20261109t104032065z-11fb1c33` giữ riêng cùng code/evidence trước bổ sung wrapper kiểm DB trống cho P02. Tổng ba lượt chạy thật/sáu DB mới trên **hai ca development**, không phải ba scenario độc lập. Đầu vào, hai parser profile riêng và importer giữ đúng pin đã kiểm. Không sửa parser, universe, source, HTTP raw hoặc nhãn.

Mỗi run có manifest, code/input copies, command/exit/stdout/stderr, graph/Cypher, DB dumps/full properties, direct-versus-Cypher parity, idempotence, retrieval/source chunks, bảy contexts, preservation và cleanup. Checker độc lập chỉ đọc, kiểm lại source/code/receipt/manifest/witness/chunks/context, DB trống và network/mount scope; không chạy phương pháp để làm oracle nhãn.

## Kiểm đã chạy

- 12/12 tests mới đạt: binding, tamper, witnesses, context, HTTP host/origin/token/body allowlist, giới hạn một job, phân biệt failure/success và cleanup ownership.
- Hồi quy Node toàn bộ: 549/549, 0 fail/skip, gồm 12 tests mới; chạy dưới Windows profile thật để test DPAPI với chuỗi tổng hợp, không đọc key thật.
- 12/12 tests mới cũng đạt trên Git archive của `7027268` cộng byte code mới, ở thư mục sâu và không sao chép `handoff-out` local. Đây là mô phỏng workspace mới trên cùng máy, chưa thử máy vật lý khác hoặc tái chạy runtime trên máy đó.
- Browser QA chín checks: P02/P03, source/graph, mutated không đổi prediction context, download/provenance, lỗi HTTP tổng hợp, bấm P03 thật, desktop/mobile và không page errors/external HTTP. Ảnh đã được AI điều phối xem. Lỗi HTTP tổng hợp không là runtime PetClinic hoặc nhãn; test Host ban đầu dùng fetch bị client bỏ header, chuyển sang raw HTTP để kiểm server guard thực.
- Hai bản sao tổng hợp có file thừa/graph đổi byte bị checker từ chối. Bản sao lỗi giữ riêng, không coi là run khoa học.
- 1.094 payload bindings của bộ công bố trước, R1 ZIP/verifier và bốn native/context manifests vẫn đúng. Không sửa gói đã gửi review.

Browser evidence: `handoff-out/petclinic-workbench-browser/20261109T104847154Z-0471235b`, manifest `1679ef3c37c056a3b5b01610007e8fbef8d8494190742336ac76238467a238c4`. Audit cuối/checks/code snapshot nằm tại `handoff-out/petclinic-workbench-qa-20261109`; status ghi hash sau khi seal.

## Phạm vi và phần tiếp theo

Python chỉ mount source/code/probe/input read-only và output thuộc run; network extraction none, graph internal, DB không public port/project volume. Dùng image cache đã pin và `--pull never`; không key, embedding/model hoặc download mới. Backend chỉ nhận case P02/P03, không nhận đường dẫn/lệnh tùy ý. Gói R1 trên GitHub và R2 giữ riêng không đổi; mới là code local, chưa stage/commit/push.

Nhãn vẫn pending_review, reviewer identity/notes/checkpoint/decision mới chưa có. Source-first review và full LLM/Method–API–Service prediction/thiết kế đánh giá/token/test lock/scoring giữ các bước riêng. Reachability không là behavioral impact/repair; missing/unknown không negative. P03 vẫn thiếu record accessor rõ ràng, nested IDs/serialization/dataflow và breaker ngoài mẫu hỗ trợ còn giới hạn. Không vì demo chạy được mà mở P04 hoặc kết luận GraphRAG tốt hơn baseline.

Không giao Phát/Hiển làm lại phần đã xong. Phần tiếp có thể chuẩn bị offline là kiểm cấu hình/context và hợp đồng dự đoán để trình thống nhất; gọi model, áp hợp đồng nháp, chấm điểm hoặc công bố bản mới cần đúng phạm vi cho phép. Màn hình này là output phương pháp, không gửi vào luồng annotator/reviewer trước nhận định độc lập.
