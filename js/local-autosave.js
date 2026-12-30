    // ---- Local Auto-Save (IndexedDB for state/results + files, localStorage only as legacy fallback) ----
    const LOCAL_META_KEY = 'jev_survey_state_v1';
    const APP_STATE_DB = 'survey-classifier-db';
    const APP_STATE_DB_VERSION = 1;
    const APP_STATE_STORE = 'appState';
    const APP_STATE_KEY = 'latest';
    const IDB_NAME = 'jev_survey_files_db';
    const IDB_STORE = 'files_store';
    const SAVE_FAIL_TOAST_COOLDOWN_MS = 30000;
    const SAVE_FAIL_TOAST_MESSAGE = '브라우저 저장 공간이 부족해 자동 저장에 실패했습니다. 지금 엑셀/CSV로 백업해 주세요.';
    let isRestoringLocal = false;
    let lastSaveFailToastAt = 0;
    let appStateSaveChain = Promise.resolve();

    function openAppStateDB() {
      return new Promise((resolve, reject) => {
        if (typeof window === 'undefined' || !window.indexedDB) return reject(new Error('IndexedDB not supported'));
        let req;
        try {
          req = indexedDB.open(APP_STATE_DB, APP_STATE_DB_VERSION);
        } catch (e) {
          return reject(e);
        }
        req.onupgradeneeded = () => {
          const db = req.result;
          if (db && db.objectStoreNames && !db.objectStoreNames.contains(APP_STATE_STORE)) {
            db.createObjectStore(APP_STATE_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
        req.onblocked = () => reject(new Error('IndexedDB open blocked'));
      });
    }

    async function idbGet(key) {
      const db = await openAppStateDB();
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(APP_STATE_STORE, 'readonly');
          const req = tx.objectStore(APP_STATE_STORE).get(key);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error('IndexedDB get failed'));
          tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction error'));
          tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
        });
      } finally {
        try { db.close(); } catch (e) {}
      }
    }

    async function idbSet(key, value) {
      const db = await openAppStateDB();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(APP_STATE_STORE, 'readwrite');
          tx.objectStore(APP_STATE_STORE).put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
          tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
        });
      } finally {
        try { db.close(); } catch (e) {}
      }
    }

    async function idbDelete(key) {
      const db = await openAppStateDB();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(APP_STATE_STORE, 'readwrite');
          tx.objectStore(APP_STATE_STORE).delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed'));
          tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
        });
      } finally {
        try { db.close(); } catch (e) {}
      }
    }

    function notifySaveFailure() {
      const now = Date.now();
      if (now - lastSaveFailToastAt < SAVE_FAIL_TOAST_COOLDOWN_MS) return;
      lastSaveFailToastAt = now;
      showToast(SAVE_FAIL_TOAST_MESSAGE, 'warning');
    }

    function buildStateSnapshot() {
      const compactResults = (state.results || []).map(r => ({
        respondentId: r.respondentId,
        pageCount: r.pageCount,
        expectedPages: r.expectedPages,
        missingPages: r.missingPages,
        answers: r.answers,
        status: r.status,
        memo: r.memo || '',
      }));
      return {
        totalPages: state.totalPages,
        groupingMode: state.groupingMode,
        questions: state.questions,
        skipRules: state.skipRules || [],
        settings: state.settings,
        results: compactResults,
        savedAt: Date.now(),
      };
    }

    async function persistStateSnapshot(snapshot) {
      try {
        await idbSet(APP_STATE_KEY, snapshot);
        // IndexedDB 저장에 성공하면 localStorage에 남아 있을 구버전 데이터를 정리한다.
        try { localStorage.removeItem(LOCAL_META_KEY); } catch (e) {}
        return true;
      } catch (idbErr) {
        console.warn('IndexedDB state save failed, falling back to localStorage:', idbErr);
        try {
          localStorage.setItem(LOCAL_META_KEY, JSON.stringify(snapshot));
          return true;
        } catch (lsErr) {
          console.warn('localStorage state save failed:', lsErr);
          notifySaveFailure();
          return false;
        }
      }
    }

    function saveMetaToLocal() {
      if (isRestoringLocal) return Promise.resolve(false);
      let snapshot;
      try {
        snapshot = buildStateSnapshot();
      } catch (e) {
        console.warn('state snapshot build failed:', e);
        notifySaveFailure();
        return Promise.resolve(false);
      }
      appStateSaveChain = appStateSaveChain.then(() => persistStateSnapshot(snapshot));
      // 로그인 상태면 서버 프로젝트에도 디바운스 자동 저장(1.5초)
      try { if (typeof scScheduleProjectSave === 'function') scScheduleProjectSave(); } catch (e) {}
      return appStateSaveChain;
    }

    function applyStateSnapshot(snap) {
      if (!snap || typeof snap !== 'object') return 0;
      if (typeof snap.totalPages === 'number') state.totalPages = snap.totalPages;
      if (snap.groupingMode === 'filename' || snap.groupingMode === 'fixed') state.groupingMode = snap.groupingMode;
      if (Array.isArray(snap.questions) && snap.questions.length) {
        state.questions = typeof normalizeQuestionsForState === 'function'
          ? normalizeQuestionsForState(snap.questions)
          : snap.questions.map(q => (q && typeof q === 'object' && q.allowBlank !== undefined ? { ...q, allowBlank: Boolean(q.allowBlank) } : q));
      }
      if (Array.isArray(snap.skipRules)) state.skipRules = normalizeSkipRules(snap.skipRules);
      if (snap.settings && typeof snap.settings === 'object') {
        const safeSettings = Object.assign({}, snap.settings);
        delete safeSettings.accessPin; // 예전에 저장된 PIN 값은 무시·삭제
        if (safeSettings.apiEndpoint !== undefined && typeof safeSettings.apiEndpoint !== 'string') delete safeSettings.apiEndpoint;
        if (safeSettings.apiKey !== undefined && typeof safeSettings.apiKey !== 'string') delete safeSettings.apiKey;
        state.settings = { ...state.settings, ...safeSettings };
        delete state.settings.accessPin;
      }
      if (Array.isArray(snap.results)) {
        state.results = snap.results;
        return snap.results.length;
      }
      return 0;
    }

    async function clearPersistedState() {
      // IndexedDB(appState)와 구버전 localStorage 키를 모두 비운다.
      try { await idbDelete(APP_STATE_KEY); } catch (e) { console.warn('IndexedDB state delete skipped:', e); }
      try { localStorage.removeItem(LOCAL_META_KEY); } catch (e) { console.warn('localStorage state delete skipped:', e); }
    }

    async function clearPersistedFiles() {
      try {
        const db = await openFilesDB();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete('uploaded_files');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('IndexedDB files delete failed'));
          tx.onabort = () => reject(tx.error || new Error('IndexedDB files transaction aborted'));
        });
        db.close();
      } catch (e) {
        console.warn('IndexedDB files delete skipped:', e);
      }
    }

    function openFilesDB() {
      return new Promise((resolve, reject) => {
        if (!window.indexedDB) return reject(new Error('IndexedDB not supported'));
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }

    async function saveFilesToIndexedDB() {
      if (isRestoringLocal) return;
      try {
        const db = await openFilesDB();
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        store.put(state.files, 'uploaded_files');
        await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = rej; });
        db.close();
      } catch (e) {
        console.warn('IndexedDB save skipped:', e);
      }
    }

    async function restoreFromLocal() {
      isRestoringLocal = true;
      let restoredResults = 0;
      let restoredFiles = 0;
      let snap = null;

      // 1) IndexedDB(appState)에서 최신 스냅샷 복원
      try {
        const stored = await idbGet(APP_STATE_KEY);
        if (stored && typeof stored === 'object') snap = stored;
      } catch (e) {
        console.warn('IndexedDB state restore skipped:', e);
      }

      // 2) IndexedDB에 데이터가 없으면 구버전 localStorage에서 복원 후 IndexedDB로 마이그레이션
      if (!snap) {
        try {
          const raw = localStorage.getItem(LOCAL_META_KEY);
          if (raw) {
            const legacySnap = JSON.parse(raw);
            if (legacySnap && typeof legacySnap === 'object') {
              snap = legacySnap;
              try {
                await idbSet(APP_STATE_KEY, legacySnap);
                try { localStorage.removeItem(LOCAL_META_KEY); } catch (e) {}
              } catch (migErr) {
                console.warn('localStorage → IndexedDB migration skipped:', migErr);
              }
            }
          }
        } catch (e) {
          console.warn('localStorage restore failed:', e);
        }
      }

      if (snap) {
        try {
          restoredResults = applyStateSnapshot(snap);
        } catch (e) {
          console.warn('state snapshot apply failed:', e);
        }
      }

      try {
        const db = await openFilesDB();
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const files = await new Promise((res, rej) => {
          const req = store.get('uploaded_files');
          req.onsuccess = () => res(req.result);
          req.onerror = () => rej(req.error);
        });
        db.close();
        if (Array.isArray(files) && files.length) {
          state.files = files;
          restoredFiles = files.length;
        }
      } catch (e) {
        console.warn('IndexedDB restore skipped:', e);
      }

      renderTotalPagesDropdown();
      renderGroupingModeDropdown();
      renderQuestions();
      renderSkipRules();
      updateGroupingModeUI();
      regroupFiles();

      // Re-attach pagesMap from restored groups for review modal
      const groupById = new Map(state.groups.map(g => [g.respondentId, g]));
      state.results.forEach(r => {
        const g = groupById.get(r.respondentId);
        const pm = {};
        if (g) g.pages.forEach(p => { pm[p.pageNum] = p.file; });
        r.pagesMap = pm;
      });

      isRestoringLocal = false;
      renderDashboard();

      if (restoredResults > 0 || restoredFiles > 0) {
        showToast(`이전 작업을 자동으로 복원했습니다 (결과 ${restoredResults}명 · 이미지 ${restoredFiles}장).`, 'info');
      }
      await initAuthLock();
    }
