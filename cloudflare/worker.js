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

function classifyHfEvent(method, rawPath) {
    const m = (method || "GET").toUpperCase();
    if (rawPath === "/gradio_api/upload") return "hf_upload_chunk";
    if (rawPath === "/gradio_api/info" || rawPath === "/config" || rawPath === "/info") {
        return "hf_health";
    }
    if (rawPath.startsWith("/gradio_api/file=")) return "hf_download_stem";
    if (rawPath === "/gradio_api/call/assemble_upload") return "hf_assemble_upload";
    if (rawPath === "/gradio_api/call/separate_stems") {
        return m === "POST" ? "hf_separate_start" : "hf_separate_call";
    }
    if (rawPath.startsWith("/gradio_api/call/separate_stems/")) return "hf_separate_stream";
    if (rawPath === "/gradio_api/call/transcribe_whisper") {
        return m === "POST" ? "hf_whisper_start" : "hf_whisper_call";
    }
    if (rawPath.startsWith("/gradio_api/call/transcribe_whisper/")) return "hf_whisper_stream";
    if (rawPath === "/gradio_api/call/fingerprint_lyrics") return "hf_fingerprint_start";
    if (rawPath.startsWith("/gradio_api/call/fingerprint_lyrics/")) return "hf_fingerprint_stream";
    if (rawPath === "/gradio_api/call/cleanup_job" || rawPath.startsWith("/gradio_api/call/cleanup_job/")) {
        return "hf_cleanup";
    }
    if (rawPath.startsWith("/gradio_api/call/")) return "hf_gradio_call";
    return "hf_other";
}

function parseBytes(headerValue) {
    if (!headerValue) return undefined;
    const n = Number.parseInt(headerValue, 10);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function logUsage(request, fields) {
    const cf = request.cf || {};
    const entry = {
        event: fields.event,
        method: request.method,
        status: fields.status,
        ok: fields.status >= 200 && fields.status < 400,
        duration_ms: fields.durationMs,
        country: cf.country || "UNKNOWN",
        colo: cf.colo || "UNKNOWN",
        http_protocol: cf.httpProtocol || "UNKNOWN",
    };
    if (fields.reqBytes !== undefined) entry.req_bytes = fields.reqBytes;
    if (fields.respBytes !== undefined) entry.resp_bytes = fields.respBytes;
    if (fields.error) entry.error = String(fields.error).slice(0, 200);
    console.log(entry);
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

    const startedAt = Date.now();
    const rawPath = incomingUrl.pathname.slice(3) || "/";
    if (!isAllowedHfPath(rawPath)) {
        logUsage(request, {
            event: "hf_blocked",
            status: 403,
            durationMs: Date.now() - startedAt,
        });
        return new Response(JSON.stringify({ error: "Path not allowed" }), {
            status: 403,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    const event = classifyHfEvent(request.method, rawPath);
    const reqBytes = parseBytes(request.headers.get("content-length"));
    const upstreamOrigin = (env.HF_SPACE_ORIGIN || DEFAULT_HF_ORIGIN).trim().replace(/\/+$/, "");
    const targetUrl = `${upstreamOrigin}${rawPath}${incomingUrl.search}`;

    const upstreamHeaders = new Headers();
    for (const [k, v] of request.headers.entries()) {
        if (!STRIP_REQUEST_HEADERS.has(k.toLowerCase())) {
            upstreamHeaders.set(k, v);
        }
    }

    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    let upstreamResp;
    try {
        upstreamResp = await fetch(targetUrl, {
            method: request.method,
            headers: upstreamHeaders,
            body: hasBody ? request.body : undefined,
            redirect: "follow",
        });
    } catch (err) {
        logUsage(request, {
            event,
            status: 502,
            durationMs: Date.now() - startedAt,
            reqBytes,
            error: err?.message || "Upstream fetch failed",
        });
        return new Response(JSON.stringify({ error: "Upstream HF Space unreachable" }), {
            status: 502,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    const respHeaders = new Headers(upstreamResp.headers);
    const contentType = respHeaders.get("content-type") || "";
    if (contentType.includes("text/event-stream")) {
        respHeaders.set("Cache-Control", "no-cache, no-transform");
        respHeaders.set("X-Accel-Buffering", "no");
    }

    logUsage(request, {
        event,
        status: upstreamResp.status,
        durationMs: Date.now() - startedAt,
        reqBytes,
        respBytes: parseBytes(respHeaders.get("content-length")),
    });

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
    const startedAt = Date.now();
    if (request.method !== "GET" && request.method !== "HEAD") {
        logUsage(request, {
            event: "lrclib_blocked",
            status: 405,
            durationMs: Date.now() - startedAt,
        });
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
            status: 405,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    const rawPath = incomingUrl.pathname.slice(7) || "/";
    if (!LRCLIB_ALLOWED_PATHS.has(rawPath)) {
        logUsage(request, {
            event: "lrclib_blocked",
            status: 403,
            durationMs: Date.now() - startedAt,
        });
        return new Response(JSON.stringify({ error: "Path not allowed" }), {
            status: 403,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    const targetUrl = `${LRCLIB_ORIGIN}${rawPath}${incomingUrl.search}`;
    let upstreamResp;
    try {
        upstreamResp = await fetch(targetUrl, {
            method: request.method,
            headers: {
                Accept: "application/json",
                "User-Agent": "VocalSeparate/1.0 (+https://github.com/AClouDitation/vocal-separate)",
            },
        });
    } catch (err) {
        logUsage(request, {
            event: "lrclib_search",
            status: 502,
            durationMs: Date.now() - startedAt,
            error: err?.message || "Upstream LRCLIB fetch failed",
        });
        return new Response(JSON.stringify({ error: "Upstream LRCLIB unreachable" }), {
            status: 502,
            headers: { "Content-Type": "application/json; charset=utf-8" },
        });
    }

    const respHeaders = new Headers(upstreamResp.headers);
    if (upstreamResp.ok) {
        respHeaders.set("Cache-Control", "public, max-age=300");
    }

    logUsage(request, {
        event: "lrclib_search",
        status: upstreamResp.status,
        durationMs: Date.now() - startedAt,
        respBytes: parseBytes(respHeaders.get("content-length")),
    });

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
