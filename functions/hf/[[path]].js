const DEFAULT_HF_ORIGIN = "https://aclouditation-vocal-separate-gpu.hf.space";
const ALLOWED_PREFIXES = ["/gradio_api/", "/config", "/info"];

const STRIP_REQUEST_HEADERS = new Set([
    "host",
    "origin",
    "referer",
    "cf-connecting-ip",
    "cf-ipcountry",
    "cf-ray",
    "cf-visitor",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "x-real-ip",
]);

function isAllowedPath(pathname) {
    return ALLOWED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

export async function onRequest(context) {
    const { request, env } = context;

    if (request.method === "OPTIONS") {
        return new Response(null, {
            status: 204,
            headers: {
                "Access-Control-Allow-Origin": request.headers.get("Origin") || "*",
                "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type, Authorization",
                "Access-Control-Max-Age": "86400",
            },
        });
    }

    const incomingUrl = new URL(request.url);
    const rawPath = incomingUrl.pathname.startsWith("/hf")
        ? incomingUrl.pathname.slice(3) || "/"
        : incomingUrl.pathname;

    if (!isAllowedPath(rawPath)) {
        return new Response(JSON.stringify({ error: "Path not allowed" }), {
            status: 403,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    const upstreamOrigin = (env.HF_SPACE_ORIGIN || DEFAULT_HF_ORIGIN).trim().replace(/\/+$/, "");
    const targetUrl = `${upstreamOrigin}${rawPath}${incomingUrl.search}`;

    const upstreamHeaders = new Headers();
    for (const [k, v] of request.headers.entries()) {
        if (!STRIP_REQUEST_HEADERS.has(k.toLowerCase())) {
            upstreamHeaders.set(k, v);
        }
    }

    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const upstreamResp = await fetch(targetUrl, {
        method: request.method,
        headers: upstreamHeaders,
        body: hasBody ? request.body : undefined,
        redirect: "follow",
    });

    const respHeaders = new Headers(upstreamResp.headers);
    const contentType = respHeaders.get("content-type") || "";
    if (contentType.includes("text/event-stream")) {
        respHeaders.set("Cache-Control", "no-cache, no-transform");
        respHeaders.set("X-Accel-Buffering", "no");
    }

    return new Response(upstreamResp.body, {
        status: upstreamResp.status,
        statusText: upstreamResp.statusText,
        headers: respHeaders,
    });
}
