    // ---- TAB 3: Results & Dashboard ----
    function renderDashboard() {
      if (typeof updateResumeClassifyButton === 'function') updateResumeClassifyButton();
      const hasResults = state.results.length > 0;
      document.getElementById('emptyResultsState').classList.toggle('hidden', hasResults);
      document.getElementById('dashboardContent').classList.toggle('hidden', !hasResults);

      const resBadge = document.getElementById('resultCountBadge');
      resBadge.textContent = state.results.length;
      resBadge.classList.toggle('hidden', !hasResults);
      renderModelSummaryUI();
      if (typeof renderHaikuSummaryUI === 'function') renderHaikuSummaryUI();
      if (!hasResults) return;

      const total = state.results.length;
      const done = state.results.filter(r => r.status === '완료').length;
      const review = state.results.filter(r => r.status === '검수 필요').length;
      const missing = state.results.filter(r => r.status === '페이지 누락').length;

      document.getElementById('kpiTotal').innerHTML = `${total}<span class="text-sm font-medium text-slate-400 ml-1">명</span>`;
      document.getElementById('kpiCompleted').innerHTML = `${done}<span class="text-sm font-medium text-emerald-500 ml-1">명</span>`;
      document.getElementById('kpiReview').innerHTML = `${review}<span class="text-sm font-medium text-amber-500 ml-1">명</span>`;
      document.getElementById('kpiMissing').innerHTML = `${missing}<span class="text-sm font-medium text-rose-500 ml-1">명</span>`;

      const fMap = { all: 'filterAll', '완료': 'filterDone', '검수 필요': 'filterReview', '페이지 누락': 'filterMissing' };
      Object.entries(fMap).forEach(([k, id]) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.className = state.filter === k
          ? 'filter-btn px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap bg-white text-slate-900 shadow-sm'
          : 'filter-btn px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap text-slate-600 hover:text-slate-900';
      });

      statusFilterDD = createCustomDropdown({
        container: document.getElementById('statusFilterDropdown'),
        value: state.filter,
        compact: false,
        options: [
          { value: 'all', label: `전체 (${total})`, dot: 'bg-slate-400' },
          { value: '완료', label: `완료 (${done})`, dot: 'bg-emerald-500' },
          { value: '검수 필요', label: `검수 필요 (${review})`, dot: 'bg-amber-500' },
          { value: '페이지 누락', label: `페이지 누락 (${missing})`, dot: 'bg-rose-500' },
        ],
        onChange: (val) => setFilter(val),
      });

      const filtered = state.filter === 'all'
        ? state.results
        : state.results.filter(r => r.status === state.filter);

      // ---- 보기 모드(요약/전체) · 페이지 필터 (UI 전용 상태: state.resultsViewMode / state.resultsPageFilter) ----
      const viewMode = state.resultsViewMode === 'full' ? 'full' : 'summary';
      const distinctPages = Array.from(new Set((state.questions || []).map(q => Number(q.page) || 1))).sort((a, b) => a - b);
      let pageFilter = state.resultsPageFilter;
      if (pageFilter === undefined || pageFilter === null || pageFilter === '') pageFilter = 'all';
      if (pageFilter !== 'all') {
        const pf = Number(pageFilter);
        if (!Number.isFinite(pf) || !distinctPages.includes(pf)) pageFilter = 'all';
        else pageFilter = pf;
      }
      state.resultsPageFilter = pageFilter;
      const showPageFilterPills = viewMode === 'full' && distinctPages.length > 1;
      const visibleQuestions = viewMode === 'full' && pageFilter !== 'all'
        ? state.questions.filter(q => (Number(q.page) || 1) === pageFilter)
        : state.questions;

      const viewToggleCls = (active) => active
        ? 'filter-btn px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap bg-white text-slate-900 shadow-sm'
        : 'filter-btn px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap text-slate-600 hover:text-slate-900';
      const summaryToggleBtn = document.getElementById('viewModeSummaryBtn');
      const fullToggleBtn = document.getElementById('viewModeFullBtn');
      if (summaryToggleBtn) {
        summaryToggleBtn.className = viewToggleCls(viewMode === 'summary');
        summaryToggleBtn.setAttribute('aria-selected', viewMode === 'summary' ? 'true' : 'false');
      }
      if (fullToggleBtn) {
        fullToggleBtn.className = viewToggleCls(viewMode === 'full');
        fullToggleBtn.setAttribute('aria-selected', viewMode === 'full' ? 'true' : 'false');
      }
      const viewHintEl = document.getElementById('resultsViewHint');
      if (viewHintEl) {
        viewHintEl.textContent = viewMode === 'summary'
          ? '검수 필요 문항만 요약 — 칩을 누르면 그 페이지로 바로 이동'
          : (pageFilter === 'all' ? `전체 문항 ${visibleQuestions.length}개` : `${pageFilter}p 문항 ${visibleQuestions.length}개만 표시`);
      }
      const pageFilterBar = document.getElementById('resultsPageFilterBar');
      if (pageFilterBar) {
        pageFilterBar.classList.toggle('hidden', !showPageFilterPills);
        pageFilterBar.classList.toggle('flex', showPageFilterPills);
        if (showPageFilterPills) {
          const pillBtn = (value, label) => {
            const active = String(pageFilter) === String(value);
            const cls = active
              ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50';
            return `<button type="button" data-page-filter="${escapeHtml(value)}" aria-pressed="${active ? 'true' : 'false'}" onclick="setResultsPageFilter('${escapeInlineJsArg(value)}')" class="page-filter-pill px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${cls}">${escapeHtml(label)}</button>`;
          };
          pageFilterBar.innerHTML = pillBtn('all', '전체') + distinctPages.map(p => pillBtn(p, `${p}p`)).join('');
        } else {
          pageFilterBar.innerHTML = '';
        }
      }

      const head = document.getElementById('resultsTableHead');
      const body = document.getElementById('resultsTableBody');
      const stickyLeftTh = 'sticky left-0 z-10 bg-slate-50 shadow-[inset_-1px_0_0_0_#e2e8f0]';
      const stickyRightTh = 'sticky right-0 z-10 bg-slate-50 shadow-[inset_1px_0_0_0_#e2e8f0]';
      const stickyLeftTd = 'sticky left-0 z-10 bg-white group-hover:bg-slate-50 shadow-[inset_-1px_0_0_0_#e2e8f0]';
      const stickyRightTd = 'sticky right-0 z-10 bg-white group-hover:bg-slate-50 shadow-[inset_1px_0_0_0_#e2e8f0]';

      if (viewMode === 'summary') {
        // 요약 보기: 응답자 ID · 스캔 장수 · 상태 · 확인 필요 문항(칩) · 관리 — 5열 고정
        head.innerHTML = `
          <tr>
            <th class="${stickyLeftTh} px-2 sm:px-4 py-3 text-left">응답자 ID</th>
            <th class="px-2 sm:px-4 py-3">스캔 장수</th>
            <th class="px-2 sm:px-4 py-3">상태</th>
            <th class="px-2 sm:px-4 py-3">확인 필요 문항</th>
            <th class="${stickyRightTh} px-2 sm:px-4 py-3 text-right">관리</th>
          </tr>
        `;

        body.innerHTML = filtered.map(r => {
          const realIdx = state.results.findIndex(item => item.respondentId === r.respondentId);
          let statusBadge = '';
          if (r.status === '완료') statusBadge = `<span class="inline-flex items-center px-1.5 sm:px-2.5 py-0.5 rounded-full text-[11px] sm:text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">완료</span>`;
          else if (r.status === '검수 필요') statusBadge = `<span class="inline-flex items-center px-1.5 sm:px-2.5 py-0.5 rounded-full text-[11px] sm:text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">검수 필요</span>`;
          else statusBadge = `<span class="inline-flex items-center px-1.5 sm:px-2.5 py-0.5 rounded-full text-[11px] sm:text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap">페이지 누락</span>`;

          // 문항별 검수 필요 판정은 상태 배지(recomputeRespondentStatus)와 같은 isQuestionNeedsReview 기준을 쓴다.
          // '페이지 누락' 자리표시 답은 문항 칩 대신 페이지 누락 칩으로 따로 보여 준다.
          const missingPageSet = new Set((Array.isArray(r.missingPages) ? r.missingPages : []).map(Number).filter(n => Number.isFinite(n) && n > 0));
          const flagged = [];
          (state.questions || []).forEach(q => {
            const ans = r.answers ? r.answers[q.id] : null;
            if (ans && ans.value === '페이지 누락') {
              missingPageSet.add(Number(q.page) || 1);
              return;
            }
            if (!isQuestionNeedsReview(q, ans)) return;
            const pct = Math.round((Number(ans && ans.confidence) || 0) * 100);
            const valText = ans && ans.value != null ? String(ans.value).replace(/\s+/g, ' ').trim() : '응답 없음';
            const titleText = `${q.title} — ${valText} (${pct}%)`;
            flagged.push({ q, pct, titleText });
          });
          const missingPages = Array.from(missingPageSet).sort((a, b) => a - b);

          const chipBase = 'inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap';
          const chips = [];
          flagged.slice(0, 3).forEach(f => {
            const qPage = Number(f.q.page) || 1;
            chips.push(`<button type="button" data-flag-chip="${escapeHtml(f.q.id)}" data-flag-page="${qPage}" title="${escapeHtml(f.titleText)}" onclick="event.stopPropagation(); openReviewPanelAtPage(${realIdx}, ${qPage})" class="flag-chip ${chipBase} bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100">${escapeHtml(f.q.id)} · ${f.pct}%</button>`);
          });
          if (flagged.length > 3) {
            const extra = flagged.slice(3);
            const extraTitle = extra.map(f => f.titleText).join(' · ');
            const extraFirstPage = Number(extra[0].q.page) || 1;
            chips.push(`<button type="button" data-flag-more="${extra.length}" title="${escapeHtml(extraTitle)}" onclick="event.stopPropagation(); openReviewPanelAtPage(${realIdx}, ${extraFirstPage})" class="flag-more-chip ${chipBase} bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200">+${extra.length}개</button>`);
          }
          missingPages.slice(0, 3).forEach(p => {
            chips.push(`<button type="button" data-missing-chip="${p}" title="${p}페이지 스캔본 누락 — 눌러서 해당 페이지 확인" onclick="event.stopPropagation(); openReviewPanelAtPage(${realIdx}, ${p})" class="missing-chip ${chipBase} bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100">누락 p${p}</button>`);
          });
          if (missingPages.length > 3) {
            const extraMissing = missingPages.slice(3);
            chips.push(`<button type="button" data-missing-more="${extraMissing.length}" title="${extraMissing.map(p => p + '페이지 누락').join(' · ')}" onclick="event.stopPropagation(); openReviewPanelAtPage(${realIdx}, ${extraMissing[0]})" class="missing-chip ${chipBase} bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100">+${extraMissing.length}장</button>`);
          }
          const flagsHtml = chips.length
            ? `<div class="flex flex-wrap items-center gap-1">${chips.join('')}</div>`
            : `<span class="inline-flex items-center gap-1 text-[11px] sm:text-xs font-semibold text-emerald-600/80 whitespace-nowrap"><i data-lucide="check" class="w-3 h-3"></i>이상 없음</span>`;

          return `
            <tr data-respondent-id="${escapeHtml(r.respondentId)}" data-status="${escapeHtml(r.status)}" onclick="openReviewPanel(${realIdx})" class="group hover:bg-slate-50 cursor-pointer transition-colors">
              <td class="${stickyLeftTd} px-2 sm:px-4 py-3 font-mono font-bold text-xs sm:text-sm text-slate-900 whitespace-nowrap">${escapeHtml(r.respondentId)}</td>
              <td class="px-2 sm:px-4 py-3 text-xs font-semibold ${(r.missingPages || []).length ? 'text-rose-600' : 'text-slate-600'} whitespace-nowrap">${r.pageCount}/${r.expectedPages}장</td>
              <td class="px-2 sm:px-4 py-3 whitespace-nowrap">${statusBadge}</td>
              <td class="px-2 sm:px-4 py-3">${flagsHtml}</td>
              <td class="${stickyRightTd} px-2 sm:px-4 py-3 text-right whitespace-nowrap">
                <button onclick="event.stopPropagation(); openReviewPanel(${realIdx})" class="px-2 sm:px-3 py-1.5 text-xs font-semibold text-brand-700 bg-brand-50 hover:bg-brand-100 border border-brand-200 rounded-lg">검수</button>
              </td>
            </tr>
          `;
        }).join('');
        lucide.createIcons();
        return;
      }

      // 전체 보기: 응답자 ID(왼쪽 고정) + 문항별 셀 + 페이지 필터 — 스캔 장수·상태·관리 열은 두지 않는다
      head.innerHTML = `
        <tr>
          <th class="${stickyLeftTh} px-4 py-3 text-left">응답자 ID</th>
          ${visibleQuestions.map(q => `<th class="px-4 py-3" title="${escapeHtml(q.title)}"><div class="max-w-[140px] truncate text-xs font-semibold text-slate-700" title="${escapeHtml(q.title)}">${escapeHtml(q.title)}</div><div class="mt-0.5 text-[10px] font-mono font-medium text-slate-400">${escapeHtml(q.id)}</div></th>`).join('')}
        </tr>
      `;

      body.innerHTML = filtered.map(r => {
        const realIdx = state.results.findIndex(item => item.respondentId === r.respondentId);

        const cells = visibleQuestions.map(q => {
          const ans = r.answers[q.id] || { value: '-', confidence: 0 };
          if (ans.value === '페이지 누락') {
            return `<td class="px-4 py-3 whitespace-nowrap"><span class="text-xs font-semibold text-rose-600">누락</span></td>`;
          }
          if (q.type === 'noul') {
            const cls = ans.value === '확인 필요'
              ? 'bg-amber-50 text-amber-800 border-amber-200 font-semibold'
              : (ans.value === '확인 완료' ? 'bg-emerald-50 text-emerald-700 border-emerald-200 font-semibold' : 'bg-slate-100 text-slate-600 border-slate-200');
            const modelBadge = renderModelBadge(ans);
            return `<td class="px-4 py-3 whitespace-nowrap">
              <div class="flex flex-col items-start gap-1">
                <span class="inline-flex px-2 py-0.5 rounded text-xs border ${cls}">${escapeHtml(ans.value)} (${Math.round(ans.confidence * 100)}%)</span>
                ${modelBadge}
              </div>
            </td>`;
          }
          const isLow = ans.confidence < state.settings.choiceThreshold && ans.needsReview !== false;
          const modelBadge = renderModelBadge(ans);
          return `
            <td class="px-4 py-3 whitespace-nowrap">
              <div class="flex flex-col">
                <span class="text-xs font-semibold ${isLow ? 'text-amber-700' : 'text-slate-800'}">${escapeHtml(ans.value)}${q.type === 'age' && /^\d+$/.test(ans.value) ? '세' : ''}</span>
                <span class="inline-flex items-center gap-1">
                  <span class="text-[11px] font-mono ${isLow ? 'text-amber-600 font-bold' : 'text-slate-400'}">${Math.round(ans.confidence * 100)}%</span>
                  ${modelBadge}
                </span>
              </div>
            </td>
          `;
        }).join('');

        return `
          <tr data-respondent-id="${escapeHtml(r.respondentId)}" data-status="${escapeHtml(r.status)}" onclick="openReviewPanel(${realIdx})" class="group hover:bg-slate-50 cursor-pointer transition-colors">
            <td class="${stickyLeftTd} px-4 py-3 font-mono font-bold text-slate-900 whitespace-nowrap">${escapeHtml(r.respondentId)}</td>
            ${cells}
          </tr>
        `;
      }).join('');
      lucide.createIcons();
    }

    function setFilter(f) {
      state.filter = f;
      renderDashboard();
    }

    function resetResultsTableScroll() {
      // 보기/페이지 필터가 바뀌면 표 가로 스크롤을 맨 왼쪽으로 되돌린다.
      // (전체 보기에서 오른쪽으로 밀어 둔 scrollLeft가 요약 보기·다른 페이지 필터에 남아 왼쪽 열이 잘리던 문제)
      const wrap = document.getElementById('resultsTableScroll');
      if (wrap) wrap.scrollLeft = 0;
      if (typeof requestAnimationFrame === 'function') {
        // iOS Safari는 DOM 교체 직후 스크롤 위치를 다시 계산할 때가 있어 한 프레임 뒤에도 한 번 더 맞춘다.
        requestAnimationFrame(() => {
          const el = document.getElementById('resultsTableScroll');
          if (el) el.scrollLeft = 0;
        });
      }
    }

    function setResultsViewMode(mode) {
      state.resultsViewMode = mode === 'full' ? 'full' : 'summary';
      renderDashboard();
      resetResultsTableScroll();
    }

    function setResultsPageFilter(page) {
      if (page === 'all' || page === null || page === undefined || page === '') {
        state.resultsPageFilter = 'all';
      } else {
        const n = Number(page);
        state.resultsPageFilter = Number.isFinite(n) && n > 0 ? n : 'all';
      }
      renderDashboard();
      resetResultsTableScroll();
    }

    function openReviewPanelAtPage(idx, page) {
      openReviewPanel(idx);
      const r = state.results[idx];
      if (!r) return;
      const p = Number(page);
      const maxPage = Number(r.expectedPages) || Number(state.totalPages) || 0;
      if (!Number.isFinite(p) || p < 1 || (maxPage && p > maxPage)) return;
      state.reviewPage = p;
      renderReviewPageContent();
      if (typeof lucide !== 'undefined' && lucide && lucide.createIcons) lucide.createIcons();
    }

    function resetResults() {
      state.results = [];
      state.filter = 'all';
      renderDashboard();
      if (typeof scMarkResultsFullSync === 'function') scMarkResultsFullSync();
      saveMetaToLocal();
      showToast('결과가 초기화되었습니다.');
    }

    // ---- CSV · 엑셀 결과 표 공통 ----
    const SUMMARY_EXCLUDED_LABELS = ['페이지 누락', '해당없음', '미체크', '중복체크', '미응답', '무응답', '미작성', '판독불가', '미판독', 'API 오류', '확인 필요'];

    function getExportQuestions() {
      return Array.isArray(state.questions) ? state.questions.filter(q => q && typeof q === 'object') : [];
    }

    function getExportQuestionTitle(q) {
      return q && q.title !== undefined && q.title !== null ? String(q.title) : '';
    }

    function getExportAnswerValue(r, q) {
      const ans = r && r.answers ? r.answers[q.id] : null;
      const val = ans ? ans.value : '';
      return val === null || val === undefined ? '' : String(val);
    }

    // CSV와 엑셀 '분류 결과' 시트가 같은 열 구성을 쓰도록 한 곳에서 만든다.
    // 응답자 ID · state.questions 순서의 전체 문항(주관식 포함) · 검수자 메모
    function buildResultsExportTable() {
      const questions = getExportQuestions();
      const headers = [
        '응답자 ID',
        ...questions.map(q => `${getExportQuestionTitle(q)} (${q.id === undefined || q.id === null ? '' : q.id})`),
        '검수자 메모',
      ];
      const results = Array.isArray(state.results) ? state.results : [];
      const rows = results.map(r => [
        r.respondentId === undefined || r.respondentId === null ? '' : r.respondentId,
        ...questions.map(q => getExportAnswerValue(r, q)),
        r.memo || '',
      ]);
      return { questions, headers, rows };
    }

    function getQuestionTypeLabel(q) {
      if (!q) return '';
      if (q.type === 'choice') return q.multiSelect ? '객관식(복수)' : '객관식';
      if (q.type === 'age') return '나이';
      if (q.type === 'number') return '숫자';
      if (q.type === 'phone') return '휴대전화';
      if (q.type === 'noul') return '주관식';
      return q.type ? String(q.type) : '기타';
    }

    function getSummaryAnswerInfo(q, r) {
      const ans = r && r.answers && typeof r.answers === 'object' ? r.answers[q.id] : null;
      const ansObj = ans && typeof ans === 'object' ? ans : null;
      const rawVal = ansObj && ansObj.value !== null && ansObj.value !== undefined ? String(ansObj.value).trim() : '';
      return { ans: ansObj, raw: rawVal, skipped: Boolean(ansObj && ansObj.skippedBy) };
    }

    // 비율 계산에서 뺄 값이면 행에 표시할 라벨을 돌려주고, 유효 응답이면 null.
    function getSummaryExcludedLabel(q, raw, ans) {
      if (ans && ans.skippedBy) return raw || '해당없음';
      if (!raw) return '무응답';
      if (q && q.type === 'phone' && raw === '미작성') return null; // 휴대전화 '미작성'은 유효한 응답 범주
      if (SUMMARY_EXCLUDED_LABELS.includes(raw)) return raw;
      return null;
    }

    function describeSummaryExclusion(raw, ans, label) {
      if (ans && ans.skippedBy) return '제외 · 건너뜀(분기 규칙)';
      if (label === '페이지 누락') return '제외 · 페이지 누락';
      if (label === '해당없음') return '제외 · 건너뜀';
      if (label === '미체크') return '제외 · 미체크(무응답)';
      if (label === '중복체크') return '제외 · 중복체크';
      if (label === '미응답') return '제외 · 미응답(대상 아님)';
      if (label === '무응답') return '제외 · 무응답(값 없음)';
      if (label === '미작성') return '제외 · 미작성';
      if (label === '확인 필요') return '제외 · 확인 필요(검수 대기)';
      if (label === '판독불가' || label === '미판독') return '제외 · 판독불가';
      if (label === 'API 오류') return '제외 · API 오류';
      return `제외 · ${label}`;
    }

    function summaryRound1(n) {
      return Math.round((Number(n) + Number.EPSILON) * 10) / 10;
    }

    function summaryPct(count, base) {
      if (!base) return '-';
      return Math.round((count / base) * 1000) / 10;
    }

    function orderSummaryExcludedKeys(excludedCounts) {
      const keys = Object.keys(excludedCounts || {}).filter(k => excludedCounts[k] > 0);
      return SUMMARY_EXCLUDED_LABELS.filter(l => keys.includes(l))
        .concat(keys.filter(l => !SUMMARY_EXCLUDED_LABELS.includes(l)));
    }

    function buildSummaryBaseNote(validCount, total, excludedCounts, extraPrefix) {
      let note = `전체 ${total}명 중 유효 응답 ${validCount}명 기준`;
      const ordered = orderSummaryExcludedKeys(excludedCounts);
      const excludedTotal = ordered.reduce((sum, k) => sum + excludedCounts[k], 0);
      if (excludedTotal > 0) {
        note += ` · 제외 ${excludedTotal}명(${ordered.map(l => `${l} ${excludedCounts[l]}`).join(', ')})`;
      }
      return extraPrefix ? `${extraPrefix} · ${note}` : note;
    }

    // 문항 하나의 요약 행들: [문항 ID, 문항 제목, 유형, 항목, 응답 수(명), 비율(%), 비고]
    function buildQuestionSummaryRows(q, results) {
      const rows = [];
      const qid = q && q.id !== undefined && q.id !== null ? String(q.id) : '';
      const title = getExportQuestionTitle(q);
      const typeLabel = getQuestionTypeLabel(q);
      const list = Array.isArray(results) ? results : [];
      const total = list.length;
      const excludedCounts = {};
      const excludedReasons = {};
      let baseNote = '';
      let firstNotePending = true;

      const pushRow = (item, count, pct, note) => {
        rows.push([qid, title, typeLabel, item, count, pct, note || '']);
      };
      const takeFirstNote = () => {
        if (!firstNotePending) return '';
        firstNotePending = false;
        return baseNote;
      };
      const addExcluded = (label, reason) => {
        excludedCounts[label] = (excludedCounts[label] || 0) + 1;
        if (!excludedReasons[label]) excludedReasons[label] = reason;
      };
      const checkExcluded = (info) => {
        const exLabel = getSummaryExcludedLabel(q, info.raw, info.ans);
        if (!exLabel) return false;
        addExcluded(exLabel, describeSummaryExclusion(info.raw, info.ans, exLabel));
        return true;
      };
      const emitExcludedRows = () => {
        orderSummaryExcludedKeys(excludedCounts).forEach(label => {
          const reason = excludedReasons[label] || `제외 · ${label}`;
          const first = takeFirstNote();
          pushRow(label, excludedCounts[label], '-', first ? `${first} · ${reason}` : reason);
        });
      };
      const mergeNotes = (...parts) => parts.filter(Boolean).join(' · ');

      const qType = q && q.type;

      if (qType === 'choice') {
        const opts = Array.isArray(q.options) ? q.options.map(o => (o === null || o === undefined ? '' : String(o))) : [];
        const optTrim = opts.map(o => o.trim());
        const isMulti = Boolean(q.multiSelect);
        const counts = {};
        const extraOrder = [];
        let validCount = 0;

        list.forEach(r => {
          const info = getSummaryAnswerInfo(q, r);
          if (checkExcluded(info)) return;
          if (isMulti) {
            const tokens = Array.from(new Set(info.raw.split(',').map(s => s.trim()).filter(Boolean)));
            const validTokens = tokens.filter(t => !SUMMARY_EXCLUDED_LABELS.includes(t));
            if (!validTokens.length) {
              const label = tokens[0] || '무응답';
              addExcluded(label, describeSummaryExclusion(info.raw, info.ans, label));
              return;
            }
            validCount += 1;
            validTokens.forEach(t => {
              const idx = optTrim.indexOf(t);
              const key = idx >= 0 ? opts[idx] : t;
              if (idx < 0 && !extraOrder.includes(key)) extraOrder.push(key);
              counts[key] = (counts[key] || 0) + 1;
            });
          } else {
            validCount += 1;
            const idx = optTrim.indexOf(info.raw);
            const key = idx >= 0 ? opts[idx] : info.raw;
            if (idx < 0 && !extraOrder.includes(key)) extraOrder.push(key);
            counts[key] = (counts[key] || 0) + 1;
          }
        });

        baseNote = buildSummaryBaseNote(validCount, total, excludedCounts, isMulti ? '복수선택(합계 100% 초과 가능)' : '');
        opts.forEach(o => {
          const c = counts[o] || 0;
          pushRow(o, c, summaryPct(c, validCount), takeFirstNote());
        });
        extraOrder.forEach(label => {
          const c = counts[label] || 0;
          pushRow(label, c, summaryPct(c, validCount), takeFirstNote());
        });
        if (!rows.length && !orderSummaryExcludedKeys(excludedCounts).length) {
          pushRow('응답 없음', 0, '-', takeFirstNote());
        }
        emitExcludedRows();
        return rows;
      }

      if (qType === 'noul') {
        const counts = {};
        const bucketOrder = [];
        const textRawSet = new Set();
        let validCount = 0;

        list.forEach(r => {
          const info = getSummaryAnswerInfo(q, r);
          if (checkExcluded(info)) return;
          validCount += 1;
          let bucket;
          if (info.raw === '없음' || info.raw === '확인 완료' || info.raw === '작성됨') bucket = info.raw;
          else bucket = '작성됨';
          if (bucket === '작성됨') textRawSet.add(info.raw);
          if (!(bucket in counts)) bucketOrder.push(bucket);
          counts[bucket] = (counts[bucket] || 0) + 1;
        });

        baseNote = buildSummaryBaseNote(validCount, total, excludedCounts, '');
        const preferred = ['작성됨', '확인 완료', '없음'];
        const emitOrder = preferred.filter(b => counts[b]).concat(bucketOrder.filter(b => !preferred.includes(b)));
        emitOrder.forEach(bucket => {
          const c = counts[bucket] || 0;
          const own = bucket === '작성됨' ? `텍스트 응답 ${c}건(고유 ${textRawSet.size}건)` : '';
          pushRow(bucket, c, summaryPct(c, validCount), mergeNotes(takeFirstNote(), own));
        });
        if (!rows.length && !orderSummaryExcludedKeys(excludedCounts).length) {
          pushRow('응답 없음', 0, '-', takeFirstNote());
        }
        emitExcludedRows();
        return rows;
      }

      if (qType === 'age' || qType === 'number') {
        const nums = [];
        list.forEach(r => {
          const info = getSummaryAnswerInfo(q, r);
          if (checkExcluded(info)) return;
          if (!/^-?\d+(\.\d+)?$/.test(info.raw)) {
            const label = info.raw || '무응답';
            addExcluded(label, '제외 · 숫자 아님');
            return;
          }
          const num = Number(info.raw);
          if (!Number.isFinite(num)) {
            const label = info.raw || '무응답';
            addExcluded(label, '제외 · 숫자 아님');
            return;
          }
          nums.push(num);
        });
        const validCount = nums.length;
        let mean = '-';
        let min = '-';
        let max = '-';
        if (validCount > 0) {
          let sum = 0;
          let lo = nums[0];
          let hi = nums[0];
          nums.forEach(n => {
            sum += n;
            if (n < lo) lo = n;
            if (n > hi) hi = n;
          });
          mean = summaryRound1(sum / validCount);
          min = lo;
          max = hi;
        }
        const suffix = qType === 'age' ? '세' : '';
        baseNote = buildSummaryBaseNote(validCount, total, excludedCounts, '');
        const meanLabel = validCount > 0 ? `평균 ${mean}${suffix}` : '평균 -';
        pushRow('평균', validCount, '-', mergeNotes(meanLabel, takeFirstNote()));
        pushRow('최소', validCount, '-', validCount > 0 ? `최소 ${min}${suffix}` : '최소 -');
        pushRow('최대', validCount, '-', validCount > 0 ? `최대 ${max}${suffix}` : '최대 -');
        emitExcludedRows();
        return rows;
      }

      if (qType === 'phone') {
        const counts = {};
        const phoneSet = new Set();
        let validCount = 0;

        list.forEach(r => {
          const info = getSummaryAnswerInfo(q, r);
          if (checkExcluded(info)) return;
          validCount += 1;
          const bucket = info.raw === '미작성' ? '미작성' : '작성됨';
          if (bucket === '작성됨') phoneSet.add(info.raw);
          counts[bucket] = (counts[bucket] || 0) + 1;
        });

        baseNote = buildSummaryBaseNote(validCount, total, excludedCounts, '');
        const emitOrder = ['작성됨', '미작성'].filter(b => counts[b]);
        emitOrder.forEach(bucket => {
          const c = counts[bucket] || 0;
          const own = bucket === '작성됨' ? `번호 ${c}건(고유 ${phoneSet.size}건)` : '';
          pushRow(bucket, c, summaryPct(c, validCount), mergeNotes(takeFirstNote(), own));
        });
        if (!rows.length && !orderSummaryExcludedKeys(excludedCounts).length) {
          pushRow('응답 없음', 0, '-', takeFirstNote());
        }
        emitExcludedRows();
        return rows;
      }

      // 그 외 유형: 값별로 집계
      const counts = {};
      const valueOrder = [];
      let validCount = 0;
      list.forEach(r => {
        const info = getSummaryAnswerInfo(q, r);
        if (checkExcluded(info)) return;
        validCount += 1;
        const key = info.raw || '(빈 값)';
        if (!(key in counts)) valueOrder.push(key);
        counts[key] = (counts[key] || 0) + 1;
      });
      baseNote = buildSummaryBaseNote(validCount, total, excludedCounts, '');
      valueOrder.forEach(label => {
        pushRow(label, counts[label], summaryPct(counts[label], validCount), takeFirstNote());
      });
      if (!rows.length && !orderSummaryExcludedKeys(excludedCounts).length) {
        pushRow('응답 없음', 0, '-', takeFirstNote());
      }
      emitExcludedRows();
      return rows;
    }

    function buildExcelSummarySheetRows(exportedAtText) {
      const questions = getExportQuestions();
      const results = Array.isArray(state.results) ? state.results : [];
      const stamp = exportedAtText || new Date().toLocaleString('ko-KR');
      const rows = [
        ['추출 일시', stamp],
        ['총 응답자 수', results.length],
        ['문항 수', questions.length],
        [],
        ['문항 ID', '문항 제목', '유형', '항목', '응답 수(명)', '비율(%)', '비고'],
      ];
      questions.forEach(q => {
        buildQuestionSummaryRows(q, results).forEach(row => rows.push(row));
      });
      return rows;
    }

    function exportTextWidth(value) {
      const text = value === null || value === undefined ? '' : String(value);
      let width = 0;
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        const wide = (code >= 0x1100 && code <= 0x115f)
          || (code >= 0x2e80 && code <= 0xa4cf)
          || (code >= 0xac00 && code <= 0xd7a3)
          || (code >= 0xf900 && code <= 0xfaff)
          || (code >= 0xfe30 && code <= 0xfe6f)
          || (code >= 0xff00 && code <= 0xff60)
          || (code >= 0xffe0 && code <= 0xffe6);
        width += wide ? 2 : 1;
      }
      return width;
    }

    function computeExportColWidths(headerRow, dataRows, minWidths, maxWidths) {
      return (headerRow || []).map((h, colIdx) => {
        let w = exportTextWidth(h);
        (dataRows || []).forEach(row => {
          const cw = exportTextWidth(row ? row[colIdx] : '');
          if (cw > w) w = cw;
        });
        const minW = Array.isArray(minWidths) ? (minWidths[colIdx] || 8) : (minWidths || 8);
        const maxW = Array.isArray(maxWidths) ? (maxWidths[colIdx] || 40) : (maxWidths || 40);
        return { wch: Math.max(minW, Math.min(maxW, w + 2)) };
      });
    }

    // CSV 수식 인젝션 방지: =, +, -, @ 또는 탭/CR로 시작하는 문자열은 앞에 '를 붙여 엑셀이 수식으로 해석하지 않게 한다.
    function neutralizeFormulaInjection(value) {
      if (value === null || value === undefined) return '';
      if (typeof value === 'number' || typeof value === 'boolean') return value;
      const s = String(value);
      if (/^[ \t]*[=+\-@]/.test(s) || /^[\t\r]/.test(s)) return "'" + s;
      return s;
    }

    function downloadCSV() {
      if (!state.results || !state.results.length) return;
      const table = buildResultsExportTable();
      const csvCell = (v) => `"${String(neutralizeFormulaInjection(v)).replace(/"/g, '""')}"`;
      const lines = [
        table.headers.map(csvCell).join(','),
        ...table.rows.map(row => row.map(csvCell).join(',')),
      ];
      const csv = '\uFEFF' + lines.join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jev_multipage_results_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('엑셀 호환 CSV가 다운로드되었습니다.', 'success');
    }

    function downloadExcel() {
      if (!state.results.length) {
        showToast('추출할 결과가 없습니다.', 'warning');
        return;
      }
      if (typeof XLSX === 'undefined') {
        showToast('엑셀 라이브러리 로드에 실패했습니다. CSV로 다운로드해 주세요.', 'error');
        return;
      }

      // Sheet 1: 분류 결과 — 응답자 ID · 전체 문항(state.questions 순서, 주관식 여러 개 포함) · 검수자 메모
      const table = buildResultsExportTable();
      const wsResults = XLSX.utils.aoa_to_sheet([table.headers, ...table.rows]);
      wsResults['!cols'] = computeExportColWidths(
        table.headers,
        table.rows,
        [10, ...table.questions.map(() => 10), 16],
        [12, ...table.questions.map(() => 40), 30]
      );

      // Sheet 2: 요약 — 기본 정보 3줄 + 문항별 데이터 요약 표
      const summaryRows = buildExcelSummarySheetRows(new Date().toLocaleString('ko-KR'));
      const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
      wsSummary['!cols'] = computeExportColWidths(
        summaryRows[4],
        summaryRows.slice(5),
        [10, 20, 10, 10, 9, 8, 24],
        [12, 40, 14, 28, 12, 10, 60]
      );

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, wsResults, '분류 결과');
      XLSX.utils.book_append_sheet(wb, wsSummary, '요약');

      XLSX.writeFile(wb, `jev_survey_results_${new Date().toISOString().slice(0, 10)}.xlsx`);
      showToast('엑셀(.xlsx) 파일이 다운로드되었습니다.', 'success');
    }

    // ---- AI 분석용 JSON 내보내기 ----
    function buildJsonExportFilename(date) {
      const d = date instanceof Date && !isNaN(date.getTime()) ? date : new Date();
      const pad2 = (n) => String(n).padStart(2, '0');
      return `jev_survey_results_${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}.json`;
    }

    function buildJsonExportPayload(exportedAt) {
      const questions = Array.isArray(state.questions) ? state.questions : [];
      const results = Array.isArray(state.results) ? state.results : [];
      const skipRules = Array.isArray(state.skipRules) ? state.skipRules : [];
      const now = exportedAt instanceof Date ? exportedAt : new Date();
      const iso = isNaN(now.getTime()) ? new Date().toISOString() : now.toISOString();

      const exportQuestions = questions.filter(q => q && typeof q === 'object').map(q => {
        const item = {
          id: q.id,
          page: q.page,
          type: q.type,
          text: q.title === undefined || q.title === null ? '' : String(q.title),
          multiSelect: Boolean(q.multiSelect),
          allowBlank: q.allowBlank === true,
          options: Array.isArray(q.options) ? q.options.map(o => String(o)) : [],
        };
        if (q.prompt) item.prompt = String(q.prompt);
        if (q.hint) item.hint = String(q.hint);
        if (q.optionLabels && typeof q.optionLabels === 'object' && !Array.isArray(q.optionLabels)) {
          const cleanLabels = typeof normalizeOptionLabels === 'function'
            ? normalizeOptionLabels(q.optionLabels, q.options)
            : Object.assign({}, q.optionLabels);
          if (Object.keys(cleanLabels).length) item.optionLabels = cleanLabels;
        }
        return item;
      });

      const exportSkipRules = skipRules.filter(r => r && typeof r === 'object').map(r => {
        const item = {
          id: r.id,
          sourceQuestionId: r.sourceQuestionId,
          operator: r.operator === 'not_equals' ? 'not_equals' : 'equals',
          triggerValue: r.triggerValue === undefined || r.triggerValue === null ? '' : String(r.triggerValue),
          targetType: r.targetType === 'question' ? 'question' : 'page',
          targets: Array.isArray(r.targets) ? r.targets.map(t => String(t)) : [],
          label: r.label || '해당없음',
          enabled: r.enabled !== false,
        };
        if (r.note) item.note = String(r.note);
        return item;
      });

      const exportRespondents = results.filter(r => r && typeof r === 'object').map(r => {
        const answers = r.answers && typeof r.answers === 'object' ? r.answers : {};
        const expAnswers = {};
        questions.filter(q => q && typeof q === 'object').forEach(q => {
          const ans = answers[q.id];
          const entry = {};
          if (!ans || typeof ans !== 'object') {
            entry.value = null;
            entry.confidence = null;
            entry.model = null;
            entry.needsReview = true;
          } else {
            entry.value = ans.value === undefined ? null : ans.value;
            const confNum = Number(ans.confidence);
            entry.confidence = (ans.confidence === undefined || ans.confidence === null || isNaN(confNum)) ? null : confNum;
            entry.model = ans.model ? String(ans.model) : null;
            entry.needsReview = typeof ans.needsReview === 'boolean' ? ans.needsReview : isQuestionNeedsReview(q, ans);
            if (ans.jevValue !== undefined && ans.jevValue !== null) entry.jevValue = ans.jevValue;
            if (typeof ans.jevConfidence === 'number' && !isNaN(ans.jevConfidence)) entry.jevConfidence = ans.jevConfidence;
            if (ans.haikuValue !== undefined && ans.haikuValue !== null) entry.haikuValue = ans.haikuValue;
            if (typeof ans.haikuConfidence === 'number' && !isNaN(ans.haikuConfidence)) entry.haikuConfidence = ans.haikuConfidence;
            if (typeof ans.haikuAgreed === 'boolean') entry.haikuAgreed = ans.haikuAgreed;
            if (ans.escalated === true) entry.escalated = true;
            if (ans.skippedBy) entry.skippedBy = String(ans.skippedBy);
          }
          expAnswers[q.id] = entry;
        });

        const respondent = {
          id: r.respondentId,
          status: r.status,
          needsReview: r.status === '검수 필요',
        };
        if (r.name) respondent.name = String(r.name);
        const sourceFiles = r.pagesMap && typeof r.pagesMap === 'object'
          ? Object.keys(r.pagesMap)
              .sort((a, b) => Number(a) - Number(b))
              .map(k => r.pagesMap[k] && r.pagesMap[k].name)
              .filter(Boolean)
              .map(String)
          : [];
        if (sourceFiles.length) respondent.sourceFiles = sourceFiles;
        if (Array.isArray(r.missingPages) && r.missingPages.length) respondent.missingPages = r.missingPages.slice();
        if (r.memo) respondent.memo = String(r.memo);
        respondent.answers = expAnswers;
        return respondent;
      });

      return {
        exportedAt: iso,
        app: 'survey-classifier',
        schemaVersion: 1,
        summary: {
          totalRespondents: results.length,
          completedCount: results.filter(r => r && r.status === '완료').length,
          needsReviewCount: results.filter(r => r && r.status === '검수 필요').length,
          totalQuestions: questions.length,
          totalPages: Number(state.totalPages) || 0,
          skipRuleCount: exportSkipRules.filter(r => r.enabled).length,
        },
        questions: exportQuestions,
        skipRules: exportSkipRules,
        respondents: exportRespondents,
      };
    }

    function downloadJSON() {
      if (!state.results || !state.results.length) {
        showToast('추출할 결과가 없습니다.', 'warning');
        return;
      }
      const now = new Date();
      const jsonText = JSON.stringify(buildJsonExportPayload(now), null, 2);
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = buildJsonExportFilename(now);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('AI 분석용 JSON 파일이 다운로드되었습니다.', 'success');
    }
