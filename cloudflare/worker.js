const DEFAULT_HF_ORIGIN = "https://aclouditation-vocal-separate-gpu.hf.space";
const LRCLIB_ORIGIN = "https://lrclib.net";

const HF_ALLOWED_PREFIXES = ["/gradio_api/", "/config", "/info"];
const LRCLIB_ALLOWED_PATHS = new Set(["/api/search", "/api/get"]);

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

function isAllowedHfPath(pathname) {
    return HF_ALLOWED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

async function handleHfProxy(request, env, incomingUrl) {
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

    const rawPath = incomingUrl.pathname.slice(3) || "/";
    if (!isAllowedHfPath(rawPath)) {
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

async function handleLrclibProxy(request, incomingUrl) {
    if (request.method === "OPTIONS") {
        return new Response(null, { status: 204 });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
            status: 405,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    const rawPath = incomingUrl.pathname.slice(7) || "/";
    if (!LRCLIB_ALLOWED_PATHS.has(rawPath)) {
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

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.pathname === "/hf" || url.pathname.startsWith("/hf/")) {
            return handleHfProxy(request, env, url);
        }
        if (url.pathname === "/lrclib" || url.pathname.startsWith("/lrclib/")) {
            return handleLrclibProxy(request, url);
        }
        return env.ASSETS.fetch(request);
    },
};
