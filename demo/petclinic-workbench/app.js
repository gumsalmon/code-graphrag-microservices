/* Code GraphRAG Microservices Workbench — 100% real verified data (no mocks, no inline styles/innerHTML). */
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, className) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (className) n.className = className;
    return n;
  };

  async function request(path, options) {
    const response = await fetch(path, options);
    const data = await response.json();
    if (!response.ok) throw Error(data.error ?? 'Request failed');
    return data;
  }

  /* ========================================================================
   * TOP NAVIGATION / VIEW FOCUS SWITCHER
   * ====================================================================== */
  function initNavigation() {
    const tabs = [...document.querySelectorAll('.nav-tab')];
    const sections = {
      overview: $('sec-overview'),
      explorer: $('sec-explorer'),
      charts: $('sec-charts'),
      legacy: $('sec-legacy'),
    };
    const visibilityMap = {
      all: ['overview', 'explorer', 'charts', 'legacy'],
      explorer: ['explorer'],
      charts: ['overview', 'charts'],
      legacy: ['legacy'],
    };
    const setView = (viewName) => {
      const visible = new Set(visibilityMap[viewName] ?? visibilityMap.all);
      for (const [key, node] of Object.entries(sections)) {
        if (node) node.classList.toggle('is-hidden', !visible.has(key));
      }
      for (const btn of tabs) {
        const active = btn.dataset.view === viewName;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    for (const btn of tabs) {
      btn.addEventListener('click', () => setView(btn.dataset.view));
    }
  }

  /* ========================================================================
   * UNIFIED M8-M9 OVERVIEW, 18-CASE EXPLORER, CHARTS & TABLES
   * ====================================================================== */
  const CHART_META = {
    fig1_multilevel_f1_and_containment: {
      title: 'Hình 1 · F1 Đa cấp (Method / API / Service) & Containment Specificity',
      caption: 'So sánh B1 (Graph-Only), B4 (Vector-RAG) và B5 (Code-GraphRAG, hop=3) trên 14 ca held-out. B5 dẫn đầu cấp Method (0.901) và API (0.917) đồng thời giữ Containment Specificity 0.923 (so với B1 0.000).',
    },
    fig2_hop_recall_decay: {
      title: 'Hình 2 · Suy giảm Recall theo Độ sâu Lan truyền (1-Hop → 3-Hop)',
      caption: 'Vector-RAG (B4) rơi thẳng từ 0.875 (1-hop) xuống 0.389 (2-hop) và 0.000 (3-hop), trong khi Code-GraphRAG (B5) duy trì 0.854 / 0.778 / 0.944 nhờ đồ thị tĩnh Neo4j.',
    },
    fig3_ablation_3axes: {
      title: 'Hình 3 · Phân tích Ablation 3 Trục (Độ sâu · Biểu diễn · Định vị Seed)',
      caption: 'Mở rộng độ sâu hop 1→2→3 tăng F1 từ 0.489→0.786→0.901 (p=0.0254). Bản đầy đủ vượt Topology-Only (+0.142) và giữ vững 0.885 khi chạy end-to-end Semantic-Seed (12/14).',
    },
    fig4_system_and_ragas: {
      title: 'Hình 4 · So sánh theo Hệ thống (REST vs gRPC) & Chất lượng Ngữ cảnh Ragas',
      caption: 'Khoảng cách giữa B5 và B4 nới rộng mạnh trên Online Boutique gRPC đa ngôn ngữ (0.891 vs 0.574). Ragas LLM-Judge xác nhận Faithfulness 0.965 và Context Precision 0.843.',
    },
  };

  const TABLE_DEFS = [
    { key: 'table1_system_graphs', label: 'Bảng 1 · Đồ thị 2 hệ thống', caption: 'Thống kê đồ thị phụ thuộc Neo4j xây dựng tĩnh hoàn toàn bằng AST/Regex/Protobuf (0 token LLM, 0 lỗi dòng mã nguồn).' },
    { key: 'table2_main_comparison', label: 'Bảng 2 · So sánh chính B1/B4/B5', caption: 'Kết quả chính trên tập Held-out Test (n=14; R=3 lượt lặp cho B4 và B5), phân tách theo toàn tập, Spring PetClinic (REST) và Online Boutique (gRPC).' },
    { key: 'table3_ablation_and_significance', label: 'Bảng 3 · Ablation & p-value', caption: 'Kiểm định Permutation Test chính xác 2 phía (2^14 = 16.384 phép đổi dấu) cho 3 trục Ablation: Độ sâu Hop, Biểu diễn Ngữ cảnh, và Semantic-Seed.' },
    { key: 'table4_ragas_and_efficiency', label: 'Bảng 4 · Ragas & Hiệu năng', caption: 'Độ trung thực & độ chính xác ngữ cảnh (Ragas 0.4.4 LLM-Judge + IR Average Precision), token trung bình và độ trễ Median/Mean thực tế.' },
    { key: 'table5_by_category', label: 'Bảng 5 · Theo nhóm thay đổi', caption: 'Hiệu năng phân rã theo 4 nhóm kịch bản: breaking_input, breaking_response_schema, behavioral_fallback và non_breaking_negative.' },
    { key: '__error_analysis', label: 'Phân tích lỗi & Valid-Only F1', caption: 'Kiểm toán trung thực 26/154 lượt gọi LLM bị bộ kiểm tra nghiêm ngặt validator.mjs từ chối (0 lỗi hạ tầng mạng/API) và đối chiếu Strict vs Valid-Only F1.' },
    { key: '__semantic_seed', label: 'Định vị Semantic-Seed (12/14)', caption: 'Kết quả định vị tự động hàm nguồn (seed) bằng truy vấn ngữ nghĩa chỉ từ phía provider (không dùng nhãn hay gợi ý consumer).' },
  ];

  function tableLookup(table, predicate) {
    if (!table?.headers || !table?.rows) return null;
    const h = table.headers;
    for (const row of table.rows) {
      const obj = {};
      h.forEach((col, i) => { obj[col] = row[i]; });
      if (predicate(obj)) return obj;
    }
    return null;
  }

  function serviceOf(entityId) {
    if (!entityId) return '';
    if (entityId.includes('::')) return entityId.split('::')[0];
    return entityId;
  }

  function shortEntityName(entityId) {
    if (!entityId) return '';
    if (!entityId.includes('::')) return entityId;
    const parts = entityId.split('::');
    const rest = parts.slice(1).join('::');
    if (rest.startsWith('REST::') || rest.startsWith('GRPC::')) {
      return rest.replace(/^REST::/, 'REST ').replace(/^GRPC::/, 'gRPC ');
    }
    const hashIdx = rest.indexOf('#');
    if (hashIdx >= 0) {
      const clsPart = rest.slice(0, hashIdx).split('.').at(-1);
      const methodPart = rest.slice(hashIdx + 1);
      return clsPart + '#' + methodPart;
    }
    return rest.split('.').slice(-2).join('.');
  }

  function compactNodeName(entityId) {
    const short = shortEntityName(entityId);
    const paren = short.indexOf('(');
    if (paren > 0 && short.length - paren > 4) {
      return short.slice(0, paren) + '(…)';
    }
    return short;
  }

  function serviceClass(svc) {
    const clean = (svc || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
    return clean ? 'svc-' + clean : '';
  }

  function formatF1(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return Number(v).toFixed(3);
  }

  function formatMs(ms) {
    if (ms === null || ms === undefined) return '—';
    return (Number(ms) / 1000).toFixed(2) + 's';
  }

  function initUnifiedWorkbench() {
    let overview = null;
    let currentCase = null;
    let selectedNodeId = null;
    let activeViewerTab = 'patch';
    let activeLevel = 'method';
    let activeTableKey = 'table2_main_comparison';

    const showOverviewError = (msg) => {
      const box = $('u-overview-error');
      box.textContent = msg;
      box.classList.remove('is-hidden');
    };

    function renderOverview() {
      const provPill = $('u-provenance-pill');
      const m9Id = overview.m9_run_id ?? 'N/A';
      provPill.textContent = 'M9 ' + m9Id.slice(0, 15) + ' · ' + (overview.local_handoff_available ? 'Dữ liệu cục bộ đầy đủ' : 'Chế độ gói công bố');

      const m9Badge = $('u-m9-badge');
      if (m9Badge) m9Badge.textContent = 'Run ID: ' + m9Id + ' · Lock: ' + (overview.benchmark_locked_files ?? 0) + ' files';

      // Hero metadata panel
      const meta = $('u-hero-meta');
      meta.replaceChildren();
      const tel = overview.campaign_telemetry;
      const metaRows = [
        ['Benchmark Lock', (overview.benchmark_locked_files ?? 0) + ' tệp SHA-256'],
        ['Kịch bản', overview.cases.length + ' ca (14 test + 4 dev)'],
        ['Mô hình M8', 'gemini-3.5-flash-lite (T=0)'],
        ['Tổng gọi LLM', tel ? (tel.total_llm_calls + ' gọi · ' + tel.failed_infrastructure_calls + ' lỗi API') : 'Chế độ gói công bố M9'],
        ['Tổng Token M8', tel ? Number(tel.total_tokens).toLocaleString('vi-VN') + ' tok' : '— (cần handoff-out cục bộ)'],
        ['M9 Run ID', m9Id],
      ];
      for (const [k, v] of metaRows) {
        const line = el('div', undefined, 'u-meta-line');
        line.append(el('span', k), el('strong', v));
        meta.append(line);
      }

      // Dynamic KPI Cards (100% parsed from verified M9 CSVs & JSON — zero hardcoded numbers!)
      const t1 = overview.tables.table1_system_graphs;
      const t2 = overview.tables.table2_main_comparison;
      const t3 = overview.tables.table3_ablation_and_significance;
      const t4 = overview.tables.table4_ragas_and_efficiency;
      const b1All = tableLookup(t2, (r) => r.Scope === 'All (n=14)' && r.Method.startsWith('B1:'));
      const b4All = tableLookup(t2, (r) => r.Scope === 'All (n=14)' && r.Method.startsWith('B4:'));
      const b5All = tableLookup(t2, (r) => r.Scope === 'All (n=14)' && r.Method.startsWith('B5:'));
      const b5Sem = tableLookup(t3, (r) => r.Configuration.includes('Semantic-Seed') && r.Configuration.startsWith('B5:'));
      const b4Ragas = tableLookup(t4, (r) => r.Configuration.startsWith('B4: Vector-RAG (Known'));
      const b5Ragas = tableLookup(t4, (r) => r.Configuration.startsWith('B5: Code-GraphRAG (Known, hop=3'));
      const pcRow = tableLookup(t1, (r) => r.System.includes('PetClinic'));
      const obRow = tableLookup(t1, (r) => r.System.includes('Boutique'));
      const validOnlyB5 = overview.error_analysis?.conditional_valid_only_by_config?.['B5_code_graphrag__seed-known__hop-3'];
      const semSeed = overview.error_analysis?.semantic_seed_localization;

      const kpiDefs = [
        {
          accent: 'kpi-accent-teal',
          label: 'Method Micro F1 (B5 Code-GraphRAG)',
          value: b5All?.['Method Micro F1'] ?? '—',
          delta: b4All && b5All ? ('+' + (Number(b5All['Method Micro F1']) - Number(b4All['Method Micro F1'])).toFixed(3) + ' so với B4 Vector-RAG (' + b4All['Method Micro F1'] + ')') : '',
          sub: 'API Micro F1: ' + (b5All?.['API Micro F1'] ?? '—') + ' · B1 Graph-Only: ' + (b1All?.['Method Micro F1'] ?? '—') + (validOnlyB5 ? ' · Valid-Only F1: ' + Number(validOnlyB5.valid_only_method_micro_f1).toFixed(3) : ''),
        },
        {
          accent: 'kpi-accent-blue',
          label: 'Recall Đa bước tại Hop-3 (3-Hop)',
          value: b5All?.['Hop-3 Rec'] ?? '—',
          delta: 'B4 Vector-RAG rơi xuống ' + (b4All?.['Hop-3 Rec'] ?? '—') + ' ở 3-hop',
          sub: 'B5 theo độ sâu: Hop-1 ' + (b5All?.['Hop-1 Rec'] ?? '—') + ' · Hop-2 ' + (b5All?.['Hop-2 Rec'] ?? '—') + ' · Hop-3 ' + (b5All?.['Hop-3 Rec'] ?? '—'),
        },
        {
          accent: 'kpi-accent-teal',
          label: 'Containment Specificity (Chống báo giả)',
          value: b5All?.['Containment Spec.'] ?? '—',
          delta: 'B1 Graph-Only chỉ đạt ' + (b1All?.['Containment Spec.'] ?? '—') + ' (mọi ca không phá vỡ đều FP)',
          sub: 'Phân biệt chính xác thay đổi có ảnh hưởng và thay đổi tương thích ngược / có fallback an toàn.',
        },
        {
          accent: 'kpi-accent-blue',
          label: 'Ragas LLM Faithfulness & CtxPrecision',
          value: (b5Ragas?.['Ragas LLM Faith.'] ?? '—') + ' / ' + (b5Ragas?.['Ragas LLM CtxPrec'] ?? '—'),
          delta: 'B4 Vector-RAG: ' + (b4Ragas?.['Ragas LLM Faith.'] ?? '—') + ' / ' + (b4Ragas?.['Ragas LLM CtxPrec'] ?? '—'),
          sub: 'IR Context Precision (AP): B5 ' + (b5Ragas?.['IR CtxPrec (AP)'] ?? '—') + ' vs B4 ' + (b4Ragas?.['IR CtxPrec (AP)'] ?? '—') + ' · Median Lat: ' + (b5Ragas?.['Median Lat (s)'] ?? '—') + 's',
        },
        {
          accent: 'kpi-accent-amber',
          label: 'Đồ thị Tĩnh Neo4j (2 Hệ thống)',
          value: pcRow && obRow ? (Number(pcRow['Total Nodes']) + Number(obRow['Total Nodes'])) + ' Nodes' : '—',
          delta: pcRow && obRow ? (Number(pcRow['Total Edges']) + Number(obRow['Total Edges'])) + ' Edges · 0 Token LLM build' : '',
          sub: pcRow && obRow ? ('PetClinic: ' + pcRow['Total Nodes'] + 'N/' + pcRow['Total Edges'] + 'E · Online Boutique: ' + obRow['Total Nodes'] + 'N/' + obRow['Total Edges'] + 'E · 0 Span Errors') : '',
        },
        {
          accent: 'kpi-accent-amber',
          label: 'Định vị Seed Ngữ nghĩa (End-to-End)',
          value: semSeed ? (semSeed.exact_matches + '/' + semSeed.total_cases + ' (' + (semSeed.accuracy * 100).toFixed(1) + '%)') : '—',
          delta: tel ? (tel.passed_validation_calls + '/' + tel.total_llm_calls + ' lượt hợp lệ nghiêm ngặt · ' + tel.failed_infrastructure_calls + ' lỗi hạ tầng') : ('Lỗi validator: ' + (overview.error_analysis?.total_validation_failures ?? '—')),
          sub: 'Truy vấn chỉ từ phía provider (không dùng nhãn/consumer hint); B5 semantic giữ Method Micro F1 = ' + (b5Sem?.['Method Micro F1'] ?? '—') + '.',
        },
      ];

      const kpiWrap = $('u-kpis');
      kpiWrap.replaceChildren();
      for (const k of kpiDefs) {
        const card = el('article', undefined, 'kpi-card ' + k.accent);
        card.append(
          el('span', k.label, 'kpi-label'),
          el('strong', k.value, 'kpi-value'),
          el('span', k.delta, 'kpi-delta'),
          el('span', k.sub, 'kpi-sub'),
        );
        kpiWrap.append(card);
      }

      renderCharts();
      renderTableTabs();
      renderActiveTable();
      populateCaseFilterAndLoad();
    }

    function renderCharts() {
      const wrap = $('u-charts');
      wrap.replaceChildren();
      const dialog = $('u-lightbox');
      const lbTitle = $('u-lightbox-title');
      const lbImg = $('u-lightbox-img');
      const lbCap = $('u-lightbox-caption');
      $('u-lightbox-close').onclick = () => dialog.close();
      dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

      for (const chart of overview.charts ?? []) {
        if (!chart.exists) continue;
        const meta = CHART_META[chart.id] ?? { title: chart.filename, caption: '' };
        const card = el('article', undefined, 'chart-card');
        const head = el('div', undefined, 'chart-card-head');
        head.append(el('h3', meta.title));
        const zoomBtn = el('button', 'Phóng to', 'mini-btn');
        zoomBtn.type = 'button';

        const imgBtn = el('button', undefined, 'chart-img-btn');
        imgBtn.type = 'button';
        const img = el('img');
        img.src = chart.url;
        img.alt = meta.title;
        img.loading = 'lazy';
        imgBtn.append(img);

        const openLightbox = () => {
          lbTitle.textContent = meta.title;
          lbImg.src = chart.url;
          lbCap.textContent = meta.caption;
          dialog.showModal();
        };
        zoomBtn.onclick = openLightbox;
        imgBtn.onclick = openLightbox;

        head.append(zoomBtn);
        card.append(head, imgBtn, el('p', meta.caption, 'chart-caption'));
        wrap.append(card);
      }
    }

    function renderTableTabs() {
      const tabsWrap = $('u-table-tabs');
      tabsWrap.replaceChildren();
      for (const def of TABLE_DEFS) {
        const btn = el('button', def.label, 'seg-btn' + (def.key === activeTableKey ? ' is-active' : ''));
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(def.key === activeTableKey));
        btn.onclick = () => {
          activeTableKey = def.key;
          renderTableTabs();
          renderActiveTable();
        };
        tabsWrap.append(btn);
      }
    }

    function buildHtmlTable(headers, rows, highlightFn) {
      const table = el('table', undefined, 'data-table');
      const thead = el('thead');
      const trH = el('tr');
      for (const h of headers) trH.append(el('th', h));
      thead.append(trH);
      table.append(thead);

      const tbody = el('tbody');
      for (const row of rows) {
        const tr = el('tr', undefined, highlightFn?.(row) ? 'row-highlight' : '');
        row.forEach((cell) => {
          const text = String(cell ?? '');
          const isNumeric = /^-?\d+(\.\d+)?(s|%)?$/.test(text.trim());
          const isLong = text.length > 48;
          tr.append(el('td', text, isNumeric ? 'num' : (isLong ? 'wrap-cell' : '')));
        });
        tbody.append(tr);
      }
      table.append(tbody);
      return table;
    }

    function renderActiveTable() {
      const def = TABLE_DEFS.find((d) => d.key === activeTableKey) ?? TABLE_DEFS[0];
      $('u-table-caption').textContent = def.caption;
      const box = $('u-table-container');
      box.replaceChildren();

      if (activeTableKey === '__error_analysis') {
        const ea = overview.error_analysis;
        if (!ea) { box.append(el('p', 'Không có dữ liệu phân tích lỗi.', 'cmp-empty')); return; }

        const headers = ['Cấu hình (Config)', 'Tổng lượt', 'Hợp lệ (Valid)', 'Strict Macro F1', 'Valid-Only Micro F1', 'Valid-Only Macro F1'];
        const rows = Object.entries(ea.conditional_valid_only_by_config ?? {}).map(([cfg, d]) => [
          cfg,
          d.total_records,
          d.valid_records + '/' + d.total_records,
          Number(d.strict_method_macro_f1).toFixed(3),
          Number(d.valid_only_method_micro_f1).toFixed(3),
          Number(d.valid_only_method_macro_f1).toFixed(3),
        ]);
        box.append(buildHtmlTable(headers, rows, (r) => r[0] === 'B5_code_graphrag__seed-known__hop-3'));

        const catTitle = el('p', 'Phân loại 26 lỗi kiểm định cấu trúc/trích dẫn (0 lỗi mạng/API):', 'cmp-section-lbl');
        const catHeaders = ['Nhóm lỗi Validator', 'Số lượt', 'Ghi chú nguyên nhân'];
        const catNotes = {
          quote_mismatch_e_patch: 'Trích dẫn không khớp nguyên văn từng dòng trong E_PATCH (thường do ghép nhiều dòng diff).',
          ungrounded_dependency_path: 'Chuỗi đường đi phụ thuộc (dependency_path) không khớp chính xác danh sách đường nhân chứng.',
          quote_mismatch_other_evidence: 'Trích dẫn mã nguồn trong khối evidence chưa khớp nguyên văn ký tự.',
          quote_mismatch_e_graph_contract: 'Trích dẫn chuỗi hợp đồng cạnh E_GRAPH_CONTRACT bị lược bớt hoặc sửa dấu.',
          empty_citations_non_abstention: 'Dự đoán có tác động nhưng để trống mảng citations[].',
          hop_path_length_mismatch: 'Giá trị logical_hops khai báo không bằng (số nút đường đi − 1).',
          other_validator_error: 'Lỗi ràng buộc lược đồ đầu ra khác.',
        };
        const catRows = Object.entries(ea.validation_failures_by_category ?? {}).map(([k, v]) => [k, v, catNotes[k] ?? '']);
        box.append(catTitle, buildHtmlTable(catHeaders, catRows));
        return;
      }

      if (activeTableKey === '__semantic_seed') {
        const sem = overview.error_analysis?.semantic_seed_localization;
        if (!sem) { box.append(el('p', 'Không có dữ liệu Semantic-Seed.', 'cmp-empty')); return; }
        const headers = ['Ca kiểm thử', 'Hệ thống', 'Khớp chính xác', 'Seed chuẩn (Known)', 'Seed ngữ nghĩa (Semantic)'];
        const rows = (sem.per_case ?? []).map((x) => [
          x.case_id,
          x.system,
          x.exact_match ? 'KHỚP' : 'LỆCH',
          shortEntityName(x.known_seed_id),
          shortEntityName(x.semantic_seed_id),
        ]);
        box.append(buildHtmlTable(headers, rows, (r) => r[2] === 'LỆCH'));
        return;
      }

      const tbl = overview.tables[activeTableKey];
      if (!tbl) { box.append(el('p', 'Không tìm thấy bảng dữ liệu.', 'cmp-empty')); return; }
      box.append(buildHtmlTable(tbl.headers, tbl.rows, (r) => r.some((cell) => String(cell).includes('B5: Code-GraphRAG (hop=3') || String(cell).includes('B5: Code-GraphRAG (3-hop') || String(cell).includes('B5: Code-GraphRAG (Known, hop=3'))));
    }

    /* ---------------- 18-CASE EXPLORER ---------------- */
    function filteredCases() {
      const sys = $('u-filter-sys').value;
      const split = $('u-filter-split').value;
      const cat = $('u-filter-cat').value;
      return (overview?.cases ?? []).filter((c) => {
        if (sys !== 'all' && c.system !== sys) return false;
        if (split !== 'all' && c.split !== split) return false;
        if (cat !== 'all' && c.change_category !== cat) return false;
        return true;
      });
    }

    function populateCaseFilterAndLoad(preferredId) {
      const list = filteredCases();
      const sel = $('u-case');
      const prev = preferredId ?? sel.value;
      sel.replaceChildren();
      if (list.length === 0) {
        const opt = el('option', 'Không có kịch bản nào khớp bộ lọc');
        opt.value = '';
        sel.append(opt);
        $('u-case-status').textContent = 'Hãy nới lỏng bộ lọc Hệ thống / Split / Loại thay đổi.';
        return;
      }
      for (const c of list) {
        const sysTag = c.system === 'online-boutique' ? 'Boutique gRPC' : 'PetClinic REST';
        const m8 = c.m8_summary;
        const scoreHint = m8 ? (' · B5 ' + Number(m8.B5?.method_f1_mean ?? 0).toFixed(2) + ' vs B4 ' + Number(m8.B4?.method_f1_mean ?? 0).toFixed(2)) : (' · ' + c.split);
        const opt = el('option', c.case_id + ' · ' + sysTag + ' · ' + c.max_structural_hop + '-hop · ' + c.change_category + scoreHint);
        opt.value = c.case_id;
        sel.append(opt);
      }
      if (list.some((c) => c.case_id === prev)) {
        sel.value = prev;
      } else if (list.some((c) => c.case_id === 'OB-07')) {
        sel.value = 'OB-07';
      } else {
        sel.value = list[0].case_id;
      }
      loadSelectedCase();
    }

    async function loadSelectedCase() {
      const caseId = $('u-case').value;
      if (!caseId) return;
      try {
        $('u-case-status').textContent = 'Đang nạp dữ liệu thật cho ' + caseId + '…';
        $('u-download-case').disabled = true;
        currentCase = await request('/api/unified/cases/' + encodeURIComponent(caseId));
        selectedNodeId = currentCase.seed_id;
        activeViewerTab = 'patch';
        $('u-download-case').disabled = false;
        const runCount = (currentCase.llm_runs ?? []).length;
        $('u-case-status').textContent = currentCase.local_runs_loaded
          ? ('Đã nạp ' + caseId + ': ' + currentCase.witness_paths.length + ' đường phụ thuộc nhân chứng · ' + Object.keys(currentCase.b1_predictions).length + ' cấu hình B1 · ' + runCount + ' lượt chạy LLM thực tế.')
          : ('Đã nạp ' + caseId + ' từ gói công bố Benchmark v1 + M9 (không có thư mục handoff-out cục bộ).');
        renderCase();
      } catch (err) {
        $('u-case-status').textContent = 'Lỗi tải kịch bản ' + caseId + ': ' + err.message;
      }
    }

    function renderCase() {
      if (!currentCase) return;
      renderCaseBanner();
      renderSeedBanner();
      renderWitnessGraph();
      renderEvidenceViewer();
      renderComparison();
    }

    function renderCaseBanner() {
      const box = $('u-case-banner');
      box.replaceChildren();
      const top = el('div', undefined, 'u-case-top');
      const sysLabel = currentCase.system === 'online-boutique' ? 'Online Boutique · gRPC (Go+Python)' : 'Spring PetClinic · REST (Java)';
      top.append(el('h3', currentCase.case_id + ' — ' + shortEntityName(currentCase.seed_id), 'u-case-title'));

      const pills = el('div', undefined, 'u-pill-row');
      pills.append(
        el('span', sysLabel, 'pill ' + (currentCase.system === 'online-boutique' ? 'pill-sys-boutique' : 'pill-sys-petclinic')),
        el('span', currentCase.split === 'test' ? 'Held-out Test (M8)' : 'Dev Calibration', 'pill ' + (currentCase.split === 'test' ? 'pill-split-test' : 'pill-split-dev')),
        el('span', currentCase.change_category, 'pill pill-cat'),
        el('span', 'Max ' + currentCase.max_structural_hop + ' hop', 'pill pill-hop'),
      );
      top.append(pills);
      box.append(top, el('p', currentCase.change_description, 'u-case-desc'));

      const gt = currentCase.ground_truth;
      const showGt = $('u-show-gt').checked;
      const facts = el('div', undefined, 'u-case-facts');
      const factItems = [
        'Seed: ' + currentCase.seed_id,
        'Baseline SHA: ' + (currentCase.baseline_commit_sha ?? '—').slice(0, 12),
      ];
      if (currentCase.prepare_info) {
        factItems.push('Token Ceiling: ' + currentCase.prepare_info.token_ceiling + ' tok · ChromaDB Chunks: ' + (currentCase.prepare_info.chunk_count ?? '—'));
      }
      if (showGt) {
        factItems.push('Nhãn chuẩn (GT): ' + gt.impacted_methods.length + ' Method · ' + gt.impacted_apis.length + ' API · ' + gt.impacted_services.length + ' Service · ' + gt.structurally_reachable_non_impacted_methods.length + ' reachable-không-tác-động');
      }
      for (const f of factItems) facts.append(el('span', f));
      box.append(facts);
    }

    function renderSeedBanner() {
      const box = $('u-seed-banner');
      const preset = $('u-preset').value;
      const semInfo = currentCase.prepare_info?.seed_results?.semantic;
      if (preset !== 'semantic' || !semInfo) {
        box.classList.add('is-hidden');
        return;
      }
      const matched = semInfo.selected_seed_id === currentCase.seed_id;
      box.classList.remove('is-hidden');
      box.classList.toggle('is-miss', !matched);
      box.replaceChildren();

      const head = el('div', undefined, 'u-pill-row');
      head.append(
        el('strong', 'Định vị Seed Ngữ nghĩa (Provider-Only Query): '),
        el('span', matched ? 'KHỚP CHÍNH XÁC (Rank #1)' : 'LỆCH SEED (Rank #' + (semInfo.localization_diagnostics?.reference_rank ?? '?') + ')', 'pill ' + (matched ? 'pill-valid' : 'pill-invalid')),
      );
      const grid = el('div', undefined, 'u-seed-grid');
      const knownBox = el('div', undefined, 'u-seed-box');
      knownBox.append(el('strong', 'Known Seed (chuẩn)'), el('div', currentCase.seed_id, 'mono'));
      const semBox = el('div', undefined, 'u-seed-box');
      semBox.append(el('strong', 'Semantic Seed truy xuất được'), el('div', semInfo.selected_seed_id, 'mono'));
      grid.append(knownBox, semBox);
      box.append(head, el('p', 'Truy vấn ngữ nghĩa: “' + (semInfo.change_intent_query ?? '') + '”', 'hint'), grid);
    }

    function renderWitnessGraph() {
      const wrap = $('u-graph');
      wrap.replaceChildren();
      const paths = currentCase.witness_paths ?? [];
      const gtSet = new Set(currentCase.ground_truth?.impacted_methods ?? []);
      const nonImpSet = new Set(currentCase.ground_truth?.structurally_reachable_non_impacted_methods ?? []);
      const showGt = $('u-show-gt').checked;

      // Deduplicate prefix sub-paths so longest witness chains are presented clearly
      const displayPaths = paths.filter((p) => !paths.some((q) => q.length > p.length && q.slice(-p.length).every((id, idx) => id === p[idx])));
      const allUnique = new Set();
      paths.forEach((p) => p.forEach((id) => allUnique.add(id)));
      $('u-graph-meta').textContent = paths.length + ' đường · ' + allUnique.size + ' nút';

      const rowsToRender = displayPaths.length ? displayPaths : [[currentCase.seed_id]];
      for (const chain of rowsToRender) {
        const row = el('div', undefined, 'u-witness-row');
        chain.forEach((id, idx) => {
          if (idx > 0) row.append(el('span', '→', 'arrow'));
          const hop = chain.length - 1 - idx;
          const svc = serviceOf(id);
          const isSeed = id === currentCase.seed_id;
          const isSel = id === selectedNodeId;
          const btn = el('button', undefined, 'u-node ' + serviceClass(svc) + (isSeed ? ' is-seed' : '') + (isSel ? ' is-selected' : ''));
          btn.type = 'button';
          btn.title = id;
          btn.append(el('strong', compactNodeName(id)));

          const meta = el('div', undefined, 'u-node-meta');
          meta.append(el('small', svc + ' · ' + (isSeed ? 'seed' : hop + ' hop')));
          if (showGt && !isSeed) {
            if (gtSet.has(id)) meta.append(el('span', 'GT Impacted', 'u-node-tag gt-yes'));
            else if (nonImpSet.has(id)) meta.append(el('span', 'Reachable (Safe)', 'u-node-tag gt-no'));
          }
          btn.append(meta);
          btn.onclick = () => {
            selectedNodeId = id;
            activeViewerTab = 'snippet';
            renderWitnessGraph();
            renderEvidenceViewer();
          };
          row.append(btn);
        });
        wrap.append(row);
      }
    }

    function renderDiffLines(container, patchText) {
      container.replaceChildren();
      container.classList.remove('is-prose');
      const lines = (patchText || '').split(/\r?\n/);
      for (const line of lines) {
        let cls = 'diff-line';
        if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git')) cls += ' diff-head';
        else if (line.startsWith('@@')) cls += ' diff-hunk';
        else if (line.startsWith('+')) cls += ' diff-add';
        else if (line.startsWith('-')) cls += ' diff-del';
        container.append(el('span', line, cls));
      }
    }

    function renderEvidenceViewer() {
      const tabs = [...document.querySelectorAll('#u-viewer-tabs .seg-btn')];
      for (const b of tabs) {
        const active = b.dataset.vtab === activeViewerTab;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      }

      const title = $('u-viewer-title');
      const badge = $('u-viewer-badge');
      const fileEl = $('u-viewer-file');
      const body = $('u-viewer-body');
      body.classList.remove('is-prose');

      if (activeViewerTab === 'patch') {
        title.textContent = 'Patch Thay đổi Đề xuất (E_PATCH)';
        badge.textContent = 'Unified Diff';
        fileEl.textContent = 'benchmark/v1/scenarios/' + currentCase.case_id + '/change.patch';
        renderDiffLines(body, currentCase.proposed_patch);
        return;
      }

      if (activeViewerTab === 'contract') {
        title.textContent = 'Hợp đồng Đồ thị Đa dịch vụ (E_GRAPH_CONTRACT)';
        const sn = currentCase.source_snippets?.E_GRAPH_CONTRACT;
        badge.textContent = sn ? 'Neo4j Witness Contract' : 'Không có dữ liệu cục bộ';
        fileEl.textContent = currentCase.prepare_info?.run_dir ?? '';
        body.textContent = sn?.text || 'Chưa có khối E_GRAPH_CONTRACT cục bộ cho ca này.';
        return;
      }

      if (activeViewerTab === 'notes') {
        title.textContent = 'Ghi chú Thẩm định Độc lập (evidence_notes.md)';
        badge.textContent = 'Ground Truth Provenance';
        fileEl.textContent = 'benchmark/v1/scenarios/' + currentCase.case_id + '/evidence_notes.md';
        body.classList.add('is-prose');
        body.textContent = currentCase.evidence_notes || 'Không có ghi chú.';
        return;
      }

      // snippet tab
      const sn = currentCase.source_snippets?.[selectedNodeId];
      title.textContent = 'Mã nguồn Gốc (Baseline): ' + shortEntityName(selectedNodeId);
      if (sn) {
        badge.textContent = (sn.evidence_id ?? 'EVIDENCE') + (sn.line_start ? ' · L' + sn.line_start + '–' + sn.line_end : '');
        fileEl.textContent = sn.file ? (sn.file + ' (dòng ' + sn.line_start + '–' + sn.line_end + ')') : selectedNodeId;
        body.textContent = sn.text || '(Trống)';
      } else {
        badge.textContent = 'Không nằm trong context trích xuất';
        fileEl.textContent = selectedNodeId ?? '';
        body.textContent = 'Nút này chưa có đoạn mã trích xuất cục bộ (hoặc thiếu thư mục handoff-out). Chọn tab "Patch thay đổi" hoặc "Hợp đồng Đồ thị".';
      }
    }

    function pickB1(seedMode, prefHop) {
      const map = currentCase.b1_predictions ?? {};
      const exact = 'B1_graph_only__seed-' + seedMode + '__hop-' + prefHop;
      if (map[exact]) return map[exact];
      for (const h of [3, 2, 1]) {
        const k = 'B1_graph_only__seed-' + seedMode + '__hop-' + h;
        if (map[k]) return map[k];
      }
      return null;
    }

    function pickLlm(configId, rep) {
      const runs = currentCase.llm_runs ?? [];
      const exact = runs.find((r) => r.config_id === configId && Number(r.repetition) === Number(rep));
      if (exact) return exact;
      const anyRep = runs.find((r) => r.config_id === configId);
      if (anyRep) return anyRep;
      // Dev-split graceful fallback (e.g., PC-01/PC-02/OB-01/OB-02 used hop-2)
      if (configId.endsWith('__hop-3')) {
        const alt = configId.replace(/__hop-3$/, '__hop-2');
        return runs.find((r) => r.config_id === alt) ?? null;
      }
      return null;
    }

    function buildColumnSpecs() {
      const preset = $('u-preset').value;
      const rep = Number($('u-rep').value);
      const isMain = preset === 'main' && currentCase.split === 'test';
      $('u-rep').disabled = !isMain;

      if (preset === 'depth') {
        return [
          { tag: 'B5 · 1-Hop', cls: 'cmp-b1', pillCls: 'pill-b5', subtitle: 'Code-GraphRAG · max_hops=1', kind: 'llm', run: pickLlm('B5_code_graphrag__seed-known__hop-1', 1) },
          { tag: 'B5 · 2-Hop', cls: 'cmp-b4', pillCls: 'pill-b5', subtitle: 'Code-GraphRAG · max_hops=2', kind: 'llm', run: pickLlm('B5_code_graphrag__seed-known__hop-2', 1) },
          { tag: 'B5 · 3-Hop', cls: 'cmp-b5', pillCls: 'pill-b5', subtitle: 'Code-GraphRAG · max_hops=3 (Rep 1)', kind: 'llm', run: pickLlm('B5_code_graphrag__seed-known__hop-3', 1) },
        ];
      }
      if (preset === 'repr') {
        return [
          { tag: 'B1 · Graph-Only', cls: 'cmp-b1', pillCls: 'pill-b1', subtitle: 'Truy vết tĩnh thuần đồ thị (0 LLM)', kind: 'b1', run: pickB1('known', 3) },
          { tag: 'B5 · Topology-Only', cls: 'cmp-b4', pillCls: 'pill-b4', subtitle: 'Chỉ cấu trúc đồ thị + tên hàm, không trích mã', kind: 'llm', run: pickLlm('B5_topology_only__seed-known__hop-3', 1) },
          { tag: 'B5 · Code-GraphRAG', cls: 'cmp-b5', pillCls: 'pill-b5', subtitle: 'Đồ thị 3-hop + Hợp đồng + Mã nguồn đầy đủ', kind: 'llm', run: pickLlm('B5_code_graphrag__seed-known__hop-3', 1) },
        ];
      }
      if (preset === 'semantic') {
        return [
          { tag: 'B1 · Semantic-Seed', cls: 'cmp-b1', pillCls: 'pill-b1', subtitle: 'Graph-Only từ seed định vị ngữ nghĩa', kind: 'b1', run: pickB1('semantic', 3) },
          { tag: 'B4 · Semantic-Seed', cls: 'cmp-b4', pillCls: 'pill-b4', subtitle: 'Vector-RAG (ChromaDB) end-to-end', kind: 'llm', run: pickLlm('B4_vector_rag__seed-semantic__hop-na', 1) },
          { tag: 'B5 · Semantic-Seed', cls: 'cmp-b5', pillCls: 'pill-b5', subtitle: 'Code-GraphRAG (3-hop) end-to-end', kind: 'llm', run: pickLlm('B5_code_graphrag__seed-semantic__hop-3', 1) },
        ];
      }
      // main comparison
      return [
        { tag: 'B1 · Graph-Only', cls: 'cmp-b1', pillCls: 'pill-b1', subtitle: 'Đồ thị Neo4j tĩnh (Deterministic)', kind: 'b1', run: pickB1('known', 3), summaryKey: 'B1' },
        { tag: 'B4 · Vector-RAG', cls: 'cmp-b4', pillCls: 'pill-b4', subtitle: 'ChromaDB Top-K (Equal 10k Token Ceiling)', kind: 'llm', run: pickLlm('B4_vector_rag__seed-known__hop-na', rep), summaryKey: 'B4' },
        { tag: 'B5 · Code-GraphRAG', cls: 'cmp-b5', pillCls: 'pill-b5', subtitle: 'Neo4j 1–3 Hop + Hợp đồng + Mã nguồn', kind: 'llm', run: pickLlm('B5_code_graphrag__seed-known__hop-3', rep), summaryKey: 'B5' },
      ];
    }

    function renderImpactLevel(card, levelKey, titleText, items, lvlScore, showGt) {
      card.append(el('div', titleText, 'cmp-section-lbl'));
      const likely = (items ?? []).filter((x) => x.behavioral_impact === 'likely');
      const unlikely = (items ?? []).filter((x) => x.behavioral_impact !== 'likely');
      const tpSet = new Set(lvlScore?.tp_ids ?? []);
      const fpSet = new Set(lvlScore?.fp_ids ?? []);

      if (likely.length === 0) {
        card.append(el('p', 'Không dự đoán thực thể nào bị ảnh hưởng (behavioral_impact = likely: 0).', 'cmp-empty'));
      } else {
        const list = el('div', undefined, 'cmp-list');
        for (const item of likely) {
          const box = el('div', undefined, 'cmp-item');
          const top = el('div', undefined, 'cmp-item-top');
          top.append(el('span', shortEntityName(item.entity_id), 'cmp-entity'));

          const badges = el('div', undefined, 'u-pill-row');
          if (showGt && lvlScore) {
            if (tpSet.has(item.entity_id)) badges.append(el('span', 'TP', 'pill pill-tp'));
            else if (fpSet.has(item.entity_id)) badges.append(el('span', 'FP', 'pill pill-fp'));
          }
          const hopVal = item.logical_hops ?? item.min_logical_hops;
          if (hopVal !== undefined && hopVal !== null) badges.append(el('span', hopVal + '-hop', 'pill pill-hop'));
          if (item.requires_code_change) badges.append(el('span', item.requires_code_change, 'pill pill-cat'));
          top.append(badges);
          box.append(top);

          if (levelKey !== 'service') {
            box.append(el('span', item.entity_id, 'cmp-entity-full'));
          }
          if (item.rationale) box.append(el('p', item.rationale, 'cmp-rationale'));

          const hasQuotes = (item.citations ?? []).length > 0;
          const hasPath = (item.dependency_path ?? []).length > 0;
          if (hasQuotes || hasPath) {
            const det = el('details', undefined, 'cmp-details');
            det.append(el('summary', 'Xem trích dẫn nguyên văn (' + (item.citations?.length ?? 0) + ')' + (hasPath ? ' & witness path' : '')));
            if (hasPath) {
              det.append(el('div', 'Path: ' + item.dependency_path.map(shortEntityName).join(' → '), 'cmp-quote'));
            }
            for (const c of item.citations ?? []) {
              det.append(el('div', '[' + (c.evidence_id ?? '?') + '] “' + (c.quote ?? '') + '”', 'cmp-quote'));
            }
            box.append(det);
          }
          list.append(box);
        }
        card.append(list);
      }

      if (showGt && (lvlScore?.fn_ids ?? []).length > 0) {
        const fnBox = el('div', undefined, 'cmp-fn-box');
        fnBox.append(el('strong', 'Bỏ sót so với Ground Truth (FN: ' + lvlScore.fn_ids.length + '):'));
        const ul = el('ul');
        for (const fnId of lvlScore.fn_ids) ul.append(el('li', shortEntityName(fnId) + ' (' + serviceOf(fnId) + ')'));
        fnBox.append(ul);
        card.append(fnBox);
      }

      if (unlikely.length > 0) {
        const detUn = el('details', undefined, 'cmp-details');
        detUn.append(el('summary', 'Thực thể đánh giá KHÔNG bị ảnh hưởng / an toàn (' + unlikely.length + ')'));
        const listUn = el('div', undefined, 'cmp-list');
        for (const item of unlikely) {
          const box = el('div', undefined, 'cmp-item is-unlikely');
          box.append(el('span', shortEntityName(item.entity_id), 'cmp-entity'));
          if (item.rationale) box.append(el('p', item.rationale, 'cmp-rationale'));
          listUn.append(box);
        }
        detUn.append(listUn);
        card.append(detUn);
      }
    }

    function renderComparison() {
      const grid = $('u-compare');
      grid.replaceChildren();
      const specs = buildColumnSpecs();
      const showGt = $('u-show-gt').checked;

      for (const spec of specs) {
        const card = el('article', undefined, 'cmp-card ' + spec.cls);
        const head = el('div', undefined, 'cmp-head');
        const headText = el('div');
        headText.append(el('h3', spec.tag, 'cmp-title'), el('div', spec.subtitle, 'cmp-sub'));
        head.append(headText);

        const run = spec.run;
        if (!run) {
          head.append(el('span', 'Không có lượt chạy', 'pill pill-muted'));
          card.append(head);
          // Fallback to M9 summary if available on main comparison without local handoff-out
          const m8 = spec.summaryKey ? currentCase.m8_summary?.[spec.summaryKey] : null;
          if (m8) {
            const metrics = el('div', undefined, 'cmp-metrics');
            for (const [val, lbl] of [
              [formatF1(m8.method_f1_mean), 'Method F1'],
              [formatF1(m8.api_f1_mean), 'API F1'],
              [formatF1(m8.service_f1_mean), 'Service F1'],
              [m8.valid_reps + '/' + m8.reps, 'Valid Reps'],
            ]) {
              const m = el('div', undefined, 'cmp-metric');
              m.append(el('strong', val), el('span', lbl));
              metrics.append(m);
            }
            card.append(metrics, el('p', 'Bản tóm tắt trung bình M9 từ docs/results/m9-heldout/. Để xem chi tiết từng trích dẫn JSON, chạy tại máy có thư mục handoff-out/.', 'hint'));
          } else {
            card.append(el('p', currentCase.split === 'dev'
              ? 'Cấu hình ablation này chỉ chạy trên 14 ca Held-out Test (M8), không chạy trên 4 ca dev.'
              : 'Chưa có dữ liệu chạy cục bộ cho cấu hình này.', 'cmp-empty'));
          }
          grid.append(card);
          continue;
        }

        const isValid = spec.kind === 'b1' ? true : run.valid === true;
        head.append(el('span', spec.kind === 'b1' ? 'Deterministic' : (isValid ? 'VALID ✓' : 'INVALID ✗'), 'pill ' + (isValid ? 'pill-valid' : 'pill-invalid')));
        card.append(head);

        // Score strip
        const sc = run.scores;
        if (showGt && sc) {
          const lvl = activeLevel === 'api' ? sc.api : (activeLevel === 'service' ? sc.service : sc.method);
          const metrics = el('div', undefined, 'cmp-metrics');
          for (const [val, lbl] of [
            [formatF1(lvl.f1), (activeLevel === 'all' ? 'Method' : activeLevel.toUpperCase()) + ' F1'],
            [String(lvl.tp ?? 0), 'TP'],
            [String(lvl.fp ?? 0), 'FP'],
            [String(lvl.fn ?? 0), 'FN'],
          ]) {
            const m = el('div', undefined, 'cmp-metric');
            m.append(el('strong', val), el('span', lbl));
            metrics.append(m);
          }
          card.append(metrics);
        }

        // Telemetry strip
        const tel = el('div', undefined, 'cmp-telemetry');
        if (spec.kind === 'b1') {
          tel.append(el('span', '0 LLM token · 0ms suy luận LLM · hop=' + run.max_hops));
        } else {
          tel.append(
            el('span', 'Độ trễ: ' + formatMs(run.elapsed_ms)),
            el('span', 'Prompt: ' + (run.prompt_tokens ? Number(run.prompt_tokens).toLocaleString('vi-VN') : '—') + ' tok'),
            el('span', 'Output: ' + (run.candidate_tokens ? Number(run.candidate_tokens).toLocaleString('vi-VN') : '—') + ' tok'),
          );
        }
        card.append(tel);

        // Validation error display if invalid
        if (!isValid) {
          const errBox = el('div', undefined, 'cmp-err-box');
          errBox.append(el('strong', 'Bị validator.mjs từ chối (tính F1 = 0.000 theo quy tắc nghiêm ngặt):'));
          const ul = el('ul');
          for (const msg of (run.validation_errors ?? []).slice(0, 4)) ul.append(el('li', msg));
          errBox.append(ul);
          card.append(errBox);
        }

        const pred = run.prediction;
        if (!pred) {
          card.append(el('p', 'Không có payload dự đoán JSON.', 'cmp-empty'));
          grid.append(card);
          continue;
        }

        if (activeLevel === 'method' || activeLevel === 'all') {
          renderImpactLevel(card, 'method', 'Cấp Method (' + (pred.method_impacts ?? []).length + ')', pred.method_impacts, sc?.method, showGt);
        }
        if (activeLevel === 'api' || activeLevel === 'all') {
          renderImpactLevel(card, 'api', 'Cấp API / Endpoint (' + (pred.api_impacts ?? []).length + ')', pred.api_impacts, sc?.api, showGt);
        }
        if (activeLevel === 'service' || activeLevel === 'all') {
          renderImpactLevel(card, 'service', 'Cấp Service (' + (pred.service_impacts ?? []).length + ')', pred.service_impacts, sc?.service, showGt);
        }

        grid.append(card);
      }
    }

    // Wire Explorer Events
    $('u-filter-sys').onchange = () => populateCaseFilterAndLoad();
    $('u-filter-split').onchange = () => populateCaseFilterAndLoad();
    $('u-filter-cat').onchange = () => populateCaseFilterAndLoad();
    $('u-case').onchange = loadSelectedCase;
    $('u-preset').onchange = renderCase;
    $('u-rep').onchange = renderComparison;
    $('u-show-gt').onchange = renderCase;

    for (const btn of document.querySelectorAll('#u-level-tabs .seg-btn')) {
      btn.onclick = () => {
        activeLevel = btn.dataset.level;
        for (const b of document.querySelectorAll('#u-level-tabs .seg-btn')) {
          const on = b.dataset.level === activeLevel;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-selected', String(on));
        }
        renderComparison();
      };
    }

    const switchVTab = (tab) => {
      activeViewerTab = tab;
      if (currentCase) renderEvidenceViewer();
    };
    for (const btn of document.querySelectorAll('#u-viewer-tabs .seg-btn')) {
      btn.onclick = () => switchVTab(btn.dataset.vtab);
    }
    $('u-btn-patch').onclick = () => switchVTab('patch');
    $('u-btn-contract').onclick = () => switchVTab('contract');
    $('u-btn-notes').onclick = () => switchVTab('notes');

    $('u-download-case').onclick = () => {
      if (!currentCase) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(currentCase, null, 2)], { type: 'application/json' }));
      const a = el('a');
      a.href = url;
      a.download = currentCase.case_id + '-code-graphrag-explorer.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    request('/api/unified/overview')
      .then((data) => {
        overview = data;
        renderOverview();
      })
      .catch((err) => {
        showOverviewError('Không thể nạp dữ liệu tổng hợp M8–M9: ' + err.message);
      });
  }

  /* ========================================================================
   * LEGACY PETCLINIC P02/P03 TECHNICAL WORKBENCH (100% PRESERVED)
   * ====================================================================== */
  function initLegacyWorkbench() {
    let bootstrap = null, view = null, selected = null, running = false, events = [];
    const status = (text, error = false) => { $('status').textContent = text; $('status').classList.toggle('error', error); };
    function focusNode(id) { selected = id; renderSource(); renderGraph(); }
    function current() { return view.snapshots[$('snapshot').value]; }
    function renderSteps() {
      for (const n of document.querySelectorAll('#steps li')) {
        n.className = '';
        const event = events.filter((e) => e.stage === n.dataset.stage).at(-1);
        if (event) n.className = event.state;
        n.querySelector('small').textContent = event
          ? ({ complete: 'Đã kiểm', running: 'Đang chạy', failed: 'Lỗi' }[event.state] ?? event.state)
          : view?.mode === 'recorded' ? 'Bằng chứng đã lưu' : 'Chưa chạy';
      }
    }
    function renderGraph() {
      if (!view) return;
      const snap = current(), depth = Number($('depth').value), plan = snap.retrieval.plans.find((p) => p.depth_limit === depth), all = new Map(snap.nodes.map((n) => [n.id, n]));
      const hops = new Map([[snap.seed_id, 0]]);
      for (const p of plan.paths) for (let i = 0; i < p.witness_ids.length; i++) hops.set(p.witness_ids[i], Math.max(hops.get(p.witness_ids[i]) ?? 0, p.witness_ids.length - 1 - i));
      const ids = [...hops.keys()];
      $('graph').replaceChildren();
      const longest = plan.paths.filter((p) => !plan.paths.some((q) => q.witness_ids.length > p.witness_ids.length && q.witness_ids.slice(-p.witness_ids.length).every((id, i) => id === p.witness_ids[i])));
      for (const path of longest.length ? longest.map((p) => p.witness_ids) : [[snap.seed_id]]) {
        const row = el('div', undefined, 'witness');
        row.setAttribute('aria-label', 'Đường gọi có bằng chứng');
        path.forEach((id, i) => {
          if (i) { const arrow = el('span', '→', 'arrow'); arrow.dataset.source = path[i - 1]; arrow.dataset.target = id; row.append(arrow); }
          const node = all.get(id), button = el('button', undefined, 'node' + (id === snap.seed_id ? ' seed' : '') + (id === selected ? ' selected' : ''));
          button.dataset.node = id;
          button.append(el('strong', node.class_fqn.split('.').at(-1) + '.' + node.method_name + '(' + node.parameter_types.join(',') + ')'), el('small', node.service + (id === snap.seed_id ? ' · seed' : ' · ' + hops.get(id) + ' hop')));
          button.onclick = () => focusNode(id);
          row.append(button);
        });
        $('graph').append(row);
      }
      $('path-count').textContent = new Set(plan.paths.map((p) => p.id)).size + ' ứng viên trong graph · ' + plan.paths.length + ' đường gọi · chưa là impact set';
      const active = new Set(ids);
      $('edges').textContent = JSON.stringify({ edges: snap.edges.filter((e) => active.has(e.source_id) && active.has(e.target_id)), unresolved: snap.unresolved }, null, 2);
    }
    function renderSource() {
      if (!view) return;
      const snap = current(), node = snap.nodes.find((n) => n.id === selected);
      if (node) $('source-file').value = node.source_file;
      const source = snap.sources.find((s) => s.file === $('source-file').value) ?? snap.sources[0];
      $('source-name').textContent = source.file;
      const lines = source.text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
      const first = node?.source_file === source.file ? node.line_start : 1, last = node?.source_file === source.file ? node.line_end : lines.length;
      $('source').textContent = lines.slice(first - 1, last).map((line, i) => String(first + i).padStart(3) + '  ' + line.replace(/\r?\n$/, '')).join('\n');
      $('source-span').textContent = first + '–' + last;
    }
    function renderContext() {
      if (!view) return;
      const pack = view.previews.find((p) => p.id === $('context').value).pack;
      $('context-text').textContent = pack.context;
      $('context-summary').textContent = pack.context_bytes.toLocaleString('vi-VN') + ' byte / 32.768 byte · ' + pack.selected_source_files.length + ' file · chưa đo token hoặc gọi model';
    }
    function render() {
      if (!view) return;
      const snap = current();
      $('mode').textContent = view.mode === 'fresh' ? 'KẾT QUẢ CHẠY MỚI' : 'BẰNG CHỨNG ĐÃ LƯU';
      $('case-label').textContent = view.case_id + ' / PETCLINIC';
      $('case-title').textContent = view.title;
      $('change').textContent = view.change;
      $('stats').replaceChildren();
      for (const [value, label] of [[snap.nodes.length, 'Method nodes'], [snap.edges.length, 'Cạnh phụ thuộc'], [snap.parity.nodes, 'Neo4j nodes'], [snap.unresolved.length, 'Chưa phân giải']]) {
        const n = el('div', undefined, 'stat');
        n.append(el('strong', String(value)), el('span', label));
        $('stats').append(n);
      }
      $('source-file').replaceChildren(...snap.sources.map((s) => { const n = el('option', s.file.split('/').slice(-2).join('/')); n.value = s.file; return n; }));
      $('patch').textContent = view.patch.text;
      $('limits').replaceChildren(...view.limitations.map((t) => el('li', t)));
      $('provenance').textContent = JSON.stringify({ run_id: view.run_id, mode: view.mode, manifest_sha256: view.manifest_sha256, source_commit: view.source_commit, parser_sha256: view.parser_sha256, model: view.model, official_scoring: view.official_scoring, labels_read: view.labels_read }, null, 2);
      $('inventory').replaceChildren(...snap.nodes.map((n) => { const b = el('button', n.id); b.onclick = () => focusNode(n.id); return b; }));
      if (!snap.nodes.some((n) => n.id === selected)) selected = snap.seed_id;
      renderGraph(); renderSource(); renderContext(); renderSteps();
      $('download').disabled = false;
    }
    async function loadSaved() {
      try {
        $('saved').disabled = true;
        status('Đang kiểm source, manifest và kết quả đã lưu…');
        view = await request('/api/cases/' + $('case').value);
        selected = null; events = []; render();
        status('Đang xem bằng chứng đã lưu ngày 05/11. Chọn “Chạy kiểm tra mới” để thực thi lại trong sandbox.');
      } catch (e) { status(e.message, true); } finally { $('saved').disabled = running; }
    }
    function controls() { for (const id of ['case', 'saved']) $(id).disabled = running; $('run').disabled = running || !bootstrap?.run_enabled; $('download').disabled = running || !view; }
    async function run() {
      if (running) return;
      running = true; events = []; renderSteps(); controls(); status('Đang khởi tạo lượt kiểm mới…');
      try {
        const job = await request('/api/runs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': bootstrap.request_token }, body: JSON.stringify({ case_id: $('case').value }) });
        while (true) {
          const state = await request('/api/jobs/' + job.job_id);
          events = state.events; renderSteps();
          $('events').textContent = events.map((e) => e.utc + ' · ' + e.stage + ' · ' + e.message).join('\n');
          if (state.status === 'failed') throw Error(state.error);
          if (state.status === 'completed') { view = state.view; selected = null; render(); status('Lượt mới hoàn tất: parser → hai Neo4j mới → retrieval → context. Đã dọn sandbox; chưa chạy LLM.'); break; }
          status(events.at(-1)?.message ?? 'Đang chạy…');
          await new Promise((done) => setTimeout(done, 1000));
        }
      } catch (e) { status('Lượt mới thất bại: ' + e.message + '. Bên dưới giữ kết quả trước đó: ' + (view?.run_id ?? 'chưa có') + '.', true); } finally { running = false; controls(); }
    }
    $('case').onchange = loadSaved;
    $('saved').onclick = loadSaved;
    $('run').onclick = run;
    $('snapshot').onchange = () => { selected = null; render(); };
    $('depth').onchange = renderGraph;
    $('context').onchange = renderContext;
    $('source-file').onchange = () => { selected = null; renderSource(); renderGraph(); };
    $('download').onclick = () => {
      if (!view) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(view, null, 2)], { type: 'application/json' })), a = el('a');
      a.href = url; a.download = view.case_id + '-' + view.mode + '-technical-view.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    request('/api/bootstrap').then(async (data) => {
      bootstrap = data; controls(); await loadSaved();
      if (!data.run_enabled) status('Chế độ chỉ xem: bằng chứng đã lưu. Hướng dẫn mở chế độ chạy mới nằm trong README.');
    }).catch((e) => status(e.message, true));
  }

  initNavigation();
  initUnifiedWorkbench();
  initLegacyWorkbench();
})();
