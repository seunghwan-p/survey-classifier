    // ---- Helper: Build Jev API Payload for a Single Page (systemone v1 schema) ----
    function buildQuestionsPayloadForPage(pageNum, pageQs) {
      const questionsObj = {};
      pageQs.forEach(q => {
        const hintText = (q.hint || '').trim();
        const hintSuffix = hintText ? ` (판별 기준: ${hintText})` : '';
        if (q.type === 'choice') {
          if (q.multiSelect && q.options.length > 0 && q.options.length <= 50) {
            q.options.forEach((opt, optIdx) => {
              questionsObj[`${q.id}__m${optIdx}`] = {
                type: 'noul',
                instructions: `[\`page\` (${pageNum}p)] ${q.title} 문항의 보기 "${opt}" 항목에 표시(✓, V, O, 동그라미, 빗금 등 인쇄된 글자·숫자 위에 겹쳐 그린 작은 체크 포함)가 되어 있습니까?${hintSuffix}`,
              };
            });
          } else {
            questionsObj[q.id] = {
              type: 'choice',
              instructions: `[\`page\` (${pageNum}p)] ${q.title} 문항에서 응답자가 표시한(✓, V, O, 동그라미, 빗금 등 인쇄된 글자·숫자 위에 겹쳐 그린 작은 체크 포함) 보기를 고르세요.${hintSuffix}`,
              criteria: optionsArrayToDict(q.options),
            };
          }
        } else if (q.type === 'age' || q.type === 'number') {
          const digitCrit = optionsArrayToDict(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '미작성', '판독불가']);
          questionsObj[`${q.id}__tens`] = {
            type: 'choice',
            instructions: `[\`page\` (${pageNum}p)] ${q.title} 손글씨 입력 칸에 적힌 숫자 중 십의 자리 숫자(한 자릿수만 적혀 있으면 '0', 칸이 완전히 비어 있거나 가로선만 있으면 '미작성')는 몇입니까?${hintSuffix}`,
            criteria: digitCrit,
          };
          questionsObj[`${q.id}__ones`] = {
            type: 'choice',
            instructions: `[\`page\` (${pageNum}p)] ${q.title} 손글씨 입력 칸에 적힌 숫자 중 일의 자리 숫자(한 자릿수면 그 숫자 자체, '0'이 적혀 있으면 '0', 칸이 완전히 비어 있거나 가로선만 있으면 '미작성')는 몇입니까?${hintSuffix}`,
            criteria: digitCrit,
          };
        } else if (q.type === 'phone') {
          questionsObj[q.id] = {
            type: 'noul',
            instructions: `[\`page\` (${pageNum}p)] ${q.title || '휴대전화 번호'} 문항의 휴대전화 번호 칸에 손글씨로 적힌 번호가 있습니까?${hintSuffix}`,
          };
        } else {
          questionsObj[q.id] = {
            type: 'noul',
            instructions: `[\`page\` (${pageNum}p)] ${q.prompt || '주관식 칸에 손글씨가 있습니까?'}${hintSuffix}`,
          };
        }
        // 대상자 전용(allowBlank) 문항: 기존 순수 보기·숫자 질문은 그대로 두고, 빈칸 여부를 판별하는 noul 1개만 덧붙인다.
        // phone·noul은 자체 noul 질문이 있으므로 중복 추가하지 않는다.
        if (q.allowBlank === true && ['choice', 'multi', 'age', 'number'].includes(q.type)) {
          questionsObj[`${q.id}__has_mark`] = {
            type: 'noul',
            instructions: `[\`page\` (${pageNum}p)] ${q.title} 문항의 보기 칸이나 입력 칸에 체크(✓, V), 동그라미(○), 칠함, 또는 손글씨 표시가 하나라도 있습니까? 완전히 비어 있으면 false, 희미하더라도 표시가 있으면 true.`,
          };
        }
      });
      return questionsObj;
    }

    // ---- Helper: Resize/rotate images for API (max 1568px — TypeSafe Images limit) ----
    // 같은 페이지(이미지)·회전·maxDim의 리사이즈/회전 결과를 Jev·Claude 호출이 공유한다.
    // 1,000명 배치에서도 메모리가 무한히 늘지 않도록 최근 64개까지만 보관한다(LRU).
    const API_IMAGE_CACHE_MAX = 64;
    const apiImageCache = new Map();

    // ---- 전처리 C: 자동 여백 크롭 + 약한 대비 보정 ----
    // work/preproc_ab/preprocess.py와 동일 파라미터: 잉크(luminance<160) 행/열 프로파일 >=0.5%,
    // 최종 1568px 기준 안전 패딩 20px, 레벨/감마 보정(black 20→0, white 238→255, gamma 1.15, 이진화 아님).
    const PREPROC_PAD_FINAL_1568 = 20;   // 최종 1568px 스케일 기준 안전 패딩(px)
    const PREPROC_PAD_REF_DIM = 1568;
    const PREPROC_INK_THR = 160;        // 잉크 판정: luminance < 160
    const PREPROC_PROFILE_FRAC = 0.005; // 행/열 잉크 비율 임계(0.5%)
    const PREPROC_MIN_BBOX_FRAC = 0.25; // bbox 폭·높이·면적 안전 하한(원본 대비)
    const PREPROC_CONTRAST_BLACK = 20;
    const PREPROC_CONTRAST_WHITE = 238;
    const PREPROC_CONTRAST_GAMMA = 1.15;
    const PREPROC_WORK_MAX_DIM = 2600;  // 작업 캔버스(회전·bbox 스캔) 최대변 상한(메모리 보호)
    const PDF_RENDER_MAX_SCALE = 2.5;   // PDF 페이지 렌더 배율 상한
    const PDF_RENDER_MAX_DIM = 2600;    // PDF 페이지 렌더 최대변 상한(px)
    let preprocContrastLut = null;

    // 256-entry LUT: black 20 → 0, white 238 → 255, gamma 1.15 (RGB 각 채널 동일 적용, 알파 유지)
    function getPreprocContrastLut() {
      if (preprocContrastLut) return preprocContrastLut;
      const lut = new Uint8Array(256);
      const span = PREPROC_CONTRAST_WHITE - PREPROC_CONTRAST_BLACK;
      for (let v = 0; v < 256; v++) {
        let x = span > 0 ? (v - PREPROC_CONTRAST_BLACK) / span : (v >= PREPROC_CONTRAST_WHITE ? 1 : 0);
        x = Math.max(0, Math.min(1, x));
        lut[v] = Math.min(255, Math.max(0, Math.round(Math.pow(x, PREPROC_CONTRAST_GAMMA) * 255)));
      }
      preprocContrastLut = lut;
      return lut;
    }

    // ImageData(RGBA)에 LUT 적용. RGB만 바꾸고 알파는 그대로 둔다.
    function applyPreprocContrast(imageData) {
      const data = imageData.data;
      const lut = getPreprocContrastLut();
      for (let i = 0; i < data.length; i += 4) {
        data[i] = lut[data[i]];
        data[i + 1] = lut[data[i + 1]];
        data[i + 2] = lut[data[i + 2]];
      }
      return imageData;
    }

    // 잉크(luminance < 160) 행/열 프로파일에서 본문 bbox를 찾는다.
    // 각 행/열의 잉크 픽셀이 0.5%(최소 10px) 이상일 때만 본문으로 인정 → 테두리 먼지·작은 점 무시.
    // 본문이 없으면(백지 등) null.
    function findPreprocInkBBox(data, w, h) {
      const rowCounts = new Uint32Array(h);
      const colCounts = new Uint32Array(w);
      for (let y = 0; y < h; y++) {
        let idx = y * w * 4;
        let rc = 0;
        for (let x = 0; x < w; x++, idx += 4) {
          const lum = Math.round((data[idx] * 299 + data[idx + 1] * 587 + data[idx + 2] * 114) / 1000);
          if (lum < PREPROC_INK_THR) { rc++; colCounts[x]++; }
        }
        rowCounts[y] = rc;
      }
      const rthr = Math.max(10, Math.floor(w * PREPROC_PROFILE_FRAC));
      const cthr = Math.max(10, Math.floor(h * PREPROC_PROFILE_FRAC));
      let top = -1, bottom = -1;
      for (let y = 0; y < h; y++) {
        if (rowCounts[y] >= rthr) { if (top < 0) top = y; bottom = y; }
      }
      let left = -1, right = -1;
      for (let x = 0; x < w; x++) {
        if (colCounts[x] >= cthr) { if (left < 0) left = x; right = x; }
      }
      if (top < 0 || left < 0) return null;
      return { left, top, right, bottom };
    }

    // bbox → 안전 패딩을 더한 크롭 박스. 안전장치(폭·높이·면적 < 25%)에 걸리면 null(크롭 건너뜀).
    function computePreprocCropBox(bbox, w, h, maxDim) {
      if (!bbox) return null;
      const bw = bbox.right - bbox.left + 1;
      const bh = bbox.bottom - bbox.top + 1;
      if (bw <= 0 || bh <= 0) return null;
      if (bw < w * PREPROC_MIN_BBOX_FRAC || bh < h * PREPROC_MIN_BBOX_FRAC) return null;
      if ((bw * bh) < (w * h) * PREPROC_MIN_BBOX_FRAC) return null;
      // 최종 maxDim 기준 패딩(1568px일 때 20px) → 원본 픽셀 환산. preprocess.py의 pad_hr = round(pad_final / s_final)와 동일.
      const padFinal = PREPROC_PAD_FINAL_1568 * (maxDim / PREPROC_PAD_REF_DIM);
      const sFinal = maxDim / Math.max(bw, bh);
      const padSrc = Math.round(padFinal / sFinal);
      const x0 = Math.max(0, bbox.left - padSrc);
      const y0 = Math.max(0, bbox.top - padSrc);
      const x1 = Math.min(w, bbox.right + padSrc + 1);
      const y1 = Math.min(h, bbox.bottom + padSrc + 1);
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, padSrc };
    }

    // 크롭 결과를 최대변 maxDim 이하로 다운스케일(작은 원본은 확대하지 않음).
    function computePreprocOutputSize(cropW, cropH, maxDim) {
      const longest = Math.max(cropW, cropH);
      if (longest <= maxDim) return { w: cropW, h: cropH };
      if (cropW >= cropH) return { w: maxDim, h: Math.max(1, Math.round(cropH * (maxDim / cropW))) };
      return { w: Math.max(1, Math.round(cropW * (maxDim / cropH))), h: maxDim };
    }

    function buildApiImageCacheKey(dataUrl, maxDim, normRot) {
      const s = String(dataUrl || '');
      const head = s.slice(0, 32);
      const mid = s.length > 64 ? s.slice(Math.floor(s.length / 2) - 16, Math.floor(s.length / 2) + 16) : '';
      const tail = s.length > 32 ? s.slice(-32) : '';
      return `${s.length}:${head}:${mid}:${tail}:${maxDim}:${normRot}`;
    }

    // ---- 업로드 시점 전처리 C (1회) ----
    // PDF 렌더 직후(JPEG 인코딩 전) 캔버스 또는 업로드한 이미지 파일에서 딱 1회 수행한다:
    // 잉크 bbox 크롭 → 최대변 1568px 다운스케일 → 약한 대비 보정 LUT → JPEG 0.90으로 1회 인코딩.
    // 저장된 파일에는 preprocessed: true 플래그가 붙고, prepareImageForApi는 이를 재전처리 없이 그대로 전송한다.
    const PREPROC_UPLOAD_MAX_DIM = 1568;
    const PREPROC_UPLOAD_MIME = 'image/jpeg';
    const PREPROC_UPLOAD_JPEG_QUALITY = 0.90;

    function canUsePreprocCanvasPixels() {
      return (typeof CanvasRenderingContext2D !== 'undefined')
        && !!CanvasRenderingContext2D.prototype
        && typeof CanvasRenderingContext2D.prototype.getImageData === 'function';
    }

    // sourceCanvas 픽셀에 전처리 C를 정확히 1회 적용하고 JPEG 0.90으로 1회 인코딩한 결과를 돌려준다.
    // 작업 캔버스는 최대변 PREPROC_WORK_MAX_DIM(2600px) 이하(렌더 캔버스가 이미 이하면 추가 복사 없이 그대로 사용).
    // 실패(캔버스 픽셀 읽기 제한 등) 시 null → 호출부는 원본 그대로 저장하는 레거시 경로로 폴백한다.
    function preprocessImageCAtUpload(sourceCanvas, maxDim = PREPROC_UPLOAD_MAX_DIM) {
      if (!canUsePreprocCanvasPixels()) return null;
      const srcW = sourceCanvas.width;
      const srcH = sourceCanvas.height;
      if (!srcW || !srcH) return null;
      let workCanvas = null;
      let outCanvas = null;
      try {
        // 1) 작업 캔버스(최대변 2600px 상한). PDF 렌더 캔버스는 이미 이 이하라 추가 복사 없이 그대로 읽는다.
        const workScale = Math.min(1, PREPROC_WORK_MAX_DIM / Math.max(srcW, srcH));
        const ww = Math.max(1, Math.round(srcW * workScale));
        const wh = Math.max(1, Math.round(srcH * workScale));
        let work = sourceCanvas;
        if (ww !== srcW || wh !== srcH) {
          workCanvas = document.createElement('canvas');
          workCanvas.width = ww;
          workCanvas.height = wh;
          const workCtx = workCanvas.getContext('2d', { alpha: false });
          workCtx.fillStyle = '#ffffff';
          workCtx.fillRect(0, 0, ww, wh);
          workCtx.imageSmoothingEnabled = true;
          try { workCtx.imageSmoothingQuality = 'high'; } catch (e) {}
          workCtx.drawImage(sourceCanvas, 0, 0, srcW, srcH, 0, 0, ww, wh);
          work = workCanvas;
        }
        const workCtx = work.getContext('2d', { willReadFrequently: true });
        const srcData = workCtx.getImageData(0, 0, ww, wh);
        // 2) 자동 여백 크롭: 잉크 행/열 프로파일 bbox + 안전 패딩. 백지·소면적이면 원본 전체(폴백).
        const inkBox = findPreprocInkBBox(srcData.data, ww, wh);
        const cropBox = computePreprocCropBox(inkBox, ww, wh, maxDim);
        const cropX = cropBox ? cropBox.x : 0;
        const cropY = cropBox ? cropBox.y : 0;
        const cropW = cropBox ? cropBox.w : ww;
        const cropH = cropBox ? cropBox.h : wh;
        // 3) 크롭 → 최대변 maxDim(1568px) 이하로 다운스케일(작은 원본은 확대하지 않음).
        const outSize = computePreprocOutputSize(cropW, cropH, maxDim);
        outCanvas = document.createElement('canvas');
        outCanvas.width = outSize.w;
        outCanvas.height = outSize.h;
        const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
        outCtx.imageSmoothingEnabled = true;
        try { outCtx.imageSmoothingQuality = 'high'; } catch (e) {}
        outCtx.drawImage(work, cropX, cropY, cropW, cropH, 0, 0, outSize.w, outSize.h);
        // 4) 약한 대비 보정 LUT(이진화 금지, 알파 유지) → JPEG 0.90으로 단 1회 인코딩.
        const outData = outCtx.getImageData(0, 0, outSize.w, outSize.h);
        applyPreprocContrast(outData);
        outCtx.putImageData(outData, 0, 0);
        const dataUrl = outCanvas.toDataURL(PREPROC_UPLOAD_MIME, PREPROC_UPLOAD_JPEG_QUALITY);
        return {
          dataUrl, format: 'jpeg', width: outSize.w, height: outSize.h,
          srcW, srcH, cropped: !!cropBox, outW: outSize.w, outH: outSize.h,
        };
      } catch (e) {
        return null;
      } finally {
        if (workCanvas) { workCanvas.width = 0; workCanvas.height = 0; }
        if (outCanvas) { outCanvas.width = 0; outCanvas.height = 0; }
      }
    }

    function prepareImageForApi(dataUrl, maxDim = 1568, rotation = 0, alreadyPreprocessed = false) {
      const normRot = ((Number(rotation) || 0) % 360 + 360) % 360;
      const cacheKey = buildApiImageCacheKey(dataUrl, maxDim, normRot);
      if (apiImageCache.has(cacheKey)) {
        const hit = apiImageCache.get(cacheKey);
        apiImageCache.delete(cacheKey);
        apiImageCache.set(cacheKey, hit);
        return Promise.resolve({ format: hit.format, base64Data: hit.base64Data });
      }
      // 캐시 삽입(LRU 64) 후 { format, base64Data } 반환.
      const remember = (result) => {
        if (apiImageCache.has(cacheKey)) apiImageCache.delete(cacheKey);
        apiImageCache.set(cacheKey, result);
        while (apiImageCache.size > API_IMAGE_CACHE_MAX) {
          const oldestKey = apiImageCache.keys().next().value;
          apiImageCache.delete(oldestKey);
        }
        return { format: result.format, base64Data: result.base64Data };
      };
      const originalDataUrlResult = () => {
        const mimeMatch = dataUrl.match(/^data:image\/(png|jpe?g);base64,/i);
        const format = mimeMatch ? (mimeMatch[1].toLowerCase() === 'jpg' ? 'jpeg' : mimeMatch[1].toLowerCase()) : 'png';
        const base64Data = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        return { format, base64Data };
      };

      // ---- 이미 업로드 시점에 전처리 C를 마친 파일(preprocessed: true) ----
      // 크롭·대비 보정을 다시 적용하지 않는다(이중 대비 보정 방지). 회전·축소만 필요할 때만 캔버스를 쓴다.
      if (alreadyPreprocessed === true) {
        // 1) 회전 0 · maxDim ≥ 1568px: 디코드·getImageData·재인코딩 0회. 저장된 base64를 즉시 그대로 반환한다.
        if (normRot === 0 && maxDim >= PREPROC_UPLOAD_MAX_DIM) {
          return Promise.resolve(remember(originalDataUrlResult()));
        }
        // 2) 회전(file.rotation) 또는 축소(maxDim 1280 등): 회전·리사이즈만 수행한다(크롭·LUT 재실행 금지).
        return new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            try {
              const w = img.naturalWidth || img.width;
              const h = img.naturalHeight || img.height;
              if (!w || !h) { resolve(remember(originalDataUrlResult())); return; }
              const scale = Math.min(1, maxDim / Math.max(w, h));
              const nw = Math.max(1, Math.round(w * scale));
              const nh = Math.max(1, Math.round(h * scale));
              if (normRot === 0 && nw === w && nh === h) {
                // 이미 maxDim 이하 → 재인코딩 없이 그대로.
                resolve(remember(originalDataUrlResult()));
                return;
              }
              const swap = normRot === 90 || normRot === 270;
              const cw = swap ? nh : nw;
              const ch = swap ? nw : nh;
              const canvas = document.createElement('canvas');
              canvas.width = cw;
              canvas.height = ch;
              const ctx = canvas.getContext('2d', { alpha: false });
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, cw, ch);
              ctx.imageSmoothingEnabled = true;
              try { ctx.imageSmoothingQuality = 'high'; } catch (e) {}
              if (normRot === 0) {
                ctx.drawImage(img, 0, 0, w, h, 0, 0, nw, nh);
              } else {
                ctx.translate(cw / 2, ch / 2);
                ctx.rotate((normRot * Math.PI) / 180);
                ctx.drawImage(img, 0, 0, w, h, -nw / 2, -nh / 2, nw, nh);
              }
              const resizedUrl = canvas.toDataURL('image/jpeg', 0.90);
              canvas.width = 0;
              canvas.height = 0;
              resolve(remember({ format: 'jpeg', base64Data: resizedUrl.split(',')[1] }));
            } catch (e) {
              resolve(remember(originalDataUrlResult()));
            }
          };
          img.onerror = () => { resolve(remember(originalDataUrlResult())); };
          img.src = dataUrl;
        });
      }

      // ---- 구버전 저장분(preprocessed 플래그 없음)·폴백: 기존 전처리 C 경로 그대로 ----
      const canUseCanvasPixels = canUsePreprocCanvasPixels();
      return new Promise((resolve) => {
        const store = (result) => {
          resolve(remember(result));
        };
        const storeOriginalDataUrl = () => {
          store(originalDataUrlResult());
        };
        // 레거시 경로: Canvas 픽셀 API를 쓸 수 없는 환경에서의 기존 회전·리사이즈 동작 그대로.
        const legacyConvert = (img, w, h) => {
          if (normRot === 0 && w <= maxDim && h <= maxDim) { storeOriginalDataUrl(); return; }
          const scale = (w <= maxDim && h <= maxDim) ? 1 : Math.min(1.5, maxDim / Math.max(w, h));
          const nw = Math.min(maxDim, Math.floor(w * scale));
          const nh = Math.min(maxDim, Math.floor(h * scale));
          const swap = normRot === 90 || normRot === 270;
          const cw = swap ? nh : nw;
          const ch = swap ? nw : nh;
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          if (normRot === 0) {
            ctx.drawImage(img, 0, 0, w, h, 0, 0, nw, nh);
          } else {
            const rad = (normRot * Math.PI) / 180;
            ctx.translate(cw / 2, ch / 2);
            ctx.rotate(rad);
            ctx.drawImage(img, 0, 0, w, h, -nw / 2, -nh / 2, nw, nh);
          }
          const resizedUrl = canvas.toDataURL('image/jpeg', 0.90);
          store({ format: 'jpeg', base64Data: resizedUrl.split(',')[1] });
        };
        const img = new Image();
        img.onload = () => {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!canUseCanvasPixels) { legacyConvert(img, w, h); return; }
          try {
            // 1) 회전(file.rotation)을 적용한 작업 캔버스 — 최대변 PREPROC_WORK_MAX_DIM 상한.
            const workScale = Math.min(1, PREPROC_WORK_MAX_DIM / Math.max(w, h));
            const ww = Math.max(1, Math.round(w * workScale));
            const wh = Math.max(1, Math.round(h * workScale));
            const swap = normRot === 90 || normRot === 270;
            const sw = swap ? wh : ww;
            const sh = swap ? ww : wh;
            const srcCanvas = document.createElement('canvas');
            srcCanvas.width = sw;
            srcCanvas.height = sh;
            const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
            srcCtx.fillStyle = '#ffffff';
            srcCtx.fillRect(0, 0, sw, sh);
            if (normRot === 0) {
              srcCtx.drawImage(img, 0, 0, w, h, 0, 0, ww, wh);
            } else {
              const rad = (normRot * Math.PI) / 180;
              srcCtx.translate(sw / 2, sh / 2);
              srcCtx.rotate(rad);
              srcCtx.drawImage(img, 0, 0, w, h, -ww / 2, -wh / 2, ww, wh);
            }
            const srcData = srcCtx.getImageData(0, 0, sw, sh);
            // 2) 자동 여백 크롭: 잉크 행/열 프로파일 bbox + 안전 패딩. 백지·소면적이면 원본 전체(폴백).
            const inkBox = findPreprocInkBBox(srcData.data, sw, sh);
            const cropBox = computePreprocCropBox(inkBox, sw, sh, maxDim);
            const cropX = cropBox ? cropBox.x : 0;
            const cropY = cropBox ? cropBox.y : 0;
            const cropW = cropBox ? cropBox.w : sw;
            const cropH = cropBox ? cropBox.h : sh;
            // 3) 크롭 → 최대변 maxDim 이하로 다운스케일.
            const outSize = computePreprocOutputSize(cropW, cropH, maxDim);
            const outCanvas = document.createElement('canvas');
            outCanvas.width = outSize.w;
            outCanvas.height = outSize.h;
            const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
            outCtx.imageSmoothingEnabled = true;
            try { outCtx.imageSmoothingQuality = 'high'; } catch (e) {}
            outCtx.drawImage(srcCanvas, cropX, cropY, cropW, cropH, 0, 0, outSize.w, outSize.h);
            // 4) 약한 대비 보정 LUT (이진화 금지, 알파 유지) → JPEG 0.90.
            const outData = outCtx.getImageData(0, 0, outSize.w, outSize.h);
            applyPreprocContrast(outData);
            outCtx.putImageData(outData, 0, 0);
            const resizedUrl = outCanvas.toDataURL('image/jpeg', 0.90);
            srcCanvas.width = 0; srcCanvas.height = 0;
            outCanvas.width = 0; outCanvas.height = 0;
            store({ format: 'jpeg', base64Data: resizedUrl.split(',')[1] });
          } catch (e) {
            legacyConvert(img, w, h);
          }
        };
        img.onerror = () => { storeOriginalDataUrl(); };
        img.src = dataUrl;
      });
    }

    // ---- Real API Call for One Page (with retry) ----
    async function callJevApiSingle(file, pageNum, qsList, maxRetries = 3) {
      const assetKey = `survey_page_${pageNum}`;
      // 로그인 + R2 업로드 파일이면 이미지 바이트 대신 { projectId, fileId } 만 보낸다.
      const r2Ref = (typeof scR2RefForFile === 'function') ? scR2RefForFile(file) : null;
      let payload;
      if (r2Ref) {
        payload = {
          model: state.settings.model,
          state: { page: assetKey },
          assets: {
            [assetKey]: {
              type: 'image',
              format: 'jpeg',
            },
          },
          projectId: r2Ref.projectId,
          fileId: r2Ref.fileId,
          questions: buildQuestionsPayloadForPage(pageNum, qsList),
        };
      } else {
        if (!file.dataUrl && typeof scEnsureFileDataUrl === 'function') await scEnsureFileDataUrl(file);
        const { format, base64Data } = await prepareImageForApi(file.dataUrl, 1568, file.rotation, file.preprocessed === true);
        payload = {
          model: state.settings.model,
          state: { page: assetKey },
          assets: {
            [assetKey]: {
              type: 'image',
              format,
              data_base64: base64Data,
            },
          },
          questions: buildQuestionsPayloadForPage(pageNum, qsList),
        };
      }

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const res = await fetch(state.settings.apiEndpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'TypeSafe-Danger-Zone-Images': 'true',
              ...scBuildAuthHeaders(state.settings.apiEndpoint),
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(45000),
          });

          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            if (res.status === 401) {
              const authErr = new Error('로그인이 필요하거나 세션이 만료되었습니다 (HTTP 401). 다시 로그인해 주세요.');
              authErr.noRetry = true;
              throw authErr;
            }
            if ((res.status === 429 || res.status === 529 || res.status >= 500) && attempt < maxRetries) {
              const retryAfter = Number(res.headers.get('retry-after'));
              const delayMs = !isNaN(retryAfter) && retryAfter > 0
                ? Math.min(retryAfter * 1000, 20000)
                : (2000 * Math.pow(2, attempt)) + Math.floor(Math.random() * 400);
              await new Promise(r => setTimeout(r, delayMs));
              continue;
            }
            const httpErr = new Error(`HTTP ${res.status} ${res.statusText}${errText ? ' - ' + errText.slice(0, 120) : ''}`);
            if (res.status >= 400 && res.status < 500 && res.status !== 429) httpErr.noRetry = true;
            throw httpErr;
          }

          const data = await res.json();
          if (typeof scScheduleTypesafeBalanceRefresh === 'function') scScheduleTypesafeBalanceRefresh();
          return data.answers || data.results || data;
        } catch (err) {
          if (!err.noRetry && attempt < maxRetries) {
            await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
            continue;
          }
          throw err;
        }
      }
    }

    async function callClaudeReadPhone(file, hint = '', forceModel = '') {
      const endpoint = (state.settings.apiEndpoint || '').trim().replace(/\/+$/, '');
      if (!endpoint || endpoint === 'https://api.typesafe.ai/v1/classify') return null;
      const r2Ref = (typeof scR2RefForFile === 'function') ? scR2RefForFile(file) : null;
      let imageField;
      if (r2Ref) {
        imageField = { projectId: r2Ref.projectId, fileId: r2Ref.fileId };
      } else {
        if (!file.dataUrl && typeof scEnsureFileDataUrl === 'function') await scEnsureFileDataUrl(file);
        const { format, base64Data } = await prepareImageForApi(file.dataUrl, 1568, file.rotation, file.preprocessed === true);
        imageField = { image: { media_type: `image/${format || 'jpeg'}`, data: base64Data } };
      }
      const res = await fetch(`${endpoint}/read-phone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...scBuildAuthHeaders(endpoint),
        },
        body: JSON.stringify({
          ...imageField,
          hint,
          ...(forceModel ? { forceModel } : {}),
        }),
        signal: AbortSignal.timeout(65000),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return null;
      const conf01 = Math.max(0, Math.min(1, (Number(data.confidence) || 0) / 100));
      const escalated = Boolean(data.escalated);
      const model = data.model ? String(data.model) : (escalated ? 'claude-sonnet-5-6' : 'claude-haiku-5-5');
      if (typeof scScheduleClaudeBalanceRefresh === 'function') scScheduleClaudeBalanceRefresh();
      return { phone: String(data.phone || '판독불가'), confidence: conf01, model, escalated };
    }

    async function callClaudeReadText(file, title = '', hint = '', forceModel = '') {
      const endpoint = (state.settings.apiEndpoint || '').trim().replace(/\/+$/, '');
      if (!endpoint || endpoint === 'https://api.typesafe.ai/v1/classify') return null;
      const r2Ref = (typeof scR2RefForFile === 'function') ? scR2RefForFile(file) : null;
      let imageField;
      if (r2Ref) {
        imageField = { projectId: r2Ref.projectId, fileId: r2Ref.fileId };
      } else {
        if (!file.dataUrl && typeof scEnsureFileDataUrl === 'function') await scEnsureFileDataUrl(file);
        const { format, base64Data } = await prepareImageForApi(file.dataUrl, 1568, file.rotation, file.preprocessed === true);
        imageField = { image: { media_type: `image/${format || 'jpeg'}`, data: base64Data } };
      }
      const res = await fetch(`${endpoint}/read-text`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...scBuildAuthHeaders(endpoint),
        },
        body: JSON.stringify({
          ...imageField,
          title,
          hint,
          ...(forceModel ? { forceModel } : {}),
        }),
        signal: AbortSignal.timeout(65000),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return null;
      const conf01 = Math.max(0, Math.min(1, (Number(data.confidence) || 0) / 100));
      const escalated = Boolean(data.escalated);
      const model = data.model ? String(data.model) : (escalated ? 'claude-sonnet-5-6' : 'claude-haiku-5-5');
      if (typeof scScheduleClaudeBalanceRefresh === 'function') scScheduleClaudeBalanceRefresh();
      return { text: String(data.text || '확인 필요'), confidence: conf01, model, escalated };
    }

    async function callClaudeReadNumber(file, title = '', hint = '', qType = 'number') {
      const endpoint = (state.settings.apiEndpoint || '').trim().replace(/\/+$/, '');
      if (!endpoint || endpoint === 'https://api.typesafe.ai/v1/classify') return null;
      const r2Ref = (typeof scR2RefForFile === 'function') ? scR2RefForFile(file) : null;
      let imageField;
      if (r2Ref) {
        imageField = { projectId: r2Ref.projectId, fileId: r2Ref.fileId };
      } else {
        if (!file.dataUrl && typeof scEnsureFileDataUrl === 'function') await scEnsureFileDataUrl(file);
        const { format, base64Data } = await prepareImageForApi(file.dataUrl, 1568, file.rotation, file.preprocessed === true);
        imageField = { image: { media_type: `image/${format || 'jpeg'}`, data: base64Data } };
      }
      const res = await fetch(`${endpoint}/read-number`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...scBuildAuthHeaders(endpoint),
        },
        body: JSON.stringify({
          ...imageField,
          title,
          hint,
          type: qType === 'age' ? 'age' : 'number',
        }),
        signal: AbortSignal.timeout(65000),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return null;
      const conf01 = Math.max(0, Math.min(1, (Number(data.confidence) || 0) / 100));
      const escalated = Boolean(data.escalated);
      const model = data.model ? String(data.model) : (escalated ? 'claude-sonnet-5-6' : 'claude-haiku-5-5');
      if (typeof scScheduleClaudeBalanceRefresh === 'function') scScheduleClaudeBalanceRefresh();
      return { value: String(data.value || '판독불가'), confidence: conf01, model, escalated, usage: data.usage || null };
    }

    async function callJevApiForPage(file, pageNum, pageQs, maxRetries = 2) {
      return callJevApiSingle(file, pageNum, pageQs, maxRetries);
    }

    // ---- Haiku 5.5 객관식 교차검증 ----
    let haikuCrossCheckRunning = false;

    async function callClaudeVerifyChoices(file, pageQuestions) {
      const endpoint = (state.settings.apiEndpoint || '').trim().replace(/\/+$/, '');
      if (!endpoint || endpoint === 'https://api.typesafe.ai/v1/classify') return null;
      if (!file || (!file.dataUrl && !file.serverFileId)) return null;
      try {
        const r2Ref = (typeof scR2RefForFile === 'function') ? scR2RefForFile(file) : null;
        let imageField;
        if (r2Ref) {
          imageField = { projectId: r2Ref.projectId, fileId: r2Ref.fileId };
        } else {
          if (!file.dataUrl && typeof scEnsureFileDataUrl === 'function') await scEnsureFileDataUrl(file);
          const { format, base64Data } = await prepareImageForApi(file.dataUrl, 1568, file.rotation, file.preprocessed === true);
          imageField = { image: { media_type: 'image/' + (format || 'jpeg'), data: base64Data } };
        }
        const res = await fetch(`${endpoint}/verify-choices`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...scBuildAuthHeaders(endpoint),
          },
          body: JSON.stringify({
            ...imageField,
            questions: (pageQuestions || []).map(q => ({
              id: q.id,
              title: q.title,
              options: q.options || [],
              hint: q.hint || '',
              ...(q.multiSelect ? { multiSelect: true } : {}),
            })),
          }),
          signal: AbortSignal.timeout(65000),
        });
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        if (!data || !data.ok) return null;
        if (typeof scScheduleClaudeBalanceRefresh === 'function') scScheduleClaudeBalanceRefresh();
        return {
          ok: true,
          model: data.model || 'claude-haiku-5-5',
          answers: data.answers || {},
          usage: data.usage || null,
          ...(data.escalated ? { escalated: true, haikuUsage: data.haikuUsage || null, sonnetUsage: data.sonnetUsage || null } : {}),
        };
      } catch (e) {
        return null;
      }
    }

    // 페이지당 통합 판독(/verify-page): 한 페이지의 서로 다른 유형(choice·multiSelect·age·number·phone·text) 문항을
    // 사진 1장 + 호출 1회로 묶어 판독한다. 응답 형태는 callClaudeVerifyChoices와 동일하다.
    async function callClaudeVerifyPage(file, pageQuestions) {
      const endpoint = (state.settings.apiEndpoint || '').trim().replace(/\/+$/, '');
      if (!endpoint || endpoint === 'https://api.typesafe.ai/v1/classify') return null;
      if (!file || (!file.dataUrl && !file.serverFileId)) return null;
      try {
        const r2Ref = (typeof scR2RefForFile === 'function') ? scR2RefForFile(file) : null;
        let imageField;
        if (r2Ref) {
          imageField = { projectId: r2Ref.projectId, fileId: r2Ref.fileId };
        } else {
          if (!file.dataUrl && typeof scEnsureFileDataUrl === 'function') await scEnsureFileDataUrl(file);
          const { format, base64Data } = await prepareImageForApi(file.dataUrl, 1568, file.rotation, file.preprocessed === true);
          imageField = { image: { media_type: 'image/' + (format || 'jpeg'), data: base64Data } };
        }
        const res = await fetch(`${endpoint}/verify-page`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...scBuildAuthHeaders(endpoint),
          },
          body: JSON.stringify({
            ...imageField,
            questions: (pageQuestions || []).map(q => {
              const qType = q.type === 'choice' ? 'choice' : (q.type === 'age' || q.type === 'number' || q.type === 'phone') ? q.type : 'text';
              return {
                id: q.id,
                title: q.title || '',
                type: qType,
                hint: q.hint || '',
                ...(qType === 'choice' ? { options: q.options || [] } : {}),
                ...(qType === 'choice' && q.multiSelect ? { multiSelect: true } : {}),
              };
            }),
          }),
          signal: AbortSignal.timeout(65000),
        });
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        if (!data || !data.ok) return null;
        if (typeof scScheduleClaudeBalanceRefresh === 'function') scScheduleClaudeBalanceRefresh();
        return {
          ok: true,
          model: data.model || 'claude-haiku-5-5',
          answers: data.answers || {},
          usage: data.usage || null,
          costUsd: data.costUsd == null ? null : Number(data.costUsd),
          ...(data.escalated ? { escalated: true, haikuUsage: data.haikuUsage || null, sonnetUsage: data.sonnetUsage || null } : {}),
        };
      } catch (e) {
        return null;
      }
    }

    function formatHaikuSummary(s) {
      const cost = `$${Number(s.estimatedUsd || 0).toFixed(4)}`;
      return `Haiku 반영: ${s.calls}페이지 · 갱신 ${s.updated || 0} (완료 승격 ${s.promoted || 0} · 검수 유지 ${s.keptReview || 0}) · 일치 ${s.agreed} · 불일치 ${s.mismatched} · 토큰 in ${s.inputTokens} / out ${s.outputTokens} · 예상 비용 ${cost}${s.failedPages ? ` · 실패 ${s.failedPages}페이지` : ''}`;
    }

    function formatEtaKorean(sec) {
      const value = Number(sec);
      const rounded = Math.max(0, Number.isFinite(value) ? Math.round(value) : 0);
      if (rounded < 60) {
        return `약 ${Math.max(1, rounded)}초 남음`;
      }
      if (rounded < 3600) {
        const minutes = Math.floor(rounded / 60);
        const seconds = rounded % 60;
        return seconds === 0 ? `약 ${minutes}분 남음` : `약 ${minutes}분 ${seconds}초 남음`;
      }
      const hours = Math.floor(rounded / 3600);
      const minutes = Math.floor((rounded % 3600) / 60);
      return `약 ${hours}시간 ${minutes}분 남음`;
    }

    function renderHaikuSummaryUI() {
      const el = document.getElementById('haikuSummaryLine');
      if (!el) return;
      const s = state.haikuSummary;
      if (!s) {
        el.textContent = '';
        el.classList.add('hidden');
        return;
      }
      el.textContent = formatHaikuSummary(s);
      el.classList.remove('hidden');
    }

    async function runHaikuCrossCheck() {
      if (haikuCrossCheckRunning) return;
      // 응답자별·페이지별로 검수 필요 문항을 모아 페이지당 1회만 호출한다.
      // - 검수 문항이 2개 이상이고 text(noul)/phone이 섞인 페이지는 사진 1장 + 1회 통합 호출(/verify-page)로 판독한다.
      // - number/age는 /verify-page로 보내지 않는다(실측: 숫자 혼합 페이지에서 Sonnet 승격으로 비용 6.17배·오독 발생).
      //   대신 기존 /read-number로 문항별 교차검증하고, 객관식만 있는 페이지는 기존 /verify-choices를 그대로 쓴다.
      const targets = [];
      (state.results || []).forEach(r => {
        const byPage = new Map();
        (state.questions || []).forEach(q => {
          // 객관식 단일선택·복수선택(multiSelect)과 age·number·phone·noul(주관식) 모두 검수 필요 시 대상으로 모은다.
          if (!['choice', 'age', 'number', 'phone', 'noul'].includes(q.type)) return;
          const ans = r.answers ? r.answers[q.id] : null;
          if (!ans) return;
          if (!(ans.needsReview === true || isQuestionNeedsReview(q, ans))) return;
          const file = r.pagesMap ? r.pagesMap[q.page] : null;
          if (!file || file.isBlankPlaceholder || (!file.dataUrl && !file.serverFileId)) return;
          if (!byPage.has(q.page)) byPage.set(q.page, { result: r, page: q.page, file, flagged: [] });
          byPage.get(q.page).flagged.push(q);
        });
        byPage.forEach(t => {
          const flagged = t.flagged || [];
          const choiceQs = flagged.filter(q => q.type === 'choice');
          const hasTextOrPhone = flagged.some(q => q.type === 'noul' || q.type === 'phone');
          const numberQs = flagged.filter(q => q.type === 'age' || q.type === 'number');
          // number/age는 통합 호출에서 빼고(=기존 /read-number 경로) 나머지만 /verify-page로 보낸다.
          const pageQs = flagged.filter(q => q.type !== 'age' && q.type !== 'number');
          if (hasTextOrPhone && pageQs.length >= 2) {
            targets.push({ result: t.result, page: t.page, file: t.file, questions: pageQs, mode: 'verify-page' });
          } else if (choiceQs.length > 0) {
            targets.push({ result: t.result, page: t.page, file: t.file, questions: choiceQs, mode: 'verify-choices' });
          }
          // number/age는 문항별 기존 /read-number로 교차검증한다.
          numberQs.forEach(q => {
            targets.push({ result: t.result, page: t.page, file: t.file, questions: [q], mode: 'read-number' });
          });
          // text/phone 문항 하나만 검수 필요한 페이지는 기존 개별 재판독 흐름에 맡긴다.
        });
      });

      if (!targets.length) {
        showToast('검수 필요한 문항이 없습니다.', 'info');
        return;
      }

      haikuCrossCheckRunning = true;
      const btn = document.getElementById('haikuCrossCheckBtn');
      const progressWrap = document.getElementById('haikuProgressWrap');
      const progressBar = document.getElementById('haikuProgressBar');
      const progressText = document.getElementById('haikuProgressText');
      const totalTargets = targets.length;
      const progressStartedAt = Date.now();
      const updateHaikuProgress = (done) => {
        const pct = totalTargets > 0 ? Math.round((done / totalTargets) * 100) : 0;
        if (progressWrap) progressWrap.classList.remove('hidden');
        if (progressBar) progressBar.style.width = `${pct}%`;
        if (progressText) {
          let etaSuffix = '';
          if (done > 0 && done < totalTargets) {
            const elapsedMs = Math.max(0, Date.now() - progressStartedAt);
            const etaSec = (elapsedMs / done) * (totalTargets - done) / 1000;
            etaSuffix = ` · ${formatEtaKorean(etaSec)}`;
          }
          progressText.textContent = `Haiku 검증 중... ${done}/${totalTargets}페이지 (${pct}%)${etaSuffix}`;
        }
        if (btn) btn.textContent = `Haiku 검증 중 (${done}/${totalTargets})`;
      };
      if (btn) btn.disabled = true;
      updateHaikuProgress(0);
      const summary = { calls: 0, updated: 0, promoted: 0, keptReview: 0, agreed: 0, mismatched: 0, inputTokens: 0, outputTokens: 0, sonnetInputTokens: 0, sonnetOutputTokens: 0, estimatedUsd: 0, failedPages: 0 };
      const choiceThr = Number(state.settings.choiceThreshold) || 0.85;
      const openReviewR = state.reviewIndex >= 0 ? state.results[state.reviewIndex] : null;
      let touchedOpenReview = false;

      try {
        // 동시 4개 병렬 워커 풀: 페이지별 검증 호출을 최대 4개까지 동시에 진행한다.
        const HAIKU_CONCURRENCY = 4;
        let nextIdx = 0;
        let doneCount = 0;
        const workerCount = Math.min(HAIKU_CONCURRENCY, targets.length);
        await Promise.all(Array.from({ length: workerCount }, async () => {
          while (true) {
            const idx = nextIdx++;
            if (idx >= targets.length) break;
            const t = targets[idx];
            const r = t.result;
            try {
              let resp = null;
              if (t.mode === 'verify-page') {
                resp = await callClaudeVerifyPage(t.file, t.questions);
              } else if (t.mode === 'read-number') {
                // /read-number는 문항 1개씩 응답하므로 verify-choices와 같은 answers 맵 형태로 맞춘다.
                const q = t.questions[0];
                const rn = await callClaudeReadNumber(t.file, q.title || '', q.hint || '', q.type);
                if (rn) {
                  resp = {
                    ok: true,
                    model: rn.model,
                    usage: rn.usage || null,
                    answers: {
                      [q.id]: {
                        value: rn.value,
                        confidence: Math.round((Number(rn.confidence) || 0) * 100),
                        model: rn.model,
                        escalated: Boolean(rn.escalated),
                      },
                    },
                  };
                }
              } else {
                resp = await callClaudeVerifyChoices(t.file, t.questions);
              }
              if (!resp || !resp.answers) {
                summary.failedPages++;
                continue;
              }
              summary.calls++;
              const usage = resp.usage || {};
              if (resp.escalated) {
                const hUsage = resp.haikuUsage || {};
                const sUsage = resp.sonnetUsage || {};
                summary.inputTokens += (Number(hUsage.input_tokens) || 0) + (Number(sUsage.input_tokens) || 0);
                summary.outputTokens += (Number(hUsage.output_tokens) || 0) + (Number(sUsage.output_tokens) || 0);
                summary.sonnetInputTokens += Number(sUsage.input_tokens) || 0;
                summary.sonnetOutputTokens += Number(sUsage.output_tokens) || 0;
              } else {
                summary.inputTokens += Number(usage.input_tokens) || 0;
                summary.outputTokens += Number(usage.output_tokens) || 0;
              }

              t.questions.forEach(q => {
                const ans = r.answers[q.id];
                const h = resp.answers[q.id];
                if (!ans || !h) return;
                const haikuVal = (Array.isArray(h.value) ? h.value.join(', ') : String(h.value == null ? '' : h.value)).trim();
                if (!haikuVal) return; // 응답 누락 문항은 기존 답·확률 그대로 유지
                const rawConf = Number(h.confidence);
                const hConf = isNaN(rawConf) ? 0 : Math.max(0, Math.min(1, rawConf / 100));
                // 최초 실행 시에만 기존 Jev 답·확률을 보존한다(재실행 시 덮어쓰지 않음)
                if (ans.jevValue === undefined) ans.jevValue = ans.value;
                if (ans.jevConfidence === undefined) ans.jevConfidence = ans.confidence;
                const jevVal = String(ans.jevValue == null ? '' : ans.jevValue).trim();
                const optList = (q.options || []).map(o => String(o == null ? '' : o).trim());
                let finalVal = haikuVal;
                let keepReview;
                if (q.type !== 'choice') {
                  // 통합 호출(/verify-page)로 판독한 비객관식(age·number·phone·noul) 문항 반영
                  if (q.type === 'age' || q.type === 'number') {
                    const validDigits = /^\d+$/.test(haikuVal);
                    keepReview = !(validDigits && hConf >= choiceThr && !(q.type === 'age' && /^\d$/.test(haikuVal)));
                  } else if (q.type === 'phone') {
                    keepReview = haikuVal.includes('?') || haikuVal === '판독불가' || haikuVal === '미작성' || hConf < choiceThr;
                  } else {
                    keepReview = haikuVal === '확인 필요' || haikuVal === '판독불가' || ((haikuVal !== '없음' && haikuVal !== '미작성') && hConf < choiceThr);
                  }
                  ans.haikuAgreed = (haikuVal === jevVal);
                } else if (q.multiSelect) {
                  // 복수선택: 쉼표로 구분된 보기들(또는 미응답/미체크)을 q.options와 대조해 검증·정규화한다.
                  const normOpt = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
                  const normOpts = optList.map(normOpt);
                  const parseMulti = (rawStr) => {
                    const t = normOpt(rawStr);
                    if (!t) return { value: '', valid: false };
                    if (t === '미응답' || t === '미체크') return { value: '미응답', valid: true };
                    if (t === '판독불가' || t === '복수선택') return { value: t, valid: false };
                    const parts = t.split(/[,，、\/\n]+/).map(s => normOpt(s)).filter(Boolean);
                    if (!parts.length) return { value: '미응답', valid: true };
                    const picked = [];
                    for (const part of parts) {
                      let idx = normOpts.indexOf(part);
                      if (idx < 0) {
                        const stripped = normOpt(part.replace(/[.。)\]]+$/, '').replace(/번$/, ''));
                        idx = normOpts.indexOf(stripped);
                      }
                      if (idx < 0) return { value: t, valid: false };
                      const optVal = optList[idx];
                      if (!picked.includes(optVal)) picked.push(optVal);
                    }
                    if (!picked.length) return { value: '미응답', valid: true };
                    if (picked.every(v => /^-?\d+(\.\d+)?$/.test(v))) picked.sort((a, b) => Number(a) - Number(b));
                    return { value: picked.join(', '), valid: true };
                  };
                  const parsedM = parseMulti(haikuVal);
                  finalVal = parsedM.value;
                  keepReview = !parsedM.valid || hConf < choiceThr;
                  const jevParsed = parseMulti(jevVal);
                  ans.haikuAgreed = parsedM.valid && jevParsed.valid && parsedM.value === jevParsed.value;
                } else {
                  const validHaikuValue = haikuVal === '미응답' || optList.includes(haikuVal);
                  keepReview = haikuVal === '판독불가' || haikuVal === '복수선택' || !validHaikuValue || hConf < choiceThr;
                  ans.haikuAgreed = (haikuVal === jevVal);
                }
                ans.haikuValue = haikuVal;
                ans.haikuConfidence = hConf;
                // Haiku 5.5 결과·확률을 기준으로 답과 확률을 덮어쓴다
                ans.value = finalVal;
                ans.confidence = hConf;
                ans.model = (h && h.model) ? String(h.model) : (resp.model || 'claude-haiku-5-5');
                ans.escalated = Boolean(h && h.escalated);
                // 판독불가·복수선택·보기 외 값·임계값 미만이면 검수 유지, 그 외에는 자동 완료 승격
                ans.needsReview = keepReview;
                summary.updated++;
                if (keepReview) summary.keptReview++; else summary.promoted++;
                if (ans.haikuAgreed) summary.agreed++; else summary.mismatched++;
              });

              recomputeRespondentStatus(r);
              if (openReviewR && r === openReviewR) touchedOpenReview = true;
            } catch (err) {
              summary.failedPages++;
            } finally {
              doneCount++;
              updateHaikuProgress(doneCount);
            }
          }
        }));
      } finally {
        haikuCrossCheckRunning = false;
        if (progressWrap) progressWrap.classList.add('hidden');
        if (btn) { btn.disabled = false; btn.textContent = 'Haiku 교차검증'; }
      }

      const haikuCost = calcClaudeCostUsd('claude-haiku-5-5', {
        input_tokens: summary.inputTokens - summary.sonnetInputTokens,
        output_tokens: summary.outputTokens - summary.sonnetOutputTokens,
      }) || 0;
      const sonnetCost = calcClaudeCostUsd('claude-sonnet-5-6', {
        input_tokens: summary.sonnetInputTokens,
        output_tokens: summary.sonnetOutputTokens,
      }) || 0;
      summary.estimatedUsd = haikuCost + sonnetCost;
      state.haikuSummary = summary;
      if (typeof scMarkResultsFullSync === 'function') scMarkResultsFullSync();
      await saveMetaToLocal();
      renderDashboard();
      if (touchedOpenReview && state.reviewIndex >= 0 && state.results[state.reviewIndex] === openReviewR) {
        updateReviewStatusBadgeUI();
        renderReviewPageContent();
      }

      const msg = formatHaikuSummary(summary);
      if (summary.calls === 0) {
        showToast(`Haiku 교차검증 호출에 실패했습니다. (${summary.failedPages}페이지)` , 'error');
      } else {
        showToast(msg, summary.keptReview > 0 || summary.failedPages > 0 ? 'warning' : 'success');
      }
    }

    let batchAborted = false;
    function abortBatchClassification() {
      batchAborted = true;
      const abortBtn = document.getElementById('abortClassifyBtn');
      if (abortBtn) abortBtn.disabled = true;
      showToast('현재 응답자 처리 후 중단합니다...', 'warning');
    }

    async function applyPageApiResult(apiResult, file, pNum, pageQs, answers, isWorkerProxy) {
      let pageReviewIssue = false;
      for (const q of pageQs) {
        if (q.allowBlank === true && ['choice', 'multi', 'age', 'number'].includes(q.type)) {
          // 1차 Jev의 __has_mark(noul) 확률로 대상자 전용 문항이 확실히 빈칸인지 먼저 확인한다.
          // 응답이 없거나 해석할 수 없으면(null) 기존 판독 로직을 그대로 탄다.
          const rawHasMark = apiResult ? apiResult[`${q.id}__has_mark`] : undefined;
          let hasMarkProb = null;
          if (rawHasMark && typeof rawHasMark === 'object') {
            if (rawHasMark.noul !== undefined || rawHasMark.probability !== undefined || typeof rawHasMark.score === 'number') {
              const parsedMark = Number(rawHasMark.noul ?? rawHasMark.probability ?? rawHasMark.score);
              hasMarkProb = isNaN(parsedMark) ? null : parsedMark;
            }
          } else if (typeof rawHasMark === 'number' && !isNaN(rawHasMark)) {
            hasMarkProb = rawHasMark;
          } else if (typeof rawHasMark === 'string' && rawHasMark.trim() !== '' && !isNaN(Number(rawHasMark))) {
            hasMarkProb = Number(rawHasMark);
          }
          if (hasMarkProb !== null) {
            hasMarkProb = Math.max(0, Math.min(1, hasMarkProb));
          }
          const blankCutoff = Math.min(Number(state.settings.subjThreshold) || 0.30, 0.25);
          if (hasMarkProb !== null && hasMarkProb < blankCutoff) {
            answers[q.id] = {
              value: '미응답',
              confidence: Math.max(0, Math.min(1, 1 - hasMarkProb)),
              page: pNum,
              model: 'jev',
              escalated: false,
              needsReview: false,
            };
            continue;
          }
        }
        if (q.type === 'phone') {
          // 1차 Jev: noul 1질문으로 휴대전화 번호 칸에 손글씨가 있는지만 확인한다.
          // 확실히 없으면(확률 < subjThreshold) Claude 호출 없이 '미작성'으로 처리하고,
          // 있거나 애매하면 Claude(/read-phone)로 바로 직행해 전체 페이지를 판독한다.
          const rawP = apiResult ? apiResult[q.id] : undefined;
          let noulProb = null;
          if (rawP && typeof rawP === 'object') {
            if (rawP.noul !== undefined || rawP.probability !== undefined || typeof rawP.score === 'number') {
              noulProb = Number(rawP.noul ?? rawP.probability ?? rawP.score ?? 0);
              if (isNaN(noulProb)) noulProb = 0;
            }
          } else if (typeof rawP === 'number' && !isNaN(rawP)) {
            noulProb = rawP;
          } else if (typeof rawP === 'string' && rawP.trim() !== '' && !isNaN(Number(rawP))) {
            noulProb = Number(rawP);
          }
          const noulFalse = noulProb !== null && noulProb < state.settings.subjThreshold;
          const noulTrue = noulProb !== null && noulProb >= state.settings.subjThreshold;

          let phoneVal = '판독불가';
          let finalConf = 0;
          let phoneNeedsReview = true;
          let phoneModel = 'jev';
          let phoneEscalated = false;

          if (noulFalse) {
            phoneVal = '미작성';
            finalConf = Math.max(0, Math.min(1, 1 - noulProb));
            phoneNeedsReview = finalConf < state.settings.choiceThreshold;
          } else if (!isWorkerProxy) {
            // Worker를 쓰지 않는 직접 TypeSafe 호출 환경에서도 안전 처리
            phoneVal = noulTrue ? '확인 필요' : '판독불가';
            finalConf = noulProb !== null ? Math.max(0, Math.min(1, noulProb)) : 0;
            phoneNeedsReview = true;
          } else {
            try {
              const fallback = await callClaudeReadPhone(file, q.hint || '');
              if (fallback && fallback.phone) {
                phoneVal = fallback.phone;
                finalConf = fallback.confidence;
                phoneModel = fallback.model || 'claude-haiku-5-5';
                phoneEscalated = Boolean(fallback.escalated);
                phoneNeedsReview = (
                  phoneVal.includes('?') ||
                  phoneVal === '판독불가' ||
                  phoneVal === '미작성' ||
                  finalConf < state.settings.choiceThreshold
                );
              }
            } catch (e) {
              // Claude 폴백 실패 시 '판독불가' / 검수 필요 유지
            }
          }

          if (phoneNeedsReview) pageReviewIssue = true;
          answers[q.id] = { value: phoneVal, confidence: finalConf, page: pNum, model: phoneModel, escalated: phoneEscalated };
          continue;
        }
        if (q.type === 'age' || q.type === 'number') {
          const rawT = apiResult[`${q.id}__tens`];
          const rawO = apiResult[`${q.id}__ones`];
          const parseDigit = (rawD) => {
            if (rawD && typeof rawD === 'object') {
              return {
                v: String(rawD.choice ?? rawD.value ?? rawD.answer ?? '판독불가'),
                c: Number(rawD.confidence ?? rawD.score ?? 0),
              };
            }
            if (rawD !== undefined && rawD !== null) return { v: String(rawD), c: 1 };
            return { v: '판독불가', c: 0 };
          };
          const t = parseDigit(rawT);
          const o = parseDigit(rawO);
          let minConf = Math.min(isNaN(t.c) ? 0 : t.c, isNaN(o.c) ? 0 : o.c);
          let numVal = '판독불가';
          let jevNeedsReview = false;
          if (t.v === '미작성' && o.v === '미작성') {
            numVal = '미작성';
          } else if (/^\d$/.test(t.v) && /^\d$/.test(o.v)) {
            numVal = String(parseInt(`${t.v}${o.v}`, 10));
          } else if (t.v === '미작성' && /^\d$/.test(o.v)) {
            numVal = o.v;
            if (q.type === 'age') jevNeedsReview = true;
          } else {
            jevNeedsReview = true;
          }
          if (numVal === '판독불가' || minConf < state.settings.choiceThreshold) {
            jevNeedsReview = true;
          }

          // Jev 결과가 검수 필요(저신뢰·판독불가·나이 한 자리/미작성)면 Worker 경유 시 Haiku 5.5 → Sonnet 5.6 2차 판독으로 폴백
          const triggerNumberFallback = isWorkerProxy && (
            minConf < state.settings.choiceThreshold ||
            numVal === '판독불가' ||
            (q.type === 'age' && (/^\d$/.test(numVal) || numVal === '미작성'))
          );
          if (triggerNumberFallback) {
            const jevValue = numVal;
            const jevConfidence = minConf;
            let qModel = 'jev';
            let qEscalated = false;
            let qNeedsReview = true;
            let fallbackValue = null;
            let fallbackConfidence = 0;
            try {
              const fallback = await callClaudeReadNumber(file, q.title || '', q.hint || '', q.type);
              if (fallback && fallback.value) {
                fallbackValue = fallback.value;
                const fbConf = Number(fallback.confidence);
                fallbackConfidence = isNaN(fbConf) ? 0 : Math.max(0, Math.min(1, fbConf));
                qModel = fallback.model || 'claude-haiku-5-5';
                qEscalated = Boolean(fallback.escalated);
              }
            } catch (e) {
              // /read-number 실패·타임아웃: Jev 결과 유지, 검수 필요
            }
            if (fallbackValue !== null) {
              numVal = fallbackValue;
              minConf = fallbackConfidence;
              const validDigits = /^\d+$/.test(numVal);
              qNeedsReview = !(
                validDigits &&
                minConf >= state.settings.choiceThreshold &&
                !(q.type === 'age' && /^\d$/.test(numVal))
              );
              if (qNeedsReview) pageReviewIssue = true;
              answers[q.id] = {
                value: numVal,
                confidence: minConf,
                page: pNum,
                model: qModel,
                escalated: qEscalated,
                jevValue,
                jevConfidence,
                needsReview: qNeedsReview,
              };
            } else {
              pageReviewIssue = true;
              answers[q.id] = {
                value: numVal,
                confidence: minConf,
                page: pNum,
                model: 'jev',
                escalated: false,
                needsReview: true,
              };
            }
            continue;
          }
          if (jevNeedsReview) pageReviewIssue = true;
          answers[q.id] = { value: numVal, confidence: minConf, page: pNum, model: 'jev', escalated: false };
          continue;
        }
        if (q.type === 'choice' && q.multiSelect && q.options.length > 0 && q.options.length <= 50) {
          const selected = [];
          let minSelectedConf = 1;
          let maxProb = 0;
          let qNeedsReview = false;
          q.options.forEach((opt, optIdx) => {
            const rawM = apiResult[`${q.id}__m${optIdx}`];
            let prob = 0;
            if (rawM && typeof rawM === 'object') {
              prob = Number(rawM.noul ?? rawM.probability ?? rawM.score ?? rawM.confidence ?? 0);
            } else if (typeof rawM === 'number') {
              prob = rawM;
            }
            if (isNaN(prob)) prob = 0;
            if (prob > maxProb) maxProb = prob;
            if (prob >= 0.5) {
              selected.push(opt);
              if (prob < minSelectedConf) minSelectedConf = prob;
            }
            if (prob >= 0.3 && prob < 0.7) {
              pageReviewIssue = true;
              qNeedsReview = true;
            }
          });
          const multiVal = selected.length > 0 ? selected.join(', ') : '미체크';
          const finalConf = selected.length > 0 ? minSelectedConf : +(1 - maxProb).toFixed(2);
          // '미체크'는 isQuestionNeedsReview 규칙상 항상 검수 필요
          if (selected.length === 0) qNeedsReview = true;
          if (finalConf < state.settings.choiceThreshold) {
            pageReviewIssue = true;
            qNeedsReview = true;
          }
          answers[q.id] = { value: multiVal, confidence: isNaN(finalConf) ? 0 : finalConf, page: pNum, model: 'jev', escalated: false, needsReview: qNeedsReview };
          continue;
        }
        const raw = apiResult[q.id];
        let val = '판독불가';
        let conf = 0;
        if (raw && typeof raw === 'object') {
          val = raw.choice ?? raw.value ?? raw.answer ?? raw.label ?? (raw.noul !== undefined ? (raw.noul >= state.settings.subjThreshold ? '확인 필요' : '없음') : (raw.probability !== undefined ? (raw.probability >= state.settings.subjThreshold ? '확인 필요' : '없음') : '판독불가'));
          conf = Number(raw.confidence ?? raw.score ?? raw.noul ?? raw.probability ?? 0);
        } else if (raw !== undefined && raw !== null) {
          val = String(raw);
          conf = 1;
        }
        let qModel = 'jev';
        let qEscalated = false;
        if (q.type === 'noul' && (raw?.noul !== undefined || raw?.probability !== undefined || typeof raw?.score === 'number')) {
          const prob = Number(raw.noul ?? raw.probability ?? raw.score ?? conf);
          conf = prob;
          val = prob >= state.settings.subjThreshold ? '확인 필요' : '없음';
          if (val === '확인 필요' && isWorkerProxy) {
            try {
              const fallback = await callClaudeReadText(file, q.title || '', q.hint || '');
              if (fallback && fallback.text) {
                val = fallback.text;
                conf = fallback.confidence;
                qModel = fallback.model || 'claude-haiku-5-5';
                qEscalated = Boolean(fallback.escalated);
              }
            } catch (e) {
              // 폴백 실패 시 기존 '확인 필요' 유지
            }
          }
          if (val === '확인 필요' || val === '판독불가' || (val !== '없음' && conf < state.settings.choiceThreshold)) {
            pageReviewIssue = true;
          }
        } else {
          if (raw && typeof raw === 'object' && raw.probabilities && typeof raw.probabilities === 'object') {
            const sortedProbs = Object.values(raw.probabilities).map(Number).filter(n => !isNaN(n)).sort((a, b) => b - a);
            if (sortedProbs.length >= 2 && sortedProbs[1] >= 0.3) {
              pageReviewIssue = true;
            }
          }
          if (conf < state.settings.choiceThreshold || val === '미체크' || val === '중복체크' || val === '판독불가') {
            pageReviewIssue = true;
          }
        }
        answers[q.id] = { value: String(val), confidence: isNaN(conf) ? 0 : conf, page: pNum, model: qModel, escalated: qEscalated };
      }
      return pageReviewIssue;
    }

    // ---- Resume (중단 후 남은 응답자만 이어하기) ----
    let isBatchClassifying = false;

    // 배치 분류가 진행 중일 때는 실수로 탭을 닫거나 새로고침하지 않도록 브라우저 경고를 띄운다.
    function handleBeforeUnload(e) {
      const r2Uploading = typeof scIsR2Uploading === 'function' && scIsR2Uploading();
      if (!isBatchClassifying && !r2Uploading) return;
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);

    function getResumeClassificationInfo() {
      const results = Array.isArray(state.results) ? state.results : [];
      const completedIds = new Set(
        results.filter(r => r && r.respondentId).map(r => r.respondentId)
      );
      const groups = Array.isArray(state.groups) ? state.groups : [];
      const matched = groups.filter(g => g && completedIds.has(g.respondentId));
      return {
        totalGroups: groups.length,
        completedCount: matched.length,
        remainingCount: Math.max(0, groups.length - matched.length),
        hasOverlap: matched.length > 0,
      };
    }

    function updateResumeClassifyButton() {
      const btn = document.getElementById('resumeClassifyBtn');
      if (!btn) return;
      const label = document.getElementById('resumeClassifyBtnLabel');
      const info = getResumeClassificationInfo();
      const shouldShow = info.hasOverlap && info.remainingCount > 0 && !isBatchClassifying;
      btn.classList.toggle('hidden', !shouldShow);
      btn.disabled = isBatchClassifying || info.totalGroups === 0;
      btn.title = `이미 완료된 ${info.completedCount}명은 그대로 두고 남은 ${info.remainingCount}명만 분류합니다`;
      if (label) label.textContent = `남은 ${info.remainingCount}명 이어하기`;
    }

    function resumeBatchClassification() {
      return startBatchClassification({ resume: true });
    }

    // ---- Batch Classification ----
    async function startBatchClassification(options) {
      if (!state.groups.length) return;
      const resume = Boolean(options && options.resume);
      const batchStartMs = Date.now();
      if (resume) {
        const info = getResumeClassificationInfo();
        if (info.remainingCount === 0) {
          showToast('모든 응답자가 이미 완료되어 있습니다.', 'info');
          updateResumeClassifyButton();
          return;
        }
      }
      const btn = document.getElementById('startClassifyBtn');
      const abortBtn = document.getElementById('abortClassifyBtn');
      const panel = document.getElementById('processingPanel');
      const bar = document.getElementById('processingBar');
      const statusText = document.getElementById('processingStatusText');
      const pctText = document.getElementById('processingPercentText');

      const endpoint = (state.settings.apiEndpoint || '').trim();
      const isWorkerProxy = Boolean(endpoint && endpoint !== 'https://api.typesafe.ai/v1/classify');
      const useRealApi = Boolean((state.settings.apiKey && state.settings.apiKey.trim()) || isWorkerProxy);

      batchAborted = false;
      isBatchClassifying = true;
      try {
      btn.disabled = true;
      const resumeBtn = document.getElementById('resumeClassifyBtn');
      if (resumeBtn) resumeBtn.disabled = true;
      updateResumeClassifyButton();
      if (abortBtn) {
        abortBtn.disabled = false;
        abortBtn.classList.remove('hidden');
      }
      panel.classList.remove('hidden');
      if (!resume) {
        state.results = [];
      }

      const total = state.groups.length;
      let apiErrorCount = 0;
      let firstErrorMsg = '';

      if (useRealApi) {
        const concurrency = [4, 8, 12, 16].includes(Number(state.settings.concurrency))
          ? Number(state.settings.concurrency)
          : 8;
        const uniquePages = [...new Set(state.questions.map(q => q.page))];
        const enabledSkipRules = (state.skipRules || []).filter(r =>
          r && r.enabled !== false && r.sourceQuestionId && r.triggerValue && (r.targets || []).length > 0
        );
        const qPageMap = new Map(state.questions.map(q => [q.id, q.page]));
        const sourcePageSet = new Set();
        enabledSkipRules.forEach(r => {
          const sp = qPageMap.get(r.sourceQuestionId);
          if (sp != null) sourcePageSet.add(sp);
        });
        const hasSkipPhase = enabledSkipRules.length > 0 && sourcePageSet.size > 0;

        const groupIds = new Set(state.groups.map(g => g.respondentId));
        const existingResultsById = new Map();
        if (resume) {
          (state.results || []).forEach(r => {
            if (r && r.respondentId) existingResultsById.set(r.respondentId, r);
          });
        }
        const untouchedExistingResults = resume
          ? (state.results || []).filter(r => r && r.respondentId && !groupIds.has(r.respondentId))
          : [];

        const groupStates = state.groups.map((g) => {
          const pagesMap = {};
          g.pages.forEach(p => { pagesMap[p.pageNum] = p.file; });
          if (resume && existingResultsById.has(g.respondentId)) {
            return {
              g,
              pagesMap,
              answers: {},
              hasReviewIssue: false,
              phase1Remaining: 0,
              remaining: 0,
              phase1Pages: [],
              phase2Pages: [],
              phase2Scheduled: true,
              alreadyCompleted: true,
            };
          }
          const answers = {};
          let hasReviewIssue = false;
          const phase1Pages = [];
          const phase2Pages = [];
          uniquePages.forEach((pNum) => {
            const pageQs = state.questions.filter(q => q.page === pNum);
            const file = pagesMap[pNum];
            if (!file || file.isBlankPlaceholder) {
              pageQs.forEach(q => {
                answers[q.id] = { value: '페이지 누락', confidence: 0, page: pNum };
              });
            } else if (hasSkipPhase && !sourcePageSet.has(pNum)) {
              phase2Pages.push({ pNum, file, pageQs });
            } else {
              phase1Pages.push({ pNum, file, pageQs });
            }
          });
          return {
            g,
            pagesMap,
            answers,
            hasReviewIssue,
            phase1Remaining: phase1Pages.length,
            remaining: phase1Pages.length + phase2Pages.length,
            phase1Pages,
            phase2Pages,
            phase2Scheduled: !hasSkipPhase,
          };
        });

        const tasks = [];
        groupStates.forEach((gs, rIdx) => {
          gs.phase1Pages.forEach((pTask) => {
            tasks.push({ rIdx, ...pTask });
          });
        });

        const resultsByGroup = new Array(total).fill(null);
        let completedGroups = 0;
        if (resume) {
          state.groups.forEach((g, rIdx) => {
            const existing = existingResultsById.get(g.respondentId);
            if (existing) {
              resultsByGroup[rIdx] = existing;
              completedGroups++;
            }
          });
        }
        const preservedCount = completedGroups;
        let completedPages = 0;
        let totalPagesToCall = tasks.length + groupStates.reduce((acc, gs) => acc + (hasSkipPhase ? gs.phase2Pages.length : 0), 0);

        const mergeResultsForState = () => {
          const merged = resultsByGroup.filter(Boolean);
          if (untouchedExistingResults.length) merged.push(...untouchedExistingResults);
          return merged;
        };

        const finalizeGroup = (rIdx) => {
          const gs = groupStates[rIdx];
          if (resultsByGroup[rIdx]) return;
          let finalStatus = '완료';
          if (gs.g.missingPages.length > 0) finalStatus = '페이지 누락';
          else if (gs.hasReviewIssue) finalStatus = '검수 필요';
          resultsByGroup[rIdx] = {
            respondentId: gs.g.respondentId,
            pageCount: gs.g.pages.length,
            expectedPages: state.totalPages,
            missingPages: [...gs.g.missingPages],
            pagesMap: gs.pagesMap,
            answers: gs.answers,
            status: finalStatus,
            memo: '',
          };
          completedGroups++;
          state.results = mergeResultsForState();
          if (typeof scMarkResultsFullSync === 'function') scMarkResultsFullSync();
          saveMetaToLocal();
        };

        const schedulePhase2IfReady = (rIdx) => {
          const gs = groupStates[rIdx];
          if (gs.phase2Scheduled || gs.phase1Remaining > 0) return;
          gs.phase2Scheduled = true;
          const { skippedPages } = applySkipRulesForGroup(gs, enabledSkipRules);
          const toRun = [];
          gs.phase2Pages.forEach(pTask => {
            const allQsSkipped = pTask.pageQs.every(q => gs.answers[q.id]?.skippedBy);
            if (skippedPages.has(pTask.pNum) || allQsSkipped) {
              gs.remaining--;
              totalPagesToCall = Math.max(completedPages, totalPagesToCall - 1);
            } else {
              const filteredQs = pTask.pageQs.filter(q => !gs.answers[q.id]?.skippedBy);
              toRun.push({ rIdx, ...pTask, pageQs: filteredQs });
            }
          });
          if (toRun.length) {
            tasks.push(...toRun);
          } else if (gs.remaining === 0) {
            finalizeGroup(rIdx);
          }
        };

        // API 호출할 1단계 페이지가 하나도 없는 응답자 처리
        groupStates.forEach((gs, rIdx) => {
          if (hasSkipPhase && gs.phase1Remaining === 0) {
            schedulePhase2IfReady(rIdx);
          } else if (gs.remaining === 0) {
            finalizeGroup(rIdx);
          }
        });

        const updateProgressUi = () => {
          const pct = totalPagesToCall > 0
            ? Math.round((completedPages / totalPagesToCall) * 100)
            : 100;
          const resumeSuffix = resume ? ` · 이어하기(기존 ${preservedCount}명 유지)` : '';
          const remainingPages = Math.max(0, totalPagesToCall - completedPages);
          const elapsedMs = Math.max(0, Date.now() - batchStartMs);
          const hasEtaSample = completedPages >= 3 || (completedPages >= 1 && elapsedMs >= 2000);
          let etaSuffix = '';
          if (remainingPages > 0 && hasEtaSample) {
            const avgMsPerPage = elapsedMs / completedPages;
            const etaSec = (avgMsPerPage * remainingPages) / 1000;
            etaSuffix = ` · ${formatEtaKorean(etaSec)}`;
          }
          statusText.textContent = `페이지 ${completedPages}/${totalPagesToCall} · 응답자 ${completedGroups}/${total}명 완료${resumeSuffix}${etaSuffix}`;
          bar.style.width = `${pct}%`;
          pctText.textContent = `${pct}%`;
        };
        updateProgressUi();

        let nextTaskIdx = 0;
        let activeWorkers = 0;
        let wakeWaiters = [];
        const notifyWorkers = () => {
          const fns = wakeWaiters;
          wakeWaiters = [];
          fns.forEach(fn => fn());
        };
        const workerCount = Math.min(concurrency, Math.max(1, totalPagesToCall));
        const workers = Array.from({ length: workerCount }, async () => {
          while (!batchAborted) {
            const idx = nextTaskIdx++;
            if (idx >= tasks.length) {
              nextTaskIdx--;
              if (activeWorkers === 0 || completedGroups >= total) break;
              await new Promise(resolve => wakeWaiters.push(resolve));
              continue;
            }
            activeWorkers++;
            const task = tasks[idx];
            const gs = groupStates[task.rIdx];
            try {
              const apiResult = await callJevApiForPage(task.file, task.pNum, task.pageQs);
              const pageIssue = await applyPageApiResult(
                apiResult, task.file, task.pNum, task.pageQs, gs.answers, isWorkerProxy
              );
              if (pageIssue) gs.hasReviewIssue = true;
            } catch (err) {
              apiErrorCount++;
              if (!firstErrorMsg) firstErrorMsg = err.message;
              gs.hasReviewIssue = true;
              task.pageQs.forEach(q => {
                if (!gs.answers[q.id]?.skippedBy) {
                  gs.answers[q.id] = { value: 'API 오류', confidence: 0, page: task.pNum };
                }
              });
            } finally {
              activeWorkers--;
              completedPages++;
              if (!gs.phase2Scheduled) gs.phase1Remaining--;
              gs.remaining--;
              if (!gs.phase2Scheduled && gs.phase1Remaining === 0) {
                schedulePhase2IfReady(task.rIdx);
              }
              if (gs.remaining === 0) finalizeGroup(task.rIdx);
              updateProgressUi();
              notifyWorkers();
            }
          }
        });

        await Promise.all(workers);
      } else {
        const completedIds = resume
          ? new Set((state.results || []).map(r => r && r.respondentId).filter(Boolean))
          : new Set();
        const pendingGroups = resume
          ? state.groups.filter(g => !completedIds.has(g.respondentId))
          : state.groups;
        const alreadyDoneCount = total - pendingGroups.length;
        for (let i = 0; i < pendingGroups.length; i++) {
          if (batchAborted) break;
          const g = pendingGroups[i];
          const pct = Math.round(((alreadyDoneCount + i + 1) / total) * 100);
          statusText.textContent = `(${alreadyDoneCount + i + 1}/${total}) [데모] 응답자 ${g.respondentId} (${g.pages.length}장) 시뮬레이션 중...`;
          bar.style.width = `${pct}%`;
          pctText.textContent = `${pct}%`;

          const pagesMap = {};
          let sampleMeta = null;
          g.pages.forEach(p => {
            pagesMap[p.pageNum] = p.file;
            if (p.file.isSample && p.file.sampleMeta) sampleMeta = p.file.sampleMeta;
          });

          const answers = {};
          let hasReviewIssue = false;

          await new Promise(r => setTimeout(r, 320));
          state.questions.forEach(q => {
            if (!pagesMap[q.page] || pagesMap[q.page].isBlankPlaceholder) {
              answers[q.id] = { value: '페이지 누락', confidence: 0, page: q.page };
              return;
            }
            if (q.type === 'age' || q.type === 'number') {
              const val = sampleMeta && q.type === 'age' ? sampleMeta.age : String(2 + Math.floor(Math.random() * 20));
              const conf = sampleMeta && sampleMeta.lowAgeConf && q.type === 'age'
                ? +(0.64 + Math.random() * 0.14).toFixed(2)
                : +(0.88 + Math.random() * 0.11).toFixed(2);
              answers[q.id] = { value: val, confidence: conf, page: q.page };
              if (conf < state.settings.choiceThreshold) hasReviewIssue = true;
            } else if (q.type === 'phone') {
              answers[q.id] = { value: '010-1234-5678', confidence: 0.92, page: q.page };
            } else if (q.type === 'choice') {
              const val = sampleMeta && sampleMeta[q.id]
                ? sampleMeta[q.id]
                : q.options[Math.floor(Math.random() * q.options.length)];
              const conf = +(0.86 + Math.random() * 0.13).toFixed(2);
              answers[q.id] = { value: val, confidence: conf, page: q.page };
              if (conf < state.settings.choiceThreshold || val === '미체크' || val === '중복체크') {
                hasReviewIssue = true;
              }
            } else {
              const prob = sampleMeta
                ? (sampleMeta.hasSubj ? +(0.68 + Math.random() * 0.25).toFixed(2) : +(0.04 + Math.random() * 0.14).toFixed(2))
                : (Math.random() < 0.3 ? +(0.38 + Math.random() * 0.5).toFixed(2) : +(0.03 + Math.random() * 0.18).toFixed(2));
              const val = prob >= state.settings.subjThreshold ? '확인 필요' : '없음';
              answers[q.id] = { value: val, confidence: prob, page: q.page };
              if (val === '확인 필요') hasReviewIssue = true;
            }
          });

          let finalStatus = '완료';
          if (g.missingPages.length > 0) finalStatus = '페이지 누락';
          else if (hasReviewIssue) finalStatus = '검수 필요';

          state.results.push({
            respondentId: g.respondentId,
            pageCount: g.pages.length,
            expectedPages: state.totalPages,
            missingPages: [...g.missingPages],
            pagesMap,
            answers,
            status: finalStatus,
            memo: '',
          });
          if (typeof scMarkResultsFullSync === 'function') scMarkResultsFullSync();
          saveMetaToLocal();
        }
      }

      if (batchAborted) {
        statusText.textContent = `중단됨: ${state.results.length}명의 결과를 대시보드로 불러옵니다.`;
        showToast(`중단됨: ${state.results.length}명까지의 분류 결과를 저장했습니다.`, 'warning');
      } else if (apiErrorCount > 0) {
        statusText.textContent = `일부 API 호출 오류(${apiErrorCount}건)가 발생했습니다.`;
        showToast(`API 호출 오류: ${firstErrorMsg}`, 'error');
      } else {
        statusText.textContent = useRealApi ? '실제 API 일괄 분류 완료! 대시보드로 이동합니다.' : '데모 일괄 분류 완료! 대시보드로 이동합니다.';
        showToast(`${total}명의 설문 분류가 완료되었습니다.`, 'success');
      }

      setTimeout(() => {
        panel.classList.add('hidden');
        if (abortBtn) abortBtn.classList.add('hidden');
        bar.style.width = '0%';
        isBatchClassifying = false;
        btn.disabled = false;
        updateResumeClassifyButton();
        switchTab(3);
      }, 420);
      } finally {
        isBatchClassifying = false;
      }
    }

    // ---- Model Badge & Escalation Summary ----
    function classifyModelKind(model) {
      const m = String(model || '').trim().toLowerCase();
      if (!m) return '';
      if (m.includes('sonnet')) return 'sonnet';
      if (m.includes('haiku')) return 'haiku';
      if (m.includes('opus')) return 'opus';
      if (m.startsWith('jev') || m.includes('typesafe')) return 'jev';
      return 'other';
    }

    function getModelBadgeInfo(model, escalated) {
      const kind = classifyModelKind(model);
      if (!kind) return null;
      if (kind === 'jev') return { kind, label: 'Jev', cls: 'bg-sky-50 text-sky-700 border-sky-200', escalated: false };
      if (kind === 'haiku') return { kind, label: 'Haiku 5.5', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', escalated: Boolean(escalated) };
      if (kind === 'sonnet') return { kind, label: 'Sonnet 5.6', cls: 'bg-violet-50 text-violet-700 border-violet-200', escalated: Boolean(escalated) };
      if (kind === 'opus') return { kind, label: 'Opus', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200', escalated: Boolean(escalated) };
      return { kind, label: String(model), cls: 'bg-slate-100 text-slate-600 border-slate-200', escalated: Boolean(escalated) };
    }

    function renderModelBadge(ans) {
      if (!ans || !ans.model) return '';
      const info = getModelBadgeInfo(ans.model, ans.escalated);
      if (!info) return '';
      const arrow = info.escalated ? '<span class="ml-0.5 font-bold" aria-label="2차 재판독">↑</span>' : '';
      const title = info.escalated ? '판독 모델 · 2차 재판독(escalated)' : '판독 모델';
      return `<span class="inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none whitespace-nowrap ${info.cls}" title="${title}">${escapeHtml(info.label)}${arrow}</span>`;
    }

    function computeModelSummary(results) {
      const counts = { jev: 0, haiku: 0, sonnet: 0, opus: 0, other: 0 };
      let total = 0;
      let claudeTotal = 0;
      let escalated = 0;
      (results || []).forEach(r => {
        const answers = (r && r.answers) || {};
        Object.values(answers).forEach(ans => {
          if (!ans || !ans.model) return;
          const kind = classifyModelKind(ans.model);
          if (!kind) return;
          total++;
          counts[kind] = (counts[kind] || 0) + 1;
          if (kind !== 'jev') claudeTotal++;
          if (ans.escalated) escalated++;
        });
      });
      const ratio = claudeTotal > 0 ? Math.round((escalated / claudeTotal) * 100) : 0;
      return { counts, total, claudeTotal, escalated, ratio };
    }

    function buildModelSummaryText(results) {
      const summary = computeModelSummary(results);
      if (summary.total === 0) return '';
      const parts = [];
      if (summary.counts.jev) parts.push(`Jev ${summary.counts.jev}`);
      if (summary.counts.haiku) parts.push(`Haiku ${summary.counts.haiku}`);
      if (summary.counts.sonnet) parts.push(`Sonnet 5.6 ${summary.counts.sonnet}`);
      if (summary.counts.opus) parts.push(`Opus ${summary.counts.opus}`);
      if (summary.counts.other) parts.push(`기타 ${summary.counts.other}`);
      const base = parts.join(' · ');
      return summary.claudeTotal > 0 ? `${base} (2차 재판독 ${summary.ratio}%)` : base;
    }

    function renderModelSummaryUI() {
      const summaryText = buildModelSummaryText(state.results);
      ['modelSummaryLine', 'reviewModelSummary'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = summaryText;
        el.classList.toggle('hidden', !summaryText);
      });
    }
