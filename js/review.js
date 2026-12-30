    // ---- Review Slide-Over Panel ----
    function isQuestionNeedsReview(q, ans) {
      if (!ans) return true;
      if (ans.needsReview === true) return true;
      if (ans.needsReview === false) return false;
      const val = String(ans.value ?? '');
      if (q.type === 'noul') return val === '확인 필요';
      if (['미체크', '중복체크', '판독불가', 'API 오류', '페이지 누락'].includes(val)) return true;
      if (val.includes('?')) return true;
      if (q.type === 'age' && /^\d$/.test(val)) return true;
      if (q.type === 'phone' && val === '미작성') return true;
      if (val === '미작성' && ans.confidence >= state.settings.choiceThreshold) return false;
      return (Number(ans.confidence) || 0) < state.settings.choiceThreshold;
    }

    // ---- 한 문항만 재판독 ----
    const rereadingQuestionIds = new Set();

    function recomputeRespondentStatus(r) {
      if (!r) return;
      if (Array.isArray(r.missingPages) && r.missingPages.length > 0) {
        r.status = '페이지 누락';
        return;
      }
      const answers = r.answers || {};
      const needsReview = state.questions.some(q => isQuestionNeedsReview(q, answers[q.id]));
      r.status = needsReview ? '검수 필요' : '완료';
    }

    function updateReviewStatusBadgeUI() {
      const r = state.results[state.reviewIndex];
      const badge = document.getElementById('reviewStatusBadge');
      if (!r || !badge) return;
      if (r.status === '완료') {
        badge.className = 'px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200';
      } else if (r.status === '검수 필요') {
        badge.className = 'px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200';
      } else {
        badge.className = 'px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200';
      }
      badge.textContent = r.status;
    }

    async function rereadReviewQuestion(qid, forceModel = '') {
      const r = state.results[state.reviewIndex];
      if (!r) return;
      const q = state.questions.find(item => item.id === qid);
      if (!q) return;
      if (rereadingQuestionIds.has(qid)) return;

      commitCurrentReviewInputs();

      const pageNum = q.page;
      const file = r.pagesMap ? r.pagesMap[pageNum] : null;
      if (!file || file.isBlankPlaceholder || (!file.dataUrl && !file.serverFileId)) {
        showToast('원본 페이지 이미지가 없어 재판독할 수 없습니다.', 'warning');
        return;
      }

      const allowedForce = forceModel === 'claude-sonnet-5-6' ? forceModel : '';
      rereadingQuestionIds.add(qid);
      renderReviewPageContent();

      let updated = null;
      let errorMsg = '';
      try {
        if (q.type === 'phone') {
          const res = await callClaudeReadPhone(file, q.hint || '', allowedForce);
          if (!res) throw new Error('휴대전화 재판독 호출에 실패했습니다.');
          updated = {
            value: res.phone,
            confidence: res.confidence,
            page: pageNum,
            model: res.model,
            escalated: Boolean(res.escalated),
          };
        } else if (q.type === 'noul') {
          const res = await callClaudeReadText(file, q.title || '', q.hint || '', allowedForce);
          if (!res) throw new Error('주관식 재판독 호출에 실패했습니다.');
          updated = {
            value: res.text,
            confidence: res.confidence,
            page: pageNum,
            model: res.model,
            escalated: Boolean(res.escalated),
          };
        } else {
          const apiResult = await callJevApiSingle(file, pageNum, [q], 2);
          const tempAnswers = {};
          await applyPageApiResult(apiResult, file, pageNum, [q], tempAnswers, false);
          const parsed = tempAnswers[q.id];
          if (!parsed || parsed.value === undefined) throw new Error('재판독 결과를 해석하지 못했습니다.');
          updated = { ...parsed, page: pageNum };
        }
      } catch (err) {
        errorMsg = (err && err.message) ? err.message : String(err);
      } finally {
        rereadingQuestionIds.delete(qid);
      }

      if (updated) {
        r.answers[q.id] = updated;
        recomputeRespondentStatus(r);
        saveMetaToLocal();
        if (typeof scQueueResultPut === 'function') scQueueResultPut(r);
        renderDashboard();
        if (state.reviewIndex >= 0 && state.results[state.reviewIndex] === r) {
          updateReviewStatusBadgeUI();
          renderReviewPageContent();
        }
        showToast(`${q.title} 문항을 다시 판독했습니다 (신뢰도 ${Math.round(updated.confidence * 100)}%).`, 'success');
      } else {
        if (state.reviewIndex >= 0 && state.results[state.reviewIndex] === r) {
          renderReviewPageContent();
        }
        showToast(`재판독에 실패했습니다: ${errorMsg || '알 수 없는 오류'}`, 'error');
      }
    }

    function toggleReviewOnlyFlagged() {
      commitCurrentReviewInputs();
      state.reviewOnlyFlagged = !state.reviewOnlyFlagged;
      renderReviewPageContent();
    }

    function openReviewPanel(idx) {
      state.reviewIndex = idx;
      const r = state.results[idx];
      if (!r) return;

      const firstFlaggedQ = state.questions.find(q => isQuestionNeedsReview(q, r.answers[q.id]));
      state.reviewOnlyFlagged = Boolean(firstFlaggedQ);
      state.reviewPage = firstFlaggedQ ? firstFlaggedQ.page : 1;

      document.getElementById('reviewRespondentId').textContent = `응답자 ${r.respondentId}`;
      document.getElementById('reviewProgressText').textContent = `${idx + 1} / ${state.results.length}`;
      document.getElementById('reviewMemoInput').value = r.memo || '';

      const statusBadge = document.getElementById('reviewStatusBadge');
      if (r.status === '완료') {
        statusBadge.className = 'px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200';
      } else if (r.status === '검수 필요') {
        statusBadge.className = 'px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200';
      } else {
        statusBadge.className = 'px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200';
      }
      statusBadge.textContent = r.status;

      renderReviewPageContent();
      document.getElementById('reviewOverlay').classList.remove('hidden');
      lucide.createIcons();
    }

    function selectReviewPage(pNum) {
      commitCurrentReviewInputs();
      state.reviewPage = pNum;
      renderReviewPageContent();
    }

    function renderReviewPageContent() {
      const r = state.results[state.reviewIndex];
      if (!r) return;
      // 문항 카드를 다시 그리기 전에 열려 있는 커스텀 드롭다운을 닫는다.
      if (typeof openDropdownInstance !== 'undefined' && openDropdownInstance) openDropdownInstance.close();
      renderModelSummaryUI();
      if (typeof updateReviewNextButton === 'function') updateReviewNextButton();

      const tabsEl = document.getElementById('reviewPageTabs');
      const pagesHtml = [];
      for (let p = 1; p <= r.expectedPages; p++) {
        const isMissing = r.missingPages.includes(p);
        const isActive = state.reviewPage === p;
        const flaggedCount = state.questions.filter(q => q.page === p && isQuestionNeedsReview(q, r.answers[q.id])).length;
        pagesHtml.push(`
          <button onclick="selectReviewPage(${p})" class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap ${isActive ? 'bg-brand-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}">
            <span>${p}p</span>
            ${flaggedCount > 0 ? `<span class="px-1.5 py-0.2 rounded-full text-[10px] font-bold ${isActive ? 'bg-amber-300 text-amber-950' : 'bg-amber-500 text-white'}">${flaggedCount}</span>` : ''}
            ${isMissing ? `<span class="w-1.5 h-1.5 rounded-full ${isActive ? 'bg-white' : 'bg-rose-500'}"></span>` : ''}
          </button>
        `);
      }
      tabsEl.innerHTML = pagesHtml.join('');

      const file = r.pagesMap[state.reviewPage];
      const img = document.getElementById('reviewImagePreview');
      const missingBox = document.getElementById('reviewMissingPageBox');
      if (file && !file.isBlankPlaceholder) {
        img.classList.remove('hidden');
        missingBox.classList.add('hidden');
        if (file.dataUrl) {
          img.src = file.dataUrl;
        } else if (typeof scEnsurePreviewUrl === 'function' && file.serverFileId) {
          img.src = '';
          const targetFile = file;
          const pageToken = state.reviewPage;
          scEnsurePreviewUrl(targetFile).then(url => {
            if (url && state.results[state.reviewIndex] === r && state.reviewPage === pageToken && r.pagesMap[state.reviewPage] === targetFile) img.src = url;
          });
        } else {
          img.src = file.dataUrl;
        }
        img.style.transform = `rotate(${file.rotation || 0}deg)`;
      } else {
        img.classList.add('hidden');
        missingBox.classList.remove('hidden');
      }

      const allPageQs = state.questions.filter(q => q.page === state.reviewPage);
      const flaggedPageQs = allPageQs.filter(q => isQuestionNeedsReview(q, r.answers[q.id]));
      const onlyFlagged = Boolean(state.reviewOnlyFlagged);
      const pageQs = onlyFlagged ? flaggedPageQs : allPageQs;

      document.getElementById('reviewPageQuestionsTitle').textContent = onlyFlagged
        ? `${state.reviewPage}페이지 검수 필요 문항 (${flaggedPageQs.length}/${allPageQs.length})`
        : `${state.reviewPage}페이지 판정 문항 (${allPageQs.length})`;

      const filterBtn = document.getElementById('reviewOnlyFlaggedBtn');
      if (filterBtn) {
        filterBtn.className = onlyFlagged
          ? 'px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors bg-amber-500 text-white border-amber-500 shadow-sm'
          : 'px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors bg-white text-slate-600 border-slate-300 hover:bg-slate-50';
        filterBtn.textContent = onlyFlagged ? '검수 필요만 보기 ON' : '전체 문항 보기';
      }

      const qContainer = document.getElementById('reviewQuestionsContainer');

      if (!allPageQs.length) {
        qContainer.innerHTML = `<p class="text-xs text-slate-400 bg-slate-50 p-4 rounded-xl border border-slate-200">이 페이지에 매핑된 문항이 없습니다.</p>`;
        return;
      }

      if (!pageQs.length && onlyFlagged) {
        qContainer.innerHTML = `<div class="text-xs text-emerald-700 bg-emerald-50 p-4 rounded-xl border border-emerald-200 flex items-center justify-between"><span>이 페이지에는 검수 필요 문항이 없습니다.</span><button type="button" onclick="toggleReviewOnlyFlagged()" class="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-semibold hover:bg-emerald-100">전체 ${allPageQs.length}문항 보기</button></div>`;
        return;
      }

      qContainer.innerHTML = pageQs.map(q => {
        const ans = r.answers[q.id] || { value: '', confidence: 0 };
        const modelBadge = renderModelBadge(ans);
        const hasJevOrigin = ans.jevValue !== undefined && ans.jevValue !== null;
        const jevOriginText = hasJevOrigin ? String(ans.jevValue == null ? '' : ans.jevValue).trim() : '';
        const curText = String(ans.value == null ? '' : ans.value).trim();
        const haikuBadge = hasJevOrigin
          ? (jevOriginText !== curText
              ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none whitespace-nowrap bg-indigo-50 text-indigo-700 border-indigo-200" title="Jev 답을 Haiku 5.5 결과로 반영">Jev: ${escapeHtml(jevOriginText)} → Haiku 반영</span>`
              : `<span class="inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none whitespace-nowrap bg-emerald-50 text-emerald-700 border-emerald-200" title="Haiku 5.5 교차검증 일치">Haiku 일치</span>`)
          : (ans.haikuValue
              ? (ans.haikuAgreed
                  ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none whitespace-nowrap bg-emerald-50 text-emerald-700 border-emerald-200" title="Haiku 5.5 교차검증 일치">Haiku 일치</span>`
                  : `<span class="inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none whitespace-nowrap bg-indigo-50 text-indigo-700 border-indigo-200" title="Haiku 5.5 교차검증 불일치">Haiku: ${escapeHtml(ans.haikuValue)} (불일치)</span>`)
              : '');
        const qFile = r.pagesMap ? r.pagesMap[q.page] : null;
        const canReread = Boolean(qFile && !qFile.isBlankPlaceholder && (qFile.dataUrl || qFile.serverFileId));
        const isRereading = (typeof rereadingQuestionIds !== 'undefined') && rereadingQuestionIds.has(q.id);
        const rereadDisabled = isRereading || !canReread;
        const rereadCls = rereadDisabled
          ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
          : 'bg-white text-brand-700 border-brand-200 hover:bg-brand-50';
        const rereadTitle = !canReread
          ? '원본 페이지 이미지가 없어 재판독할 수 없습니다.'
          : (isRereading ? '판독 중...' : '이 문항만 다시 판독합니다.');
        const rereadBtn = (label, force) => `<button type="button" onclick="rereadReviewQuestion('${escapeInlineJsArg(q.id)}'${force ? ", 'claude-sonnet-5-6'" : ''})" ${rereadDisabled ? 'disabled' : ''} title="${escapeHtml(rereadTitle)}" class="px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none whitespace-nowrap transition-colors ${rereadCls}">${isRereading ? '판독 중...' : label}</button>`;
        const rereadButtons = (q.type === 'phone' || q.type === 'noul')
          ? rereadBtn('재판독', false) + rereadBtn('Sonnet 5.6', true)
          : rereadBtn('재판독', false);
        const isFlaggedQ = isQuestionNeedsReview(q, r.answers[q.id]);
        return `
          <div id="reviewQC_${q.id}" data-review-qid="${escapeHtml(q.id)}" data-review-flagged="${isFlaggedQ ? '1' : '0'}" class="bg-slate-50 border ${isFlaggedQ ? 'border-amber-300' : 'border-slate-200'} rounded-xl p-3.5">
            <div class="flex flex-col gap-1.5 mb-2">
              <label class="text-xs font-bold text-slate-800 leading-snug">${escapeHtml(q.title)} <span class="text-slate-400 font-mono font-normal">(${q.id})</span></label>
              <div class="flex items-center justify-start gap-1.5 flex-wrap">
                ${modelBadge}
                ${haikuBadge}
                <span class="text-[11px] font-mono ${ans.confidence < state.settings.choiceThreshold && q.type !== 'noul' ? 'text-amber-700 font-bold' : 'text-slate-500'}">${q.type === 'noul' ? '감지 확률' : '신뢰도'} ${Math.round(ans.confidence * 100)}%</span>
                ${rereadButtons}
              </div>
            </div>
            <div id="reviewQDD_${q.id}"></div>
          </div>
        `;
      }).join('');

      reviewDropdownInstances = {};
      pageQs.forEach(q => {
        const ans = r.answers[q.id] || { value: '', confidence: 0 };
        let opts = [];
        let isSearchable = false;

        if (q.type === 'choice' && q.multiSelect) {
          const box = document.getElementById(`reviewQDD_${q.id}`);
          const isAllowBlankMulti = q.allowBlank === true;
          const hasBlankOption = isAllowBlankMulti || String(ans.value || '').trim() === '미응답';
          let blankSkipped = hasBlankOption && String(ans.value || '').trim() === '미응답';
          const currentSelected = new Set(
            String(ans.value || '')
              .split(',')
              .map(s => s.trim())
              .filter(s => s && s !== '미체크' && s !== '판독불가' && s !== 'API 오류' && s !== '미응답')
          );
          const wrap = document.createElement('div');
          wrap.className = 'flex flex-wrap gap-1.5';

          const syncMultiValue = () => {
            const ordered = q.options.filter(o => currentSelected.has(o));
            const extra = [...currentSelected].filter(o => !q.options.includes(o));
            const all = [...ordered, ...extra];
            const val = (blankSkipped && all.length === 0) ? '미응답' : (all.length > 0 ? all.join(', ') : '미체크');
            if (!r.answers[q.id]) r.answers[q.id] = { value: val, confidence: 1 };
            else r.answers[q.id].value = val;
            renderChips();
            if (typeof scQueueResultPut === 'function') scQueueResultPut(r);
          };

          const renderChips = () => {
            wrap.innerHTML = '';
            q.options.forEach(opt => {
              const active = !blankSkipped && currentSelected.has(opt);
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.textContent = opt;
              btn.className = active
                ? 'px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-brand-600 text-white border border-brand-600 shadow-sm transition-colors'
                : 'px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-300 hover:bg-slate-100 transition-colors';
              btn.onclick = () => {
                blankSkipped = false;
                if (currentSelected.has(opt)) currentSelected.delete(opt);
                else currentSelected.add(opt);
                syncMultiValue();
              };
              wrap.appendChild(btn);
            });
            if (hasBlankOption) {
              const blankBtn = document.createElement('button');
              blankBtn.type = 'button';
              blankBtn.textContent = '미응답';
              blankBtn.className = (blankSkipped && currentSelected.size === 0)
                ? 'px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-600 text-white border border-slate-600 shadow-sm transition-colors'
                : 'px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white text-slate-600 border border-slate-300 hover:bg-slate-100 transition-colors';
              blankBtn.onclick = () => {
                currentSelected.clear();
                blankSkipped = true;
                syncMultiValue();
              };
              wrap.appendChild(blankBtn);
            }
            const noneBtn = document.createElement('button');
            noneBtn.type = 'button';
            noneBtn.textContent = '미체크';
            noneBtn.className = (!blankSkipped && currentSelected.size === 0)
              ? 'px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white border border-rose-600 shadow-sm transition-colors'
              : 'px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white text-rose-600 border border-rose-200 hover:bg-rose-50 transition-colors';
            noneBtn.onclick = () => {
              blankSkipped = false;
              currentSelected.clear();
              syncMultiValue();
            };
            wrap.appendChild(noneBtn);
          };

          renderChips();
          box.innerHTML = '';
          box.appendChild(wrap);
          return;
        }
        if (q.type === 'choice') {
          if (q.options.length > 10) isSearchable = true;
          opts = q.options.map(o => ({ value: o, label: o, dot: 'bg-brand-500' }));
          if (q.allowBlank === true) opts.push({ value: '미응답', label: '미응답', dot: 'bg-slate-400', badge: '빈칸', badgeClass: 'bg-slate-100 text-slate-600' });
          else if (String(ans.value || '').trim() === '미응답') opts.push({ value: '미응답', label: '미응답', dot: 'bg-slate-400', badge: '빈칸', badgeClass: 'bg-slate-100 text-slate-600' });
          if (!q.options.includes('미체크')) opts.push({ value: '미체크', label: '미체크', dot: 'bg-rose-500', badge: '누락', badgeClass: 'bg-rose-50 text-rose-700' });
          if (!q.options.includes('중복체크')) opts.push({ value: '중복체크', label: '중복체크', dot: 'bg-amber-500', badge: '중복', badgeClass: 'bg-amber-50 text-amber-700' });
        } else if (q.type === 'age' || q.type === 'number') {
          isSearchable = true;
          const numRange = q.type === 'age' ? AGE_OPTIONS : Array.from({ length: 100 }, (_, i) => String(i));
          opts = [
            ...numRange.map(num => ({ value: num, label: q.type === 'age' ? `${num}세` : num, dot: 'bg-violet-500' })),
            { value: '미작성', label: '미작성', dot: 'bg-rose-500' },
            { value: '판독불가', label: '판독불가', dot: 'bg-amber-500' },
            ...((q.allowBlank === true || String(ans.value || '').trim() === '미응답') ? [{ value: '미응답', label: '미응답', dot: 'bg-slate-400' }] : []),
          ];
        } else if (q.type === 'phone') {
          const inputEl = document.createElement('input');
          inputEl.type = 'text';
          inputEl.value = ans.value || '';
          inputEl.placeholder = '010-0000-0000 또는 미작성';
          inputEl.className = 'w-full px-3 py-2 text-sm font-mono font-medium border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600';
          inputEl.oninput = (e) => {
            if (!r.answers[q.id]) r.answers[q.id] = { value: e.target.value, confidence: 1 };
            else r.answers[q.id].value = e.target.value;
            if (typeof scQueueResultPut === 'function') scQueueResultPut(r);
          };
          const box = document.getElementById(`reviewQDD_${q.id}`);
          box.innerHTML = '';
          box.appendChild(inputEl);
          return;
        } else {
          const box = document.getElementById(`reviewQDD_${q.id}`);
          const wrap = document.createElement('div');
          wrap.className = 'space-y-1.5';
          const ta = document.createElement('textarea');
          ta.rows = 2;
          ta.value = ans.value || '없음';
          ta.placeholder = '없음 또는 손글씨 내용 입력';
          ta.className = 'w-full px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600';
          ta.addEventListener('input', () => {
            const v = ta.value.trim() || '없음';
            if (!r.answers[q.id]) r.answers[q.id] = { value: v, confidence: 1 };
            else r.answers[q.id].value = v;
            if (typeof scQueueResultPut === 'function') scQueueResultPut(r);
          });
          const quickRow = document.createElement('div');
          quickRow.className = 'flex items-center gap-1.5';
          ['없음', '확인 완료'].forEach(label => {
            const qBtn = document.createElement('button');
            qBtn.type = 'button';
            qBtn.className = 'px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100';
            qBtn.textContent = label;
            qBtn.addEventListener('click', () => {
              ta.value = label;
              if (!r.answers[q.id]) r.answers[q.id] = { value: label, confidence: 1 };
              else r.answers[q.id].value = label;
              if (typeof scQueueResultPut === 'function') scQueueResultPut(r);
            });
            quickRow.appendChild(qBtn);
          });
          wrap.appendChild(ta);
          wrap.appendChild(quickRow);
          box.innerHTML = '';
          box.appendChild(wrap);
          reviewDropdownInstances[q.id] = { getValue: () => ta.value.trim() || '없음' };
          return;
        }

        reviewDropdownInstances[q.id] = createCustomDropdown({
          container: document.getElementById(`reviewQDD_${q.id}`),
          value: ans.value,
          options: opts,
          searchable: isSearchable,
          searchPlaceholder: q.type === 'age' ? '나이 숫자 검색 (예: 28)...' : (q.type === 'number' ? '숫자 검색 (예: 12)...' : '보기 검색...'),
          onChange: (val) => {
            if (!r.answers[q.id]) r.answers[q.id] = { value: val, confidence: 1 };
            else r.answers[q.id].value = val;
            if (typeof scQueueResultPut === 'function') scQueueResultPut(r);
          },
        });
      });

      lucide.createIcons();
    }

    function commitCurrentReviewInputs() {
      const r = state.results[state.reviewIndex];
      if (!r) return;
      Object.entries(reviewDropdownInstances).forEach(([qid, dd]) => {
        const val = dd.getValue();
        if (!r.answers[qid]) r.answers[qid] = { value: val, confidence: 1 };
        else r.answers[qid].value = val;
      });
      r.memo = document.getElementById('reviewMemoInput').value;
    }

    // 검수 저장의 단일 경로: 현재 입력 반영 → 상태 확정 → 로컬/D1 저장 → 대시보드 갱신.
    function persistReview(r, showSavedToast = true) {
      if (!r) return;
      commitCurrentReviewInputs();
      r.status = r.missingPages.length > 0 ? '페이지 누락' : '완료';
      saveMetaToLocal();
      if (typeof scQueueResultPut === 'function') scQueueResultPut(r, { immediate: true });
      renderDashboard();
      if (showSavedToast) showToast(`응답자 ${r.respondentId} 검수 내용이 저장되었습니다.`, 'success');
    }

    function saveReview(moveNext) {
      const r = state.results[state.reviewIndex];
      if (!r) return;
      persistReview(r);

      if (moveNext) {
        const nextIdx = state.results.findIndex((item, i) => i > state.reviewIndex && item.status !== '완료');
        if (nextIdx !== -1) openReviewPanel(nextIdx);
        else if (state.reviewIndex + 1 < state.results.length) openReviewPanel(state.reviewIndex + 1);
        else closeReviewPanel();
      } else {
        closeReviewPanel();
      }
    }

    // ---- 연속 검수 흐름: 현재 응답자의 다음 검수 필요 페이지 → 저장 후 다음 응답자 → 저장하고 완료 ----
    // 응답자 r 안에서 검수 필요 문항이 1개 이상 있는 페이지 번호를 오름차순으로 돌려준다 (페이지 탭 배지와 같은 기준).
    function getReviewFlaggedPages(r) {
      if (!r) return [];
      const answers = r.answers || {};
      const questionPages = state.questions.map(q => Number(q.page) || 0);
      const maxPage = Math.max(Number(r.expectedPages) || 0, ...questionPages, 0);
      const pages = [];
      for (let p = 1; p <= maxPage; p++) {
        if (state.questions.some(q => q.page === p && isQuestionNeedsReview(q, answers[q.id]))) pages.push(p);
      }
      return pages;
    }

    // 현재 응답자 다음 순서의 '완료되지 않은' 응답자를 찾는다. 뒤에 없으면 앞쪽에서 찾는다(중간 응답자부터 열었을 때 대비).
    function findNextPendingReviewRespondentIndex(fromIdx) {
      const list = state.results || [];
      for (let i = fromIdx + 1; i < list.length; i++) {
        if (list[i] && list[i].status !== '완료') return i;
      }
      for (let i = 0; i < fromIdx; i++) {
        if (list[i] && list[i].status !== '완료') return i;
      }
      return -1;
    }

    function computeReviewNextAction() {
      const r = state.results[state.reviewIndex];
      if (!r) return null;
      const flaggedPages = getReviewFlaggedPages(r);
      const currentPage = Number(state.reviewPage) || 1;
      const nextFlaggedPage = flaggedPages.find(p => p > currentPage);
      if (typeof nextFlaggedPage === 'number') {
        const k = flaggedPages.indexOf(nextFlaggedPage) + 1;
        return { mode: 'nextPage', page: nextFlaggedPage, flaggedPages, label: `다음 검수 (${k}/${flaggedPages.length}) →` };
      }
      const nextIdx = findNextPendingReviewRespondentIndex(state.reviewIndex);
      if (nextIdx !== -1) {
        return { mode: 'nextRespondent', nextIndex: nextIdx, flaggedPages, label: '저장 후 다음 응답자 →' };
      }
      return { mode: 'complete', flaggedPages, label: '저장하고 완료' };
    }

    function updateReviewNextButton() {
      const btn = document.getElementById('reviewNextBtn');
      const labelEl = document.getElementById('reviewNextBtnLabel');
      if (!btn && !labelEl) return;
      const action = computeReviewNextAction();
      if (!action) return;
      if (labelEl) labelEl.textContent = action.label;
      if (btn) {
        btn.dataset.reviewAction = action.mode;
        if (action.mode === 'nextPage') btn.dataset.reviewPage = String(action.page);
        else delete btn.dataset.reviewPage;
        if (action.mode === 'nextRespondent') btn.dataset.reviewNextIndex = String(action.nextIndex);
        else delete btn.dataset.reviewNextIndex;
      }
    }

    // 오른쪽 문항 패널을 해당 페이지의 첫 검수 필요 문항 카드 위치로 부드럽게 스크롤한다.
    function scrollReviewToFirstFlaggedQuestion(pageNum) {
      const r = state.results[state.reviewIndex];
      const container = document.getElementById('reviewRightPanel');
      if (!r || !container) return;
      const answers = r.answers || {};
      const flaggedQ = state.questions.find(q => q.page === pageNum && isQuestionNeedsReview(q, answers[q.id]));
      const el = flaggedQ ? document.getElementById(`reviewQC_${flaggedQ.id}`) : null;
      if (!el) return;
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const top = Math.max(0, container.scrollTop + (eRect.top - cRect.top) - 10);
      if (typeof container.scrollTo === 'function') container.scrollTo({ top, behavior: 'smooth' });
      else container.scrollTop = top;
    }

    function advanceReview() {
      const r = state.results[state.reviewIndex];
      if (!r) return;
      const action = computeReviewNextAction();
      if (!action) return;
      const scrollToFlagged = (pageNum) => {
        if (typeof scrollReviewToFirstFlaggedQuestion !== 'function') return;
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => scrollReviewToFirstFlaggedQuestion(pageNum));
        else scrollReviewToFirstFlaggedQuestion(pageNum);
      };

      if (action.mode === 'nextPage') {
        commitCurrentReviewInputs();
        state.reviewPage = action.page;
        renderReviewPageContent();
        scrollToFlagged(action.page);
        return;
      }

      // 마지막 검수 페이지(또는 남은 검수 페이지 없음): 기존 saveReview와 같은 저장 경로로 저장한다.
      persistReview(r, action.mode !== 'complete');
      if (action.mode === 'nextRespondent') {
        const nextIdx = action.nextIndex;
        const nextR = state.results[nextIdx];
        openReviewPanel(nextIdx);
        scrollToFlagged(state.reviewPage);
        if (nextR) showToast(`응답자 ${r.respondentId} 저장 완료 · 응답자 ${nextR.respondentId} 검수로 이동`, 'success');
      } else {
        closeReviewPanel();
        showToast(`응답자 ${r.respondentId} 검수 내용을 저장하고 검수를 마쳤습니다.`, 'success');
      }
    }

    function onReviewMemoInput() {
      const r = state.results[state.reviewIndex];
      if (!r) return;
      const memoEl = document.getElementById('reviewMemoInput');
      r.memo = memoEl ? memoEl.value : (r.memo || '');
      if (typeof scQueueResultPut === 'function') scQueueResultPut(r);
    }

    // 응답자 1명 삭제: 로컬 state.results에서 빼고 DELETE /projects/:projectId/results/:respondentId 로 서버 행도 지운다.
    function deleteReviewRespondent() {
      const r = state.results[state.reviewIndex];
      if (!r) return;
      const rid = r.respondentId;
      openConfirmModal(
        '응답자 삭제',
        `응답자 ${rid}의 분류 결과를 삭제합니다.\n스캔 이미지는 유지되며, 이 작업은 되돌릴 수 없습니다.`,
        '삭제',
        () => {
          state.results = (state.results || []).filter(item => item && String(item.respondentId) !== String(rid));
          if (typeof scDeleteResultOnServer === 'function') scDeleteResultOnServer(rid);
          saveMetaToLocal();
          renderDashboard();
          showToast(`응답자 ${rid} 결과가 삭제되었습니다.`, 'info');
          const nextIdx = state.results.findIndex(item => item && item.status !== '완료');
          if (nextIdx !== -1) openReviewPanel(nextIdx);
          else closeReviewPanel();
        }
      );
    }

    function closeReviewPanel() {
      if (typeof openDropdownInstance !== 'undefined' && openDropdownInstance) openDropdownInstance.close();
      document.getElementById('reviewOverlay').classList.add('hidden');
      state.reviewIndex = -1;
    }
