const LRCLIB_ORIGIN = "https://lrclib.net";
const ALLOWED_PATHS = new Set(["/api/search", "/api/get"]);

export async function onRequest(context) {
    const { request } = context;

    if (request.method === "OPTIONS") {
        return new Response(null, { status: 204 });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
            status: 405,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    const incomingUrl = new URL(request.url);
    const rawPath = incomingUrl.pathname.startsWith("/lrclib")
        ? incomingUrl.pathname.slice(7) || "/"
        : incomingUrl.pathname;

    if (!ALLOWED_PATHS.has(rawPath)) {
        return new Response(JSON.stringify({ error: "Path not allowed" }), {
            status: 403,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    const targetUrl = `${LRCLIB_ORIGIN}${rawPath}${incomingUrl.search}`;
    const upstreamResp = await fetch(targetUrl, {
        method: request.method,
        headers: {
            Accept: "application/json",
            "User-Agent": "VocalSeparate/1.0 (+https://github.com/AClouDitation/vocal-separate)",
        },
    });

    const respHeaders = new Headers(upstreamResp.headers);
    if (upstreamResp.ok) {
        respHeaders.set("Cache-Control", "public, max-age=300");
    }

    return new Response(upstreamResp.body, {
        status: upstreamResp.status,
        statusText: upstreamResp.statusText,
        headers: respHeaders,
    });
}
