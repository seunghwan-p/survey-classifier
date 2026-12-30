    // ---- 관리자 전용 Claude 예상 잔액(D1 app_meta · 모든 Claude 호출 usage 자동 차감) ----
    let scIsAdmin = false;
    let scClaudeBalance = null;
    let scClaudeBalanceRefreshTimer = null;
    const SC_CLAUDE_BALANCE_LOW_USD = 5;
    const SC_CLAUDE_BALANCE_CRITICAL_USD = 2;

    function scSetIsAdminFromUser() {
      scIsAdmin = Boolean(scAuthUser && scAuthUser.role === 'admin');
      return scIsAdmin;
    }

    function scSyncAdminState(forceRefresh) {
      scSetIsAdminFromUser();
      const chip = document.getElementById('claudeBalanceChip');
      if (chip) chip.classList.toggle('hidden', !scIsAdmin);
      const tsChip = document.getElementById('typesafeBalanceChip');
      if (tsChip) tsChip.classList.toggle('hidden', !scIsAdmin);
      if (!scIsAdmin) {
        scClaudeBalance = null;
        if (typeof scTypesafeBalance !== 'undefined') scTypesafeBalance = null;
        const modal = document.getElementById('claudeBalanceModal');
        if (modal) modal.classList.add('hidden');
        const tsModal = document.getElementById('typesafeBalanceModal');
        if (tsModal) tsModal.classList.add('hidden');
        return false;
      }
      renderClaudeBalanceChip();
      if (forceRefresh || !scClaudeBalance) scRefreshClaudeBalanceChip();
      if (typeof renderTypesafeBalanceChip === 'function') renderTypesafeBalanceChip();
      if (typeof scRefreshTypesafeBalanceChip === 'function') scRefreshTypesafeBalanceChip();
      return true;
    }

    function applyClaudeBalanceChipStyle(balanceUsd) {
      const chip = document.getElementById('claudeBalanceChip');
      if (!chip) return;
      const base = 'inline-flex items-center gap-1 px-2 py-1 text-[10px] sm:px-2.5 sm:text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap border';
      const v = Number(balanceUsd);
      let tone = 'text-slate-700 bg-slate-50 border-slate-200 hover:bg-slate-100';
      if (balanceUsd != null && Number.isFinite(v) && v < SC_CLAUDE_BALANCE_CRITICAL_USD) {
        tone = 'text-rose-700 bg-rose-50 border-rose-200 hover:bg-rose-100';
      } else if (balanceUsd != null && Number.isFinite(v) && v < SC_CLAUDE_BALANCE_LOW_USD) {
        tone = 'text-amber-800 bg-amber-50 border-amber-200 hover:bg-amber-100';
      }
      chip.className = base + ' ' + tone;
    }

    function renderClaudeBalanceChip() {
      if (!scIsAdmin) return;
      const chip = document.getElementById('claudeBalanceChip');
      const text = document.getElementById('claudeBalanceChipText');
      if (chip) chip.classList.remove('hidden');
      const b = scClaudeBalance && typeof scClaudeBalance.balanceUsd === 'number' ? scClaudeBalance.balanceUsd : null;
      if (text) text.textContent = b == null ? 'Claude ~$—' : `Claude ~$${b.toFixed(2)}`;
      applyClaudeBalanceChipStyle(b);
    }

    async function scRefreshClaudeBalanceChip() {
      if (!scIsAdmin) return null;
      if (typeof scAuthToken === 'undefined' || !scAuthToken) return null;
      try {
        const base = scAuthBase();
        const res = await fetch(`${base}/admin/claude-balance`, {
          method: 'GET',
          headers: scBuildAuthHeaders(base),
        });
        if (!res || !res.ok) return null;
        const data = await res.json().catch(() => null);
        if (!data || data.ok !== true || typeof data.balanceUsd !== 'number') return null;
        scClaudeBalance = data;
        renderClaudeBalanceChip();
        renderClaudeBalancePerUserTable();
        return data;
      } catch (e) {
        return null;
      }
    }

    function scScheduleClaudeBalanceRefresh(delayMs) {
      if (!scIsAdmin) return;
      if (scClaudeBalanceRefreshTimer) clearTimeout(scClaudeBalanceRefreshTimer);
      scClaudeBalanceRefreshTimer = setTimeout(() => {
        scClaudeBalanceRefreshTimer = null;
        scRefreshClaudeBalanceChip();
      }, delayMs == null ? 1200 : delayMs);
    }

    function renderClaudeBalancePerUserTable() {
      const wrap = document.getElementById('claudeBalancePerUser');
      const monthEl = document.getElementById('claudeBalancePerUserMonth');
      if (!wrap) return;
      const data = scClaudeBalance && typeof scClaudeBalance === 'object' ? scClaudeBalance : null;
      const perUser = data && Array.isArray(data.perUser) ? data.perUser : [];
      if (monthEl) monthEl.textContent = data && data.currentMonth ? `이번 달(KST) ${data.currentMonth}` : '이번 달(KST) —';
      if (!perUser.length) {
        wrap.innerHTML = '<p class="px-2.5 py-2 text-[11px] text-slate-400">아직 기록 없음</p>';
        return;
      }
      const rows = perUser.map(item => {
        const it = item && typeof item === 'object' ? item : {};
        const name = String(it.email || it.displayName || it.username || it.userId || '—');
        const monthCost = Number(it.monthCostUsd) || 0;
        const totalCost = Number(it.totalCostUsd) || 0;
        const monthCalls = typeof reportFormatInt === 'function' ? reportFormatInt(it.monthCalls) : String(it.monthCalls || 0);
        const totalCalls = typeof reportFormatInt === 'function' ? reportFormatInt(it.totalCalls) : String(it.totalCalls || 0);
        const safeName = escapeHtml(name);
        return `<tr class="border-t border-slate-200/70 first:border-t-0">
  <td class="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 truncate max-w-[110px]" title="${safeName}">${safeName}</td>
  <td class="px-2 py-1.5 text-right text-[11px] text-slate-600 whitespace-nowrap">${monthCalls}<span class="text-slate-400"> / ${totalCalls}</span></td>
  <td class="px-2 py-1.5 text-right text-[11px] text-slate-600 whitespace-nowrap">$${monthCost.toFixed(4)}</td>
  <td class="px-2 py-1.5 text-right text-[11px] font-semibold text-slate-800 whitespace-nowrap">$${totalCost.toFixed(4)}</td>
</tr>`;
      }).join('');
      wrap.innerHTML = `<table class="w-full border-collapse text-left">
  <thead class="bg-white/80 sticky top-0"><tr>
    <th class="px-2.5 py-1 text-[10px] font-semibold text-slate-500">계정</th>
    <th class="px-2 py-1 text-[10px] font-semibold text-slate-500 text-right">호출 수<span class="text-slate-300">(월/누적)</span></th>
    <th class="px-2 py-1 text-[10px] font-semibold text-slate-500 text-right">이번 달</th>
    <th class="px-2 py-1 text-[10px] font-semibold text-slate-500 text-right">누적</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>`;
    }

    function openClaudeBalanceModal() {
      if (!scIsAdmin) return;
      const modal = document.getElementById('claudeBalanceModal');
      if (!modal) return;
      const summary = document.getElementById('claudeBalanceSummary');
      const input = document.getElementById('claudeBalanceInput');
      const b = scClaudeBalance;
      if (summary) {
        if (b && typeof b.balanceUsd === 'number') {
          const base = typeof b.baselineUsd === 'number' ? b.baselineUsd.toFixed(2) : '—';
          const ded = typeof b.totalDeductedUsd === 'number' ? b.totalDeductedUsd.toFixed(4) : '0';
          summary.textContent = `현재 예상 잔액 ~$${b.balanceUsd.toFixed(2)} · 기준 잔액 $${base} · 누적 차감 $${ded}`;
        } else {
          summary.textContent = '현재 예상 잔액 — · 기준 잔액을 입력해 저장하면 잔액이 동기화됩니다.';
        }
      }
      if (input) input.value = b && typeof b.baselineUsd === 'number' ? String(b.baselineUsd) : '';
      renderClaudeBalancePerUserTable();
      modal.classList.remove('hidden');
      if (window.lucide && typeof lucide.createIcons === 'function') lucide.createIcons();
    }

    function closeClaudeBalanceModal() {
      const modal = document.getElementById('claudeBalanceModal');
      if (modal) modal.classList.add('hidden');
    }

    async function submitClaudeBalanceUpdate(event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      if (!scIsAdmin) return;
      const input = document.getElementById('claudeBalanceInput');
      const btn = document.getElementById('claudeBalanceSaveBtn');
      const raw = input ? String(input.value || '').trim() : '';
      const balanceUsd = Number(raw);
      if (raw === '' || !Number.isFinite(balanceUsd) || balanceUsd < 0 || balanceUsd > 10000) {
        showToast('기준 잔액은 0 이상 10,000 이하의 숫자로 입력해 주세요.', 'warning');
        return;
      }
      if (btn) btn.disabled = true;
      try {
        const base = scAuthBase();
        const res = await fetch(`${base}/admin/claude-balance`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...scBuildAuthHeaders(base) },
          body: JSON.stringify({ balanceUsd }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok !== true) {
          throw new Error((data && data.error) ? String(data.error) : `HTTP ${res.status}`);
        }
        scClaudeBalance = data;
        renderClaudeBalanceChip();
        renderClaudeBalancePerUserTable();
        closeClaudeBalanceModal();
        showToast(`Claude 기준 잔액을 $${Number(data.baselineUsd).toFixed(2)}로 동기화했습니다.`, 'success');
      } catch (err) {
        showToast('기준 잔액을 저장하지 못했습니다: ' + ((err && err.message) || '오류'), 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    // ---- 관리자 전용 TypeSafe(Jev) 예상 잔액(추정 단가 $0.0195 / 1M tokens) · 계정별 사용량 ----
    let scTypesafeBalance = null;
    let scTypesafeBalanceRefreshTimer = null;

    function applyTypesafeBalanceChipStyle(balanceUsd) {
      const chip = document.getElementById('typesafeBalanceChip');
      if (!chip) return;
      const base = 'inline-flex items-center gap-1 px-2 py-1 text-[10px] sm:px-2.5 sm:text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap border';
      const v = Number(balanceUsd);
      let tone = 'text-slate-700 bg-slate-50 border-slate-200 hover:bg-slate-100';
      if (balanceUsd != null && Number.isFinite(v) && v < SC_CLAUDE_BALANCE_CRITICAL_USD) {
        tone = 'text-rose-700 bg-rose-50 border-rose-200 hover:bg-rose-100';
      } else if (balanceUsd != null && Number.isFinite(v) && v < SC_CLAUDE_BALANCE_LOW_USD) {
        tone = 'text-amber-800 bg-amber-50 border-amber-200 hover:bg-amber-100';
      }
      chip.className = base + ' ' + tone;
    }

    function renderTypesafeBalanceChip() {
      if (!scIsAdmin) return;
      const chip = document.getElementById('typesafeBalanceChip');
      const text = document.getElementById('typesafeBalanceChipText');
      if (chip) chip.classList.remove('hidden');
      const b = scTypesafeBalance && typeof scTypesafeBalance.balanceUsd === 'number' ? scTypesafeBalance.balanceUsd : null;
      if (text) text.textContent = b == null ? 'TypeSafe ~$—' : `TypeSafe ~$${b.toFixed(2)}`;
      applyTypesafeBalanceChipStyle(b);
    }

    async function scRefreshTypesafeBalanceChip() {
      if (!scIsAdmin) return null;
      if (typeof scAuthToken === 'undefined' || !scAuthToken) return null;
      try {
        const base = scAuthBase();
        const res = await fetch(`${base}/admin/typesafe-balance`, {
          method: 'GET',
          headers: scBuildAuthHeaders(base),
        });
        if (!res || !res.ok) return null;
        const data = await res.json().catch(() => null);
        if (!data || data.ok !== true || typeof data.balanceUsd !== 'number') return null;
        scTypesafeBalance = data;
        renderTypesafeBalanceChip();
        renderTypesafeBalancePerUserTable();
        return data;
      } catch (e) {
        return null;
      }
    }

    function scScheduleTypesafeBalanceRefresh(delayMs) {
      if (!scIsAdmin) return;
      if (scTypesafeBalanceRefreshTimer) clearTimeout(scTypesafeBalanceRefreshTimer);
      scTypesafeBalanceRefreshTimer = setTimeout(() => {
        scTypesafeBalanceRefreshTimer = null;
        scRefreshTypesafeBalanceChip();
      }, delayMs == null ? 1200 : delayMs);
    }

    function renderTypesafeBalancePerUserTable() {
      const wrap = document.getElementById('typesafeBalancePerUser');
      const monthEl = document.getElementById('typesafeBalancePerUserMonth');
      if (!wrap) return;
      const data = scTypesafeBalance && typeof scTypesafeBalance === 'object' ? scTypesafeBalance : null;
      const perUser = data && Array.isArray(data.perUser) ? data.perUser : [];
      if (monthEl) monthEl.textContent = data && data.currentMonth ? `이번 달(KST) ${data.currentMonth}` : '이번 달(KST) —';
      if (!perUser.length) {
        wrap.innerHTML = '<p class="px-2.5 py-2 text-[11px] text-slate-400">아직 기록 없음</p>';
        return;
      }
      const rows = perUser.map(item => {
        const it = item && typeof item === 'object' ? item : {};
        const name = String(it.email || it.displayName || it.username || it.userId || '—');
        const monthCost = Number(it.monthCostUsd) || 0;
        const totalCost = Number(it.totalCostUsd) || 0;
        const monthCalls = typeof reportFormatInt === 'function' ? reportFormatInt(it.monthCalls) : String(it.monthCalls || 0);
        const totalCalls = typeof reportFormatInt === 'function' ? reportFormatInt(it.totalCalls) : String(it.totalCalls || 0);
        const safeName = escapeHtml(name);
        return `<tr class="border-t border-slate-200/70 first:border-t-0">
  <td class="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 truncate max-w-[110px]" title="${safeName}">${safeName}</td>
  <td class="px-2 py-1.5 text-right text-[11px] text-slate-600 whitespace-nowrap">${monthCalls}<span class="text-slate-400"> / ${totalCalls}</span></td>
  <td class="px-2 py-1.5 text-right text-[11px] text-slate-600 whitespace-nowrap">$${monthCost.toFixed(4)}</td>
  <td class="px-2 py-1.5 text-right text-[11px] font-semibold text-slate-800 whitespace-nowrap">$${totalCost.toFixed(4)}</td>
</tr>`;
      }).join('');
      wrap.innerHTML = `<table class="w-full border-collapse text-left">
  <thead class="bg-white/80 sticky top-0"><tr>
    <th class="px-2.5 py-1 text-[10px] font-semibold text-slate-500">계정</th>
    <th class="px-2 py-1 text-[10px] font-semibold text-slate-500 text-right">호출 수<span class="text-slate-300">(월/누적)</span></th>
    <th class="px-2 py-1 text-[10px] font-semibold text-slate-500 text-right">이번 달</th>
    <th class="px-2 py-1 text-[10px] font-semibold text-slate-500 text-right">누적</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>`;
    }

    function openTypesafeBalanceModal() {
      if (!scIsAdmin) return;
      const modal = document.getElementById('typesafeBalanceModal');
      if (!modal) return;
      const summary = document.getElementById('typesafeBalanceSummary');
      const input = document.getElementById('typesafeBalanceInput');
      const b = scTypesafeBalance;
      if (summary) {
        if (b && typeof b.balanceUsd === 'number') {
          const base = typeof b.baselineUsd === 'number' ? b.baselineUsd.toFixed(2) : '—';
          const ded = typeof b.totalDeductedUsd === 'number' ? b.totalDeductedUsd.toFixed(4) : '0';
          summary.textContent = `현재 예상 잔액 ~$${b.balanceUsd.toFixed(2)} · 기준 잔액 $${base} · 누적 차감 $${ded}`;
        } else {
          summary.textContent = '현재 예상 잔액 — · 기준 잔액을 입력해 저장하면 잔액이 동기화됩니다.';
        }
      }
      if (input) input.value = b && typeof b.baselineUsd === 'number' ? String(b.baselineUsd) : '';
      renderTypesafeBalancePerUserTable();
      modal.classList.remove('hidden');
      if (window.lucide && typeof lucide.createIcons === 'function') lucide.createIcons();
    }

    function closeTypesafeBalanceModal() {
      const modal = document.getElementById('typesafeBalanceModal');
      if (modal) modal.classList.add('hidden');
    }

    async function submitTypesafeBalanceUpdate(event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      if (!scIsAdmin) return;
      const input = document.getElementById('typesafeBalanceInput');
      const btn = document.getElementById('typesafeBalanceSaveBtn');
      const raw = input ? String(input.value || '').trim() : '';
      const balanceUsd = Number(raw);
      if (raw === '' || !Number.isFinite(balanceUsd) || balanceUsd < 0 || balanceUsd > 10000) {
        showToast('기준 잔액은 0 이상 10,000 이하의 숫자로 입력해 주세요.', 'warning');
        return;
      }
      if (btn) btn.disabled = true;
      try {
        const base = scAuthBase();
        const res = await fetch(`${base}/admin/typesafe-balance`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...scBuildAuthHeaders(base) },
          body: JSON.stringify({ balanceUsd }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok !== true) {
          throw new Error((data && data.error) ? String(data.error) : `HTTP ${res.status}`);
        }
        scTypesafeBalance = data;
        renderTypesafeBalanceChip();
        renderTypesafeBalancePerUserTable();
        closeTypesafeBalanceModal();
        showToast(`TypeSafe 기준 잔액을 $${Number(data.baselineUsd).toFixed(2)}로 동기화했습니다.`, 'success');
      } catch (err) {
        showToast('기준 잔액을 저장하지 못했습니다: ' + ((err && err.message) || '오류'), 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }
