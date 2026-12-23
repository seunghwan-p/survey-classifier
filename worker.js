const CLAUDE_FETCH_TIMEOUT_MS = 30000; // /read-phone, /read-text (Haiku/Sonnet 호출당 30초)
const EXTRACT_TEMPLATE_FETCH_TIMEOUT_MS = 45000; // /extract-template (다중 페이지 이미지 분석 45초)

// Claude API 호출이 길어질 때 Worker가 무한 대기하지 않도록 AbortController로 타임아웃을 건다.
async function fetchWithTimeout(url, options, timeoutMs) {
  const canAbort = typeof AbortController === "function" && typeof setTimeout === "function";
  const controller = canAbort ? new AbortController() : null;
  let timer = null;
  if (controller) {
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }
  try {
    return await fetch(url, controller ? { ...options, signal: controller.signal } : { ...options });
  } catch (err) {
    const aborted = Boolean(
      err && (err.name === "AbortError" || (controller && controller.signal && controller.signal.aborted))
    );
    if (aborted) {
      const seconds = Math.round(timeoutMs / 1000);
      const timeoutErr = new Error(`Claude API 응답 시간 초과 (${seconds}초)`);
      timeoutErr.status = 504;
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export default {
  async fetch(request, env) {
    const ALLOWED_ORIGIN = "https://seunghwan-p.github.io";

    const origin = request.headers.get("Origin");
    if (origin !== ALLOWED_ORIGIN) {
      return new Response("Forbidden", { status: 403 });
    }

    const corsHeaders = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, TypeSafe-Danger-Zone-Images, X-Access-Pin, X-Verify-Only",
    };

    // 브라우저의 OPTIONS 프리플라이트 요청 허용 (405 방지)
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders });
    }

    // 접속 비밀번호(ACCESS_PIN) 시크릿이 설정되어 있으면 헤더 검증
    if (env.ACCESS_PIN) {
      const pin = request.headers.get("X-Access-Pin") || "";
      if (pin !== env.ACCESS_PIN) {
        return new Response(JSON.stringify({ error: "Unauthorized: Invalid access PIN" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 잠금 화면 전용 비밀번호 확인 요청 (API 크레딧 소모 없음)
    if (request.headers.get("X-Verify-Only") === "true") {
      return new Response(JSON.stringify({ ok: true, pinConfigured: Boolean(env.ACCESS_PIN) }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const url = new URL(request.url);

    // 공통 Claude 이미지 판독 호출 헬퍼 (JSON 응답 파싱 포함, effort 기본값 사용)
    const callClaudeJson = async ({ model, maxTokens, img, prompt }) => {
      const resp = await fetchWithTimeout("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": env.ANTHROPIC_API_KEY,
          "anthropic-version": "2026-10-21",
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          messages: [{
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: img.media_type || "image/jpeg",
                  data: img.data,
                },
              },
              {
                type: "text",
                text: prompt,
              },
            ],
          }],
        }),
      }, CLAUDE_FETCH_TIMEOUT_MS);

      const text = await resp.text();
      if (!resp.ok) {
        const err = new Error(`Claude API 오류 (${resp.status})`);
        err.status = resp.status;
        err.detail = text;
        throw err;
      }

      const data = JSON.parse(text);
      const rawText = (data.content || [])
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim()
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();

      return { parsed: JSON.parse(rawText), model: data.model || model, usage: data.usage || null };
    };

    // 휴대전화 번호 2단계 판독 엔드포인트 (1차 Haiku 5.5 -> 불확실 시 2차 Sonnet 5.6)
    if (url.pathname === "/read-phone") {
      if (!env.ANTHROPIC_API_KEY) {
        return new Response(JSON.stringify({ error: "Worker에 ANTHROPIC_API_KEY 시크릿이 설정되어 있지 않습니다." }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      try {
        const reqData = await request.json();
        const img = reqData && reqData.image;
        if (!img || !img.data) {
          return new Response(JSON.stringify({ error: "이미지 데이터가 필요합니다." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const hintLine = reqData.hint ? `\n추가 힌트: ${String(reqData.hint).slice(0, 200)}` : "";
        // 선택적 강제 모델(재판독 버튼용). 화이트리스트 외 값은 무시하고 기존 1차 Haiku 5.5 → 2차 Sonnet 5.6 흐름을 유지한다.
        const FORCE_MODEL_WHITELIST = ["claude-sonnet-5-6"];
        const forceModel = reqData && FORCE_MODEL_WHITELIST.includes(reqData.forceModel) ? reqData.forceModel : null;
        const firstModel = forceModel || "claude-haiku-5-5";
        const phonePrompt = `설문지 휴대전화 번호 칸 이미지입니다. 손글씨로 적힌 010 휴대전화 번호를 정확히 읽어 JSON 객체 하나만 출력하세요.${hintLine}

출력 형식(JSON 외 설명·마크다운 금지):
{"phone":"010-XXXX-YYYY","confidence":95}

규칙:
- 번호가 아예 비어 있으면 {"phone":"미작성","confidence":98}
- 010-XXXX-YYYY 하이픈 포함 13자로 출력하세요. (앞자리가 .010 또는 010으로 시작하면 010으로 정규화)
- 정말 판독이 불확실한 자리만 ?로 표기하고 confidence를 낮추세요(예: 65).`;

        const normalizePhoneResult = (parsed) => ({
          phone: String(parsed.phone || "판독불가").trim() || "판독불가",
          confidence: Number(parsed.confidence ?? 0),
        });

        let result = null;
        let usedModel = "claude-haiku-5-5";
        let escalated = false;
        let needEscalate = false;

        try {
          const haikuRes = await callClaudeJson({
            model: firstModel,
            maxTokens: forceModel ? 512 : 256,
            img,
            prompt: phonePrompt,
          });
          result = normalizePhoneResult(haikuRes.parsed);
          usedModel = haikuRes.model;
          const isValidPhone = /^010-\d{4}-\d{4}$/.test(result.phone);
          if (forceModel) {
            escalated = true;
            needEscalate = false;
          } else {
            needEscalate = result.phone === "미작성"
              ? result.confidence < 85
              : (!isValidPhone || result.confidence < 90);
          }
        } catch (haikuErr) {
          // Haiku 응답 JSON 파싱 실패 등에서는 Sonnet으로 폴백 시도, API 4xx/5xx는 그대로 반환 가능하되 500 계열은 폴백
          if (haikuErr.status && haikuErr.status < 500) {
            return new Response(JSON.stringify({ error: haikuErr.message, detail: haikuErr.detail }), {
              status: haikuErr.status,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
          needEscalate = true;
        }

        if (needEscalate) {
          try {
            const sonnetRes = await callClaudeJson({
              model: "claude-sonnet-5-6",
              maxTokens: 512,
              img,
              prompt: phonePrompt,
            });
            result = normalizePhoneResult(sonnetRes.parsed);
            usedModel = sonnetRes.model;
            escalated = true;
          } catch (sonnetErr) {
            if (!result) {
              return new Response(JSON.stringify({ error: sonnetErr.message, detail: sonnetErr.detail }), {
                status: sonnetErr.status || 500,
                headers: { ...corsHeaders, "Content-Type": "application/json" },
              });
            }
          }
        }

        return new Response(JSON.stringify({
          ok: true,
          phone: result.phone,
          confidence: result.confidence,
          model: usedModel,
          escalated,
        }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: `휴대전화 판독 실패: ${err.message}` }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 주관식 손글씨 2단계 판독 엔드포인트 (1차 Haiku 5.5 -> 불확실 시 2차 Sonnet 5.6)
    if (url.pathname === "/read-text") {
      if (!env.ANTHROPIC_API_KEY) {
        return new Response(JSON.stringify({ error: "Worker에 ANTHROPIC_API_KEY 시크릿이 설정되어 있지 않습니다." }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      try {
        const reqData = await request.json();
        const img = reqData && reqData.image;
        if (!img || !img.data) {
          return new Response(JSON.stringify({ error: "이미지 데이터가 필요합니다." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const titleLine = reqData.title ? `\n문항: ${String(reqData.title).slice(0, 200)}` : "";
        const hintLine = reqData.hint ? `\n추가 힌트: ${String(reqData.hint).slice(0, 200)}` : "";
        // 선택적 강제 모델(재판독 버튼용). 화이트리스트 외 값은 무시하고 기존 1차 Haiku 5.5 → 2차 Sonnet 5.6 흐름을 유지한다.
        const FORCE_MODEL_WHITELIST = ["claude-sonnet-5-6"];
        const forceModel = reqData && FORCE_MODEL_WHITELIST.includes(reqData.forceModel) ? reqData.forceModel : null;
        const firstModel = forceModel || "claude-haiku-5-5";
        const textPrompt = `설문지 페이지 이미지입니다. 주관식 서술 칸에 응답자가 적은 손글씨 내용을 정확히 읽어 JSON 객체 하나만 출력하세요.${titleLine}${hintLine}

출력 형식(JSON 외 설명·마크다운 금지):
{"text":"읽은 손글씨 내용","confidence":90}

규칙:
- 손글씨가 전혀 없고 비어 있거나 취소선/아무 의미 없는 점·선만 있으면 {"text":"없음","confidence":98}
- 인쇄된 안내 문구나 질문 제목은 제외하고 응답자가 직접 적은 손글씨만 그대로 옮기세요.
- 줄바꿈이 있으면 공백 한 칸으로 이어 적으세요.
- 알아보기 어려운 글자가 일부 있으면 추정하되 confidence를 낮추세요(예: 65).`;

        const normalizeTextResult = (parsed) => ({
          text: String(parsed.text || "확인 필요").trim() || "확인 필요",
          confidence: Number(parsed.confidence ?? 0),
        });

        let result = null;
        let usedModel = "claude-haiku-5-5";
        let escalated = false;
        let needEscalate = false;

        try {
          const haikuRes = await callClaudeJson({
            model: firstModel,
            maxTokens: 1024,
            img,
            prompt: textPrompt,
          });
          result = normalizeTextResult(haikuRes.parsed);
          usedModel = haikuRes.model;
          if (forceModel) {
            escalated = true;
            needEscalate = false;
          } else {
            needEscalate = result.text === "판독불가"
              || result.text === "확인 필요"
              || result.text.includes("?")
              || result.confidence < 85;
          }
        } catch (haikuErr) {
          if (haikuErr.status && haikuErr.status < 500) {
            return new Response(JSON.stringify({ error: haikuErr.message, detail: haikuErr.detail }), {
              status: haikuErr.status,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
          needEscalate = true;
        }

        if (needEscalate) {
          try {
            const sonnetRes = await callClaudeJson({
              model: "claude-sonnet-5-6",
              maxTokens: 1024,
              img,
              prompt: textPrompt,
            });
            result = normalizeTextResult(sonnetRes.parsed);
            usedModel = sonnetRes.model;
            escalated = true;
          } catch (sonnetErr) {
            if (!result) {
              return new Response(JSON.stringify({ error: sonnetErr.message, detail: sonnetErr.detail }), {
                status: sonnetErr.status || 500,
                headers: { ...corsHeaders, "Content-Type": "application/json" },
              });
            }
          }
        }

        return new Response(JSON.stringify({
          ok: true,
          text: result.text,
          confidence: result.confidence,
          model: usedModel,
          escalated,
        }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: `주관식 판독 실패: ${err.message}` }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // Claude Sonnet 5.6 기반 설문 템플릿 자동 생성 엔드포인트
    if (url.pathname === "/extract-template") {
      if (!env.ANTHROPIC_API_KEY) {
        return new Response(JSON.stringify({ error: "Worker에 ANTHROPIC_API_KEY 시크릿이 설정되어 있지 않습니다." }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      try {
        const reqData = await request.json();
        const pages = Array.isArray(reqData.pages) ? reqData.pages : [];
        if (pages.length === 0 || pages.length > 40) {
          return new Response(JSON.stringify({ error: "1~40페이지 범위의 설문지 이미지를 전달해 주세요." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const contentBlocks = [];
        for (const p of pages) {
          contentBlocks.push({ type: "text", text: `=== 페이지 ${p.page} ===` });
          contentBlocks.push({
            type: "image",
            source: {
              type: "base64",
              media_type: p.media_type || "image/jpeg",
              data: p.data,
            },
          });
        }
        contentBlocks.push({
          type: "text",
          text: `위 ${pages.length}페이지 분량의 설문지 스캔본을 분석해 Jev Survey Classifier용 템플릿 JSON만 출력하세요.

출력 스키마(JSON 외 다른 설명 텍스트/마크다운 금지):
{
  "totalPages": ${pages.length},
  "questions": [
    {
      "id": "q1",
      "title": "1. 성별",
      "page": 1,
      "type": "choice",
      "options": ["남성", "여성"],
      "multiSelect": false,
      "hint": "",
      "allowBlank": false
    }
  ],
  "skipRules": [
    {
      "sourceQuestionId": "q1",
      "operator": "equals",
      "triggerValue": "1",
      "targetType": "page",
      "targets": ["2"],
      "label": "해당없음",
      "note": "인쇄된 이동 안내 요약(있을 때만)"
    }
  ]
}

규칙:
1. type은 반드시 "choice", "age", "number", "phone", "noul" 중 하나만 사용하세요.
2. 객관식 단일 선택은 type="choice", multiSelect=false.
3. "모두 선택", "복수 응답" 문항은 type="choice", multiSelect=true.
4. 만 나이/연령 손글씨 입력 칸은 type="age", options=[].
5. 010 휴대전화 번호 손글씨 칸은 type="phone", options=[], hint="휴대전화 번호 칸의 손글씨 번호(010이 생략되고 8자리만 적혀 있어도 010-XXXX-YYYY)를 읽으세요."로 만드세요.
6. 건의사항·개선사항 등 자유 서술 주관식 칸은 type="noul", prompt="... 칸에 손글씨가 적혀 있습니까?" 포함.
7. 인원수·지출금액처럼 두 자리 이하 손글씨 숫자를 적는 입력 칸은 "기입함/미기입" choice로 만들지 말고 type="number", options=[]로 만드세요. 금액이 "( )만 ( )천원"처럼 여러 단위 칸으로 나뉘어 있으면 각 단위 칸마다 별도 문항(예: "13. 교통비 (만원)", "13. 교통비 (천원)")으로 생성하고, hint에 읽어야 할 행·칸 위치와 빈칸/0 처리 기준(예: "교통비 행의 ( )만 칸 숫자만 읽고, 0이 적혀 있으면 0, 칸이 비어 있거나 가로선만 있으면 미작성으로 판단하세요.")을 넣어 주세요.
8. 객관식(type="choice") options 규칙: 각 보기 앞에 번호(1, 2, ①, ②, 1점, 2점 등)가 붙어 있으면 긴 한글 설명을 쓰지 말고 숫자 문자열만(["1", "2", "3", ...]) 출력하세요(예: ①~⑤ 척도 -> ["1", "2", "3", "4", "5"], 1점~10점 -> ["1", "2", ..., "10"], 19개 지역 -> ["1", ..., "19"]). 번호가 아예 없는 체크박스(예: [ ] 남성 [ ] 여성, [ ] 동의함 [ ] 동의하지 않음)만 짧은 한글 보기명을 그대로 출력하고, 보기 안에 쉼표(,)가 있으면 가운뎃점(·)으로 치환하세요. 번호만 출력한 문항은 hint에 "인쇄된 보기 번호·글자 위에 겹쳐 그린 작은 체크(✓·V)·동그라미·빗금 등 모든 표시를 포함해 해당 번호를 선택하세요."를 넣어 주세요.
9. 문항 id 네이밍 규칙: id는 반드시 "p{페이지}_{페이지내순번}" 형식으로 만드세요(1부터 시작). 예: 2페이지의 첫 문항은 "p2_1", 두 번째는 "p2_2". 페이지마다 순번은 1부터 다시 시작합니다.
10. 분기(건너뛰기) 규칙: 이 페이지에 "① 있다 → 3-2로 이동, ② 없다 → 4 학생지도로 이동" 같은 인쇄된 이동 안내가 있으면, **응답하지 않고 건너뛸(해당없음 처리할) 문항들만** skipRules 배열에 추출하세요.
    - 매우 중요: targets는 "이동해서 응답할 목적지 문항"이 아니라, **그 조건일 때 생략되어 빈칸으로 남는 문항들**입니다! 바로 다음 문항으로 이어지는 정상 진행(예: "① 있다 → 3-2로 이동")은 skipRule로 만들지 마세요(단, "① 있다 → 3-2, ② 없다 → 3-4"처럼 ① 응답자도 건너뛰는 문항이 있으면 그 생략 문항만 targets=["p10_4"]로 넣으세요).
    - label은 항상 "해당없음"으로 고정하세요("있다", "없다" 같은 보기 이름을 넣지 마세요).
    - "응답 후 ○번으로 이동"이나 triggerValue="any" 같은 무조건 이동은 skipRules에 넣지 마세요.
    - sourceQuestionId는 방금 생성한 questions의 id를 쓰고, targetType="page"는 그 **페이지 전체**가 통째로 생략될 때만 쓰세요(절대 현재 페이지 번호나 임의 숫자를 넣지 말고, 한 페이지 안의 일부 문항만 건너뛸 때는 targetType="question"을 쓰세요).
    - 이동 안내가 없으면 "skipRules": []로 두세요.
11. 대상자 전용(선택 응답) 문항 allowBlank: 페이지 상단·문항 앞·섹션 제목·안내 문구에 "기숙사 이용학생만 응답", "※ 해당자만 작성", "○○ 경험자만 응답", "이용자만 체크", "해당하는 경우에만 응답", "선택 응답", "건너뛰고 다음 문항으로" 등의 안내가 붙어 **특정 대상자만 답해 빈칸일 수 있는 문항**이면 그 문항 객체에 "allowBlank": true를 넣으세요. 일반 필수 문항이면 "allowBlank": false로 두세요(또는 생략). 이는 인쇄된 이동 안내를 추출하는 skipRules와 별개로, 해당되지 않는 응답자가 문항 전체를 비워 두는 경우를 자동 감지하기 위한 표시입니다.
12. JSON 객체 하나만 반환하세요.`,
        });

        const claudeResp = await fetchWithTimeout("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": env.ANTHROPIC_API_KEY,
            "anthropic-version": "2026-10-21",
          },
          body: JSON.stringify({
            model: "claude-sonnet-5-6",
            max_tokens: 4096,
            messages: [{ role: "user", content: contentBlocks }],
          }),
        }, EXTRACT_TEMPLATE_FETCH_TIMEOUT_MS);

        const claudeText = await claudeResp.text();
        if (!claudeResp.ok) {
          return new Response(JSON.stringify({ error: `Claude API 오류 (${claudeResp.status})`, detail: claudeText }), {
            status: claudeResp.status,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const claudeData = JSON.parse(claudeText);
        const rawText = (claudeData.content || [])
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();

        const cleaned = rawText
          .replace(/^```json\s*/i, "")
          .replace(/^```\s*/i, "")
          .replace(/\s*```$/, "")
          .trim();

        const templateObj = JSON.parse(cleaned);
        // allowBlank는 명시된 경우 boolean으로 안전하게 보존하고, 없으면 생략 상태를 유지한다.
        if (templateObj && Array.isArray(templateObj.questions)) {
          templateObj.questions.forEach((q) => {
            if (q && typeof q === "object" && q.allowBlank !== undefined) {
              q.allowBlank = Boolean(q.allowBlank);
            }
          });
        }
        return new Response(JSON.stringify({
          ok: true,
          model: claudeData.model || "claude-sonnet-5-6",
          usage: claudeData.usage || null,
          template: templateObj,
        }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: `템플릿 추출 실패: ${err.message}` }), {
          status: err.isTimeout ? 504 : 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 객관식 교차검증 엔드포인트 (claude-haiku-5-5 고정, 2차 Sonnet 에스컬레이션 없음)
    if (url.pathname === "/verify-choices") {
      if (!env.ANTHROPIC_API_KEY) {
        return new Response(JSON.stringify({ ok: false, error: "Worker에 ANTHROPIC_API_KEY 시크릿이 설정되어 있지 않습니다." }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      try {
        const reqData = await request.json();
        const img = reqData && reqData.image;
        if (!img || !img.data) {
          return new Response(JSON.stringify({ ok: false, error: "이미지 데이터가 필요합니다." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const questions = Array.isArray(reqData.questions) ? reqData.questions : [];
        if (questions.length === 0 || questions.length > 30) {
          return new Response(JSON.stringify({ ok: false, error: "1~30개 범위의 객관식 문항을 전달해 주세요." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const sanitizedQuestions = questions.map((q) => ({
          id: String(q && q.id != null ? q.id : ""),
          title: q && q.title != null ? String(q.title).slice(0, 300) : "",
          options: Array.isArray(q && q.options) ? q.options.slice(0, 50).map((o) => String(o).slice(0, 100)) : [],
          hint: q && q.hint != null ? String(q.hint).slice(0, 300) : "",
        }));

        const verifyPrompt = `설문지 스캔 페이지 이미지입니다. 아래 요청된 객관식 문항 각각에 대해 응답자가 실제로 표시한 체크(✓, V), 동그라미(○), 칠해진 보기를 정확히 판독해 JSON 객체 하나만 출력하세요.\n\n문항 목록(JSON):\n${JSON.stringify(sanitizedQuestions, null, 2)}\n\n출력 형식(JSON 외 설명·마크다운 금지):\n{"answers":{"<id>":{"value":"<option|미응답|복수선택|판독불가>","confidence":0}}}\n\n규칙:\n- 각 문항은 반드시 해당 문항의 options 목록에 있는 정확한 보기 문자열 하나를 value로 고르세요(목록에 없는 문자열을 새로 만들지 마세요).\n- 전혀 표시가 없으면 value는 "미응답", confidence는 높게(예: 95) 주세요.\n- 두 개 이상의 보기에 표시가 있으면 value는 "복수선택"으로 주세요.\n- 흐리거나 겹쳐서 불분명하면 가장 유력한 보기를 고르되 confidence를 낮추세요(0~100, 예: 55).\n- 아예 판독할 수 없으면 value는 "판독불가", confidence는 0으로 주세요.\n- 요청된 모든 문항 id를 빠짐없이 answers에 넣으세요.\n- 순수 JSON 객체만 출력하고 설명이나 코드펜스를 붙이지 마세요.`;

        const claudeRes = await callClaudeJson({
          model: "claude-haiku-5-5",
          maxTokens: 2048,
          img,
          prompt: verifyPrompt,
        });

        const parsedObj = claudeRes.parsed && typeof claudeRes.parsed === "object" ? claudeRes.parsed : {};
        const rawAnswers = parsedObj.answers && typeof parsedObj.answers === "object" ? parsedObj.answers : {};
        const answers = {};
        for (const q of sanitizedQuestions) {
          const raw = rawAnswers[q.id];
          let value = "판독불가";
          let confidence = 0;
          if (raw && typeof raw === "object") {
            value = String(raw.value == null ? "" : raw.value).trim() || "판독불가";
            const c = Number(raw.confidence);
            confidence = Number.isFinite(c) ? Math.max(0, Math.min(100, c)) : 0;
          } else if (typeof raw === "string") {
            value = raw.trim() || "판독불가";
          }
          answers[q.id] = { value, confidence };
        }

        return new Response(JSON.stringify({
          ok: true,
          model: claudeRes.model || "claude-haiku-5-5",
          answers,
          usage: claudeRes.usage || null,
        }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch (err) {
        const status = err && err.isTimeout ? 504 : (err && err.status && err.status >= 400 ? 502 : 500);
        const payload = { ok: false, error: `객관식 검증 실패: ${err.message}` };
        if (err && err.detail) payload.detail = err.detail;
        return new Response(JSON.stringify(payload), {
          status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 기본 경로: TypeSafe System One API 프록시
    const body = await request.text();

    try {
      const apiResponse = await fetch("https://api.typesafe.ai/v1/systemone", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${env.TYPESAFE_API_KEY}`,
          "TypeSafe-Danger-Zone-Images": "true",
        },
        body,
      });

      const responseBody = await apiResponse.text();
      return new Response(responseBody, {
        status: apiResponse.status,
        headers: {
          ...corsHeaders,
          "Content-Type": apiResponse.headers.get("Content-Type") || "application/json",
        },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  },
};
