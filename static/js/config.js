(() => {
    const STORAGE_KEY = "vocal_separate_api_base";
    const MODE_STORAGE_KEY = "vocal_separate_backend_mode";

    function normalizeBase(raw) {
        if (!raw || typeof raw !== "string") return "";
        const trimmed = raw.trim();
        if (!trimmed || trimmed.toLowerCase() === "local" || trimmed === "/") return "";
        return trimmed.replace(/\/+$/, "");
    }

    function normalizeMode(raw) {
        const v = (raw || "").trim().toLowerCase();
        if (v === "gradio" || v === "flask") return v;
        return "";
    }

    // Allow overriding backend URL via ?api=https://your-space.hf.space (or ?api=local to reset)
    // and optional ?mode=gradio|flask
    try {
        const params = new URLSearchParams(window.location.search);
        if (params.has("api")) {
            const val = normalizeBase(params.get("api") || "");
            if (val) localStorage.setItem(STORAGE_KEY, val);
            else localStorage.removeItem(STORAGE_KEY);
        }
        if (params.has("mode")) {
            const m = normalizeMode(params.get("mode") || "");
            if (m) localStorage.setItem(MODE_STORAGE_KEY, m);
            else localStorage.removeItem(MODE_STORAGE_KEY);
        }
    } catch {
        // ignore URL or storage access errors
    }

    function getApiBase() {
        try {
            const saved = normalizeBase(localStorage.getItem(STORAGE_KEY) || "");
            if (saved) return saved;
        } catch {
            // ignore storage errors
        }
        return normalizeBase(window.__VOCAL_SEPARATE_DEFAULT_API_BASE__ || "");
    }

    function setApiBase(raw) {
        const cleaned = normalizeBase(raw);
        try {
            if (cleaned) localStorage.setItem(STORAGE_KEY, cleaned);
            else localStorage.removeItem(STORAGE_KEY);
        } catch {
            // ignore storage errors
        }
        return cleaned;
    }

    function getBackendMode() {
        try {
            const saved = normalizeMode(localStorage.getItem(MODE_STORAGE_KEY) || "");
            if (saved) return saved;
        } catch {
            // ignore storage errors
        }
        const injected = normalizeMode(window.__VOCAL_SEPARATE_BACKEND_MODE__ || "");
        if (injected) return injected;
        const base = getApiBase();
        if (base && /\.hf\.space(?:\/|$)/i.test(base)) {
            return "gradio";
        }
        return "flask";
    }

    function isGradioMode() {
        return getBackendMode() === "gradio" && Boolean(getApiBase());
    }

    function apiUrl(path) {
        if (!path) return "";
        if (/^https?:\/\//i.test(path) || /^blob:/i.test(path)) return path;
        const base = getApiBase();
        const normalizedPath = path.startsWith("/") ? path : `/${path}`;
        return base ? `${base}${normalizedPath}` : normalizedPath;
    }

    function downloadUrl(path, filename) {
        const resolved = apiUrl(path);
        if (!resolved) return "";
        if (isGradioMode() || /^blob:/i.test(resolved)) return resolved;
        const sep = resolved.includes("?") ? "&" : "?";
        const fname = filename ? `&filename=${encodeURIComponent(filename)}` : "";
        return `${resolved}${sep}download=1${fname}`;
    }

    function resolveGradioFileUrl(fileObj) {
        if (!fileObj) return "";
        const base = getApiBase();
        if (typeof fileObj === "string") {
            if (/^https?:\/\//i.test(fileObj)) return fileObj;
            if (fileObj.startsWith("/gradio_api/")) return `${base}${fileObj}`;
            return `${base}/gradio_api/file=${fileObj}`;
        }
        if (fileObj.url) {
            if (/^https?:\/\//i.test(fileObj.url)) return fileObj.url;
            return `${base}${fileObj.url.startsWith("/") ? "" : "/"}${fileObj.url}`;
        }
        if (fileObj.path) {
            return `${base}/gradio_api/file=${fileObj.path}`;
        }
        return "";
    }

    function gradioUploadFile(file, onProgress) {
        return new Promise((resolve, reject) => {
            const base = getApiBase();
            if (!base) {
                reject(new Error("Gradio Space URL is not configured."));
                return;
            }
            const uploadId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
            const formData = new FormData();
            formData.append("files", file, file.name);
            const xhr = new XMLHttpRequest();
            xhr.open("POST", `${base}/gradio_api/upload?upload_id=${encodeURIComponent(uploadId)}`);
            xhr.upload.onprogress = (e) => {
                if (e.lengthComputable && onProgress) {
                    onProgress(Math.round((e.loaded / e.total) * 100));
                }
            };
            xhr.onload = () => {
                if (xhr.status < 200 || xhr.status >= 300) {
                    reject(new Error(`Upload failed (HTTP ${xhr.status}).`));
                    return;
                }
                try {
                    const paths = JSON.parse(xhr.responseText);
                    if (!Array.isArray(paths) || !paths[0]) {
                        reject(new Error("Unexpected upload response from HF Space."));
                        return;
                    }
                    resolve({
                        path: paths[0],
                        orig_name: file.name,
                        size: file.size,
                        mime_type: file.type || "application/octet-stream",
                        meta: { _type: "gradio.FileData" },
                    });
                } catch {
                    reject(new Error("Could not parse upload response from HF Space."));
                }
            };
            xhr.onerror = () => reject(new Error("Network error uploading to HF Space."));
            xhr.send(formData);
        });
    }

    async function gradioCall(apiName, data, options = {}) {
        const base = getApiBase();
        if (!base) throw new Error("Gradio Space URL is not configured.");
        const cleanName = String(apiName || "").replace(/^\/+/, "");
        const postResp = await fetch(`${base}/gradio_api/call/${cleanName}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ data }),
            signal: options.signal,
        });
        if (!postResp.ok) {
            const errTxt = await postResp.text().catch(() => "");
            throw new Error(errTxt || `HF Space request failed (HTTP ${postResp.status}).`);
        }
        const { event_id: eventId } = await postResp.json();
        if (!eventId) throw new Error("HF Space did not return an event_id.");

        const sseResp = await fetch(
            `${base}/gradio_api/call/${cleanName}/${encodeURIComponent(eventId)}`,
            { signal: options.signal }
        );
        if (!sseResp.ok || !sseResp.body) {
            throw new Error(`Could not stream result from HF Space (HTTP ${sseResp.status}).`);
        }

        const reader = sseResp.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let currentEvent = "";
        let dataLines = [];

        const flushEvent = () => {
            if (!currentEvent && !dataLines.length) return null;
            const ev = currentEvent;
            const payload = dataLines.join("\n").trim();
            currentEvent = "";
            dataLines = [];
            if (ev === "heartbeat") {
                options.onHeartbeat?.();
                return null;
            }
            if (ev === "complete") {
                return { done: true, data: JSON.parse(payload) };
            }
            if (ev === "error") {
                let msg = "HF Space execution failed.";
                if (payload && payload !== "null") {
                    try {
                        const parsed = JSON.parse(payload);
                        if (typeof parsed === "string") msg = parsed;
                        else if (parsed && (parsed.message || parsed.error || parsed.detail)) {
                            msg = parsed.message || parsed.error || parsed.detail;
                        }
                    } catch {
                        msg = payload;
                    }
                }
                throw new Error(msg);
            }
            return null;
        };

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || "";
            for (const line of lines) {
                if (line === "") {
                    const res = flushEvent();
                    if (res?.done) return res.data;
                } else if (line.startsWith("event:")) {
                    currentEvent = line.slice(6).trim();
                } else if (line.startsWith("data:")) {
                    dataLines.push(line.slice(5).trimStart());
                }
            }
        }
        const trailing = flushEvent();
        if (trailing?.done) return trailing.data;
        throw new Error("HF Space stream ended before returning a result.");
    }

    window.VocalSeparateConfig = {
        getApiBase,
        setApiBase,
        getBackendMode,
        isGradioMode,
        apiUrl,
        downloadUrl,
        resolveGradioFileUrl,
        gradioUploadFile,
        gradioCall,
    };
})();
