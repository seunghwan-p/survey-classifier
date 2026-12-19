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

    // 잠금 화면 전용 비밀번호 확인 요청 (TypeSafe API 크레딧 소모 없음)
    if (request.headers.get("X-Verify-Only") === "true") {
      return new Response(JSON.stringify({ ok: true, pinConfigured: Boolean(env.ACCESS_PIN) }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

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
