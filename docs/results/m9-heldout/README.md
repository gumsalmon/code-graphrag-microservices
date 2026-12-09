# Tổng hợp Kết quả Thực nghiệm Held-out (14 ca `test`, Mốc M8 – M9)

Thư mục này chứa bản sao nguyên byte (đối chiếu bằng [`checksums.sha256`](checksums.sha256)) từ gói kết quả đã kiểm toán `handoff-out/paper-artifacts/20261209T043752988Z-5cdcfa2b/` (nguồn chạy thật trên `gemini-3.5-flash-lite`, `temperature = 0`, truy vấn ChromaDB 100% phía provider, khóa benchmark `d7f04368...`).

- **Báo cáo tiến độ gọn gửi thầy:** [`docs/BAO_CAO_TIEN_DO_GUI_THAY.md`](../../BAO_CAO_TIEN_DO_GUI_THAY.md)
- **Phiếu rà soát chéo 18 kịch bản:** [`docs/CHECKLIST_RA_SOAT_BENCHMARK_V1.md`](../../CHECKLIST_RA_SOAT_BENCHMARK_V1.md)
- **Phân tích lỗi chi tiết từng ca:** [`error_analysis_report.md`](error_analysis_report.md)

---

## 1. Bốn biểu đồ chính

### Hình 1: F1 ở 3 cấp (`Method`, `API`, `Service`) và khả năng tránh báo động giả (`Containment Specificity`)
![Hình 1 - So sánh F1 đa cấp và Containment Specificity](fig1_multilevel_f1_and_containment.png)

### Hình 2: Độ phủ (`Method Micro Recall`) theo độ sâu 1-hop, 2-hop, 3-hop
![Hình 2 - Suy giảm Recall theo Hop](fig2_hop_recall_decay.png)

### Hình 3: Thử nghiệm bỏ từng thành phần (Độ sâu, Hợp đồng API/Proto, Tìm seed bằng ngữ nghĩa)
![Hình 3 - 3 trục Ablation](fig3_ablation_3axes.png)

### Hình 4: Kết quả theo từng hệ thống (PetClinic vs. Online Boutique) và chỉ số Ragas 0.4.4
![Hình 4 - Theo hệ thống và Ragas](fig4_system_and_ragas.png)

---

## 2. Năm bảng số liệu (CSV & LaTeX)

| STT | Nội dung | File CSV (xem trực tiếp trên GitHub) | File LaTeX |
| :---: | --- | --- | --- |
| 1 | Thống kê đồ thị Neo4j 2 hệ thống & thời gian lập chỉ mục | [`table1_system_graphs.csv`](table1_system_graphs.csv) | [`table1_system_graphs.tex`](table1_system_graphs.tex) |
| 2 | So sánh chính `B1` vs `B4` vs `B5` (tổng 14 ca + theo hệ thống) | [`table2_main_comparison.csv`](table2_main_comparison.csv) | [`table2_main_comparison.tex`](table2_main_comparison.tex) |
| 3 | 3 trục Ablation & kiểm định hoán vị ghép cặp (`16.384` hoán vị) | [`table3_ablation_and_significance.csv`](table3_ablation_and_significance.csv) | [`table3_ablation_and_significance.tex`](table3_ablation_and_significance.tex) |
| 4 | Chỉ số Ragas 0.4.4, số token & độ trễ thực tế (`Median` / `Mean`) | [`table4_ragas_and_efficiency.csv`](table4_ragas_and_efficiency.csv) | [`table4_ragas_and_efficiency.tex`](table4_ragas_and_efficiency.tex) |
| 5 | Phân rã theo 4 nhóm thay đổi mã nguồn | [`table5_by_category.csv`](table5_by_category.csv) | [`table5_by_category.tex`](table5_by_category.tex) |
