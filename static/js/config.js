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

    function getLrclibBase() {
        const injected = normalizeBase(window.__VOCAL_SEPARATE_LRCLIB_BASE__ || "");
        return injected || "https://lrclib.net";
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
        if (base && (/\.hf\.space(?:\/|$)/i.test(base) || base === "/hf")) {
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
        const rewriteIfProxied = (rawUrl) => {
            if (!rawUrl || !base) return rawUrl;
            try {
                const parsed = new URL(rawUrl, window.location.origin);
                if (/\.hf\.space$/i.test(parsed.hostname) && !/\.hf\.space(?:\/|$)/i.test(base)) {
                    return `${base}${parsed.pathname}${parsed.search}`;
                }
            } catch {
                // fall through to raw URL
            }
            return rawUrl;
        };
        if (typeof fileObj === "string") {
            if (/^https?:\/\//i.test(fileObj)) return rewriteIfProxied(fileObj);
            if (fileObj.startsWith("/gradio_api/")) return `${base}${fileObj}`;
            return `${base}/gradio_api/file=${fileObj}`;
        }
        if (fileObj.url) {
            if (/^https?:\/\//i.test(fileObj.url)) return rewriteIfProxied(fileObj.url);
            return `${base}${fileObj.url.startsWith("/") ? "" : "/"}${fileObj.url}`;
        }
        if (fileObj.path) {
            return `${base}/gradio_api/file=${fileObj.path}`;
        }
        return "";
    }

    const CHUNK_THRESHOLD_BYTES = Math.round(1.5 * 1024 * 1024); // > 1.5 MB -> chunked upload
    const CHUNK_SIZE_BYTES = 1024 * 1024; // 1 MB per chunk (resilient on cross-border / mobile links)
    const CHUNK_TIMEOUT_MS = 45000;
    const CHUNK_MAX_RETRIES = 4;

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function uploadRawBlobOnce(blob, filename, onLoaded, timeoutMs = CHUNK_TIMEOUT_MS) {
        return new Promise((resolve, reject) => {
            const base = getApiBase();
            if (!base) {
                reject(new Error("Backend URL is not configured."));
                return;
            }
            const uploadId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
            const formData = new FormData();
            formData.append("files", blob, filename);
            const xhr = new XMLHttpRequest();
            xhr.open("POST", `${base}/gradio_api/upload?upload_id=${encodeURIComponent(uploadId)}`);
            xhr.timeout = timeoutMs;
            xhr.upload.onprogress = (e) => {
                if (e.lengthComputable && onLoaded) {
                    onLoaded(e.loaded, e.total);
                }
            };
            xhr.onload = () => {
                if (xhr.status < 200 || xhr.status >= 300) {
                    const err = new Error(`Upload failed (HTTP ${xhr.status}).`);
                    err.status = xhr.status;
                    err.retryable = xhr.status >= 500 || xhr.status === 408 || xhr.status === 429;
                    reject(err);
                    return;
                }
                try {
                    const paths = JSON.parse(xhr.responseText);
                    if (!Array.isArray(paths) || !paths[0]) {
                        reject(new Error("Unexpected upload response from backend."));
                        return;
                    }
                    resolve(paths[0]);
                } catch {
                    reject(new Error("Could not parse upload response from backend."));
                }
            };
            xhr.onerror = () => {
                const err = new Error("Upload connection interrupted (network error).");
                err.retryable = true;
                reject(err);
            };
            xhr.ontimeout = () => {
                const err = new Error("Upload timed out while sending chunk.");
                err.retryable = true;
                reject(err);
            };
            xhr.send(formData);
        });
    }

    async function uploadRawBlobWithRetry(blob, filename, onLoaded, timeoutMs = CHUNK_TIMEOUT_MS) {
        let lastErr = null;
        for (let attempt = 1; attempt <= CHUNK_MAX_RETRIES; attempt++) {
            try {
                return await uploadRawBlobOnce(blob, filename, onLoaded, timeoutMs);
            } catch (err) {
                lastErr = err;
                if (!err?.retryable || attempt === CHUNK_MAX_RETRIES) {
                    throw err;
                }
                await sleep(Math.min(5000, 1000 * Math.pow(2, attempt - 1)));
            }
        }
        throw lastErr || new Error("Upload failed.");
    }

    async function gradioUploadFile(file, onProgress) {
        const base = getApiBase();
        if (!base) {
            throw new Error("Backend URL is not configured.");
        }
        const totalSize = file.size || 0;
        if (totalSize <= CHUNK_THRESHOLD_BYTES) {
            const serverPath = await uploadRawBlobWithRetry(
                file,
                file.name,
                (loaded, total) => {
                    if (onProgress && total > 0) {
                        onProgress(Math.min(100, Math.round((loaded / total) * 100)));
                    }
                },
                60000
            );
            if (onProgress) onProgress(100);
            return {
                path: serverPath,
                orig_name: file.name,
                size: totalSize,
                mime_type: file.type || "application/octet-stream",
                meta: { _type: "gradio.FileData" },
            };
        }

        // Chunked upload (1 MB per chunk with automatic per-chunk retries)
        const totalChunks = Math.ceil(totalSize / CHUNK_SIZE_BYTES);
        const chunkPaths = [];
        let completedBytes = 0;

        for (let idx = 0; idx < totalChunks; idx++) {
            const start = idx * CHUNK_SIZE_BYTES;
            const end = Math.min(totalSize, start + CHUNK_SIZE_BYTES);
            const slice = file.slice(start, end);
            const chunkName = `chunk_${String(idx).padStart(4, "0")}.part`;

            const chunkPath = await uploadRawBlobWithRetry(
                slice,
                chunkName,
                (loaded) => {
                    if (onProgress && totalSize > 0) {
                        const clamped = Math.min(slice.size, loaded);
                        const pct = Math.min(97, Math.round(((completedBytes + clamped) / totalSize) * 97));
                        onProgress(pct);
                    }
                },
                CHUNK_TIMEOUT_MS
            );
            chunkPaths.push(chunkPath);
            completedBytes += slice.size;
            if (onProgress && totalSize > 0) {
                onProgress(Math.min(98, Math.round((completedBytes / totalSize) * 98)));
            }
        }

        const [assembledFile, uploadToken] = await gradioCall("assemble_upload", [
            JSON.stringify(chunkPaths),
            file.name || "audio.wav",
        ]);
        if (!assembledFile || (!assembledFile.path && !assembledFile.url)) {
            throw new Error("Backend failed to assemble uploaded chunks.");
        }
        if (onProgress) onProgress(100);
        const result = {
            ...assembledFile,
            orig_name: assembledFile.orig_name || file.name,
            size: totalSize,
            mime_type: file.type || assembledFile.mime_type || "application/octet-stream",
            meta: assembledFile.meta || { _type: "gradio.FileData" },
        };
        if (typeof uploadToken === "string" && uploadToken) {
            Object.defineProperty(result, "_uploadToken", {
                value: uploadToken,
                enumerable: false,
            });
        }
        return result;
    }

    async function fetchBlobWithRetry(url, maxAttempts = 4) {
        let lastErr = null;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                const resp = await fetch(url);
                if (!resp.ok) {
                    const err = new Error(`Download failed (HTTP ${resp.status}).`);
                    err.retryable = resp.status >= 500 || resp.status === 408 || resp.status === 429;
                    throw err;
                }
                return await resp.blob();
            } catch (err) {
                lastErr = err;
                const isNetworkErr = err instanceof TypeError || err?.retryable;
                if (!isNetworkErr || attempt === maxAttempts) {
                    throw err;
                }
                await sleep(Math.min(5000, 1000 * Math.pow(2, attempt - 1)));
            }
        }
        throw lastErr || new Error("Download failed.");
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

    // Browser IndexedDB cache for separated stems in cloud mode (zero server storage/re-downloads)
    const DB_NAME = "VocalSeparateCacheDB";
    const DB_VERSION = 1;
    const STORE_NAME = "tracks";
    let dbPromise = null;

    function openCacheDb() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (!window.indexedDB) {
                reject(new Error("IndexedDB is not supported in this browser."));
                return;
            }
            const req = window.indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: "name" });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB."));
        });
        return dbPromise;
    }

    async function cacheListTracks() {
        try {
            const db = await openCacheDb();
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, "readonly");
                const req = tx.objectStore(STORE_NAME).getAll();
                req.onsuccess = () => {
                    const items = Array.isArray(req.result) ? req.result : [];
                    items.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
                    resolve(items);
                };
                req.onerror = () => reject(req.error);
            });
        } catch {
            return [];
        }
    }

    async function cacheGetTrack(name) {
        try {
            const db = await openCacheDb();
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, "readonly");
                const req = tx.objectStore(STORE_NAME).get(name);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => reject(req.error);
            });
        } catch {
            return null;
        }
    }

    async function cacheDeleteTrack(name) {
        try {
            const db = await openCacheDb();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, "readwrite");
                tx.objectStore(STORE_NAME).delete(name);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
            try {
                localStorage.removeItem(`vs_lyrics_${name}`);
            } catch {
                // ignore storage errors
            }
            return true;
        } catch {
            return false;
        }
    }

    async function cacheSaveTrack(record) {
        const db = await openCacheDb();
        const putOnce = () => new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).put(record);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error || new Error("IndexedDB write failed."));
        });

        try {
            return await putOnce();
        } catch (err) {
            // If browser quota is full, evict oldest cached tracks and retry once
            if (err && (err.name === "QuotaExceededError" || /quota/i.test(String(err.message || "")))) {
                const existing = await cacheListTracks();
                const oldestFirst = [...existing]
                    .filter((t) => t.name !== record.name)
                    .sort((a, b) => (a.mtime || 0) - (b.mtime || 0));
                for (const old of oldestFirst) {
                    await cacheDeleteTrack(old.name);
                    try {
                        return await putOnce();
                    } catch {
                        // continue evicting
                    }
                }
            }
            throw err;
        }
    }

    window.VocalSeparateCache = {
        listTracks: cacheListTracks,
        getTrack: cacheGetTrack,
        saveTrack: cacheSaveTrack,
        deleteTrack: cacheDeleteTrack,
    };

    window.VocalSeparateConfig = {
        getApiBase,
        setApiBase,
        getLrclibBase,
        getBackendMode,
        isGradioMode,
        apiUrl,
        downloadUrl,
        resolveGradioFileUrl,
        gradioUploadFile,
        gradioCall,
        fetchBlobWithRetry,
    };
})();
