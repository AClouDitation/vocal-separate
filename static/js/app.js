(() => {
    const cfg = window.VocalSeparateConfig || null;
    const cacheDb = window.VocalSeparateCache || null;
    const i18n = window.VocalSeparateI18n || null;
    const t = (key, params) => (i18n ? i18n.t(key, params) : key);
    const stemLabel = (name) => (i18n ? i18n.stemLabel(name) : name);
    const fileUnit = (n) => (n === 1 ? t("upload.fileUnitSingular") : t("upload.fileUnitPlural"));
    const isGradio = () => Boolean(cfg && cfg.isGradioMode && cfg.isGradioMode());
    const apiUrl = (path) => (cfg ? cfg.apiUrl(path) : path);
    const downloadUrl = (path, filename) => (cfg ? cfg.downloadUrl(path, filename) : path);
    const stripExt = (name) => String(name || "").replace(/\.[^/.]+$/, "");
    const cleanTrackQuery = (trackName) => {
        let s = String(trackName || "").trim();
        s = s.replace(/^YTDown\.com_YouTube_Media_[A-Za-z0-9_-]{8,15}_/i, "");
        s = s.replace(/_\d{2,4}_\d{2,4}k$/i, "");
        s = s.replace(/[\(\[\{]\s*(?:official\s*(?:music\s*)?(?:video|mv|audio|lyric(?:s)?)|lyric(?:s)?|hd|4k|hq|mv|audio)\s*[\)\]\}]/gi, " ");
        s = s.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
        return s || String(trackName || "").trim();
    };
    const STEM_ORDER = ["vocals", "accompaniment", "instrumental", "drums", "bass", "guitar", "piano", "other"];
    const STEM_COLORS = {
        vocals: "#a855f7",
        accompaniment: "#06b6d4",
        instrumental: "#06b6d4",
        drums: "#f97316",
        bass: "#3b82f6",
        guitar: "#10b981",
        piano: "#eab308",
        other: "#94a3b8"
    };
    const UPLOAD_CONCURRENCY = 4;

    const state = {
        mode: "single", // "single" | "batch"
        quality: localStorage.getItem("vs-quality") || "quality", // "quality" | "fast"
        uploadedWav: "",
        gradioUploads: {}, // key -> { fileData, previewUrl, trackName }
        batchItems: [], // { id, origName, wavName, status, progress, stage, result, error }
        selectedModel: "2stems",
        modelStatuses: {},
        isUploading: false,
        isProcessing: false,
        tracks: [],
        activeTrack: null,
        stems: [], // { name, filename, url, audio, volume, muted, solo }
        isPlaying: false,
        loop: false,
        masterVolume: 1,
        duration: 0,
        isSeeking: false,
        rafId: null,
        lastSyncCheck: 0,
        lyrics: null,          // current saved/selected lyrics record
        lyricsLines: [],       // parsed [{ time, text }] for synced LRC
        lyricsOffset: 0,       // seconds added to playback time for highlighting
        lyricsActiveIdx: -1,
        lyricsCandidates: [],
        lyricsReqToken: 0,
        isEditingLyrics: false,
        hwState: null // { isGpu, key, raw }
    };

    const $ = (id) => document.getElementById(id);
    const dropzone = $("dropzone");
    const fileInput = $("fileInput");

    if (i18n) {
        i18n.applyDom(document);
        const langSwitch = $("langSwitch");
        if (langSwitch) {
            langSwitch.addEventListener("click", (e) => {
                const btn = e.target.closest(".lang-btn[data-lang]");
                if (!btn) return;
                i18n.setLocale(btn.dataset.lang);
            });
        }
    }

    // Theme
    const savedTheme = localStorage.getItem("vs-theme") || "light";
    applyTheme(savedTheme);
    $("themeToggle").addEventListener("click", () => {
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        localStorage.setItem("vs-theme", next);
        applyTheme(next);
    });

    function applyTheme(theme) {
        document.documentElement.dataset.theme = theme;
        $("themeIcon").innerHTML = theme === "dark"
            ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'
            : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
    }

    // Alerts & Toast
    let toastTimer = null;
    function showToast(msg) {
        const el = $("toast");
        el.textContent = msg;
        el.classList.add("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
    }

    function showAlert(msg, type = "error") {
        const el = $("alertBanner");
        $("alertText").textContent = msg;
        el.className = `alert show ${type}`;
    }

    function hideAlert() {
        $("alertBanner").classList.remove("show");
    }
    $("alertClose").addEventListener("click", hideAlert);

    // Format helpers
    function formatTime(sec) {
        if (!Number.isFinite(sec) || sec < 0) return "0:00";
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${m}:${String(s).padStart(2, "0")}`;
    }

    function formatDate(mtime) {
        const d = new Date(mtime * 1000);
        return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    }

    function escapeHtml(str) {
        const div = document.createElement("div");
        div.textContent = str;
        return div.innerHTML;
    }

    // Quality / Speed Preset
    function applyQuality(nextQuality) {
        state.quality = nextQuality === "fast" ? "fast" : "quality";
        localStorage.setItem("vs-quality", state.quality);
        document.querySelectorAll(".quality-btn").forEach((b) => {
            const active = b.dataset.quality === state.quality;
            b.classList.toggle("active", active);
            b.setAttribute("aria-pressed", String(active));
        });
        $("qualityHint").textContent = state.quality === "fast"
            ? t("model.qualityFastHint")
            : t("model.qualityMaxHint");
    }

    applyQuality(state.quality);
    document.querySelectorAll(".quality-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            if (state.isProcessing) return;
            applyQuality(btn.dataset.quality);
        });
    });

    // Mode Switching (Single vs Batch)
    function setMode(nextMode) {
        if (state.isProcessing || state.isUploading) return;
        state.mode = nextMode;
        fileInput.multiple = nextMode === "batch";
        document.querySelectorAll(".mode-btn[data-mode]").forEach((b) => {
            const active = b.dataset.mode === nextMode;
            b.classList.toggle("active", active);
            b.setAttribute("aria-selected", String(active));
        });
        if (nextMode === "batch") {
            $("dropzoneTitle").textContent = t("upload.dropBatchTitle");
            $("dropzoneSub").textContent = t("upload.dropBatchSub");
            $("uploadedFile").classList.remove("show");
            if (state.uploadedWav && !state.batchItems.some((it) => it.wavName === state.uploadedWav)) {
                state.batchItems.push({
                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                    origName: state.uploadedWav,
                    wavName: state.uploadedWav,
                    status: "ready",
                    progress: 100,
                    stage: t("batch.statusReady"),
                    result: null,
                    error: null
                });
            }
            renderBatchQueue();
        } else {
            $("dropzoneTitle").textContent = t("upload.dropSingleTitle");
            $("dropzoneSub").textContent = t("upload.dropSingleSub");
            $("batchQueue").classList.remove("show");
            $("uploadedFile").classList.toggle("show", Boolean(state.uploadedWav));
        }
        updateActionState();
    }

    document.querySelectorAll(".mode-btn[data-mode]").forEach((btn) => {
        btn.addEventListener("click", () => setMode(btn.dataset.mode));
    });

    // Dropzone & Upload
    dropzone.addEventListener("click", () => {
        if (!state.isUploading && !state.isProcessing) fileInput.click();
    });
    dropzone.addEventListener("keydown", (e) => {
        if ((e.key === "Enter" || e.key === " ") && !state.isUploading && !state.isProcessing) {
            e.preventDefault();
            fileInput.click();
        }
    });
    $("changeFileBtn").addEventListener("click", () => {
        if (!state.isUploading && !state.isProcessing) fileInput.click();
    });
    $("batchAddMoreBtn").addEventListener("click", () => {
        if (!state.isUploading && !state.isProcessing) fileInput.click();
    });
    $("batchClearBtn").addEventListener("click", () => {
        if (state.isUploading || state.isProcessing) return;
        state.batchItems = [];
        renderBatchQueue();
        updateActionState();
    });

    ["dragenter", "dragover"].forEach((ev) => {
        dropzone.addEventListener(ev, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.classList.add("dragover");
        });
    });
    ["dragleave", "drop"].forEach((ev) => {
        dropzone.addEventListener(ev, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropzone.classList.remove("dragover");
        });
    });
    dropzone.addEventListener("drop", (e) => {
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length) handleSelectedFiles(files);
    });
    fileInput.addEventListener("change", () => {
        const files = Array.from(fileInput.files || []);
        if (files.length) handleSelectedFiles(files);
        fileInput.value = "";
    });

    function handleSelectedFiles(files) {
        if (state.isUploading || state.isProcessing) return;
        if (files.length > 1 && state.mode === "single") {
            setMode("batch");
            showToast(t("upload.switchedBatch", { count: files.length }));
        }
        if (state.mode === "batch") {
            uploadBatchFiles(files);
        } else {
            uploadSingleFile(files[0]);
        }
    }

    function sendUploadXhr(file, onProgress) {
        if (isGradio()) {
            // Zero server traffic until the user actually clicks Start Separation!
            const prev = state.gradioUploads[file.name];
            if (prev?.previewUrl && prev.previewUrl.startsWith("blob:")) {
                URL.revokeObjectURL(prev.previewUrl);
            }
            const previewUrl = URL.createObjectURL(file);
            state.gradioUploads[file.name] = {
                file,
                fileData: null,
                previewUrl,
                trackName: stripExt(file.name) || file.name
            };
            if (onProgress) onProgress(100);
            return Promise.resolve({
                code: 0,
                msg: t("upload.loadedInBrowser"),
                data: file.name,
                previewUrl
            });
        }
        return new Promise((resolve, reject) => {
            const formData = new FormData();
            formData.append("audio", file);
            const xhr = new XMLHttpRequest();
            xhr.open("POST", apiUrl("/upload"));
            xhr.upload.onprogress = (e) => {
                if (e.lengthComputable && onProgress) {
                    onProgress(Math.round((e.loaded / e.total) * 100));
                }
            };
            xhr.onload = () => {
                try {
                    const res = JSON.parse(xhr.responseText);
                    if (res.code !== 0) reject(new Error(res.msg || "Upload failed"));
                    else resolve(res);
                } catch {
                    reject(new Error("Unexpected server response while uploading."));
                }
            };
            xhr.onerror = () => reject(new Error("Network error during upload."));
            xhr.send(formData);
        });
    }

    async function uploadSingleFile(file) {
        if (state.isUploading || state.isProcessing) return;
        hideAlert();
        state.isUploading = true;
        updateActionState();

        const progWrap = $("uploadProgress");
        const progFill = $("uploadProgressFill");
        const statusText = $("uploadStatusText");
        const pctText = $("uploadPctText");

        progWrap.classList.add("show");
        progFill.classList.remove("indeterminate");
        progFill.style.width = "0%";
        statusText.textContent = t("upload.uploadingFile", { name: file.name });
        pctText.textContent = "0%";

        try {
            const res = await sendUploadXhr(file, (pct) => {
                progFill.style.width = `${pct}%`;
                pctText.textContent = `${pct}%`;
                if (pct >= 100) {
                    statusText.textContent = t("upload.preparingWav");
                    pctText.textContent = "";
                    progFill.classList.add("indeterminate");
                }
            });
            state.uploadedWav = res.data;
            $("uploadedFileName").textContent = res.data;
            $("uploadedFileMsg").textContent = res.msg || t("upload.readyToSeparate");
            $("downloadMp3Btn").style.display = "none";
            $("previewAudio").src = res.previewUrl || apiUrl(`/static/tmp/${encodeURIComponent(res.data)}`);
            $("uploadedFile").classList.add("show");
            $("processStatus").textContent = t("upload.readyToSeparate");
            showToast(t("upload.fileUploaded"));
        } catch (err) {
            showAlert(err.message || t("upload.uploadFailed"));
        } finally {
            state.isUploading = false;
            progWrap.classList.remove("show");
            progFill.classList.remove("indeterminate");
            updateActionState();
        }
    }

    // YouTube Link -> MP3 + WAV
    $("youtubeForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        if (state.isUploading || state.isProcessing) return;
        const url = $("youtubeUrlInput").value.trim();
        if (!url) {
            $("youtubeUrlInput").focus();
            return;
        }
        hideAlert();
        state.isUploading = true;
        updateActionState();

        const progWrap = $("uploadProgress");
        const progFill = $("uploadProgressFill");
        const statusText = $("uploadStatusText");
        const pctText = $("uploadPctText");

        progWrap.classList.add("show");
        progFill.classList.remove("indeterminate");
        progFill.style.width = "4%";
        statusText.textContent = t("upload.ytConnecting");
        pctText.textContent = "4%";

        try {
            if (isGradio()) {
                progFill.classList.add("indeterminate");
                statusText.textContent = t("upload.ytDownloadingCloud");
                pctText.textContent = "";
                const [mp3FileData, metaJsonStr] = await cfg.gradioCall("download_youtube", [url]);
                const meta = typeof metaJsonStr === "string" ? JSON.parse(metaJsonStr) : (metaJsonStr || {});
                if (meta.code !== 0 || !mp3FileData) {
                    throw new Error(meta.msg || t("upload.ytFailed"));
                }
                const mp3Url = cfg.resolveGradioFileUrl(mp3FileData);
                const mp3Name = meta.mp3_name || mp3FileData?.orig_name || "youtube_audio.mp3";
                const title = meta.title || stripExt(mp3Name);
                state.gradioUploads[mp3Name] = {
                    fileData: mp3FileData,
                    previewUrl: mp3Url,
                    trackName: title
                };
                $("youtubeUrlInput").value = "";
                if (state.mode === "batch") {
                    if (!state.batchItems.some((it) => it.wavName === mp3Name && it.status !== "error")) {
                        state.batchItems.push({
                            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                            origName: mp3Name,
                            wavName: mp3Name,
                            mp3Url,
                            mp3Name,
                            status: "ready",
                            progress: 100,
                            stage: t("batch.statusReady"),
                            result: null,
                            error: null
                        });
                    }
                    renderBatchQueue();
                    showToast(t("upload.ytDownloadedBatch", { title }));
                } else {
                    state.uploadedWav = mp3Name;
                    $("uploadedFileName").textContent = mp3Name;
                    $("uploadedFileMsg").textContent = meta.uploader
                        ? t("upload.ytFromUploader", { uploader: meta.uploader })
                        : t("upload.ytFromGeneric");
                    const dlBtn = $("downloadMp3Btn");
                    dlBtn.href = mp3Url;
                    dlBtn.download = mp3Name;
                    dlBtn.style.display = "";
                    $("previewAudio").src = mp3Url;
                    $("uploadedFile").classList.add("show");
                    showToast(t("upload.ytDownloaded", { title }));
                }
            } else {
                const createResp = await fetch(apiUrl("/youtube"), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ url })
                });
                const created = await createResp.json();
                if (created.code !== 0) {
                    throw new Error(created.msg || t("upload.ytFailed"));
                }

                const jobId = created.job_id;
                while (true) {
                    await new Promise((r) => setTimeout(r, 350));
                    const pollResp = await fetch(apiUrl(`/jobs/${encodeURIComponent(jobId)}`));
                    const job = await pollResp.json();
                    if (job.code !== 0) {
                        throw new Error(job.msg || t("upload.ytFailed"));
                    }

                    const pct = Math.max(0, Math.min(100, Math.round(job.progress || 0)));
                    progFill.style.width = `${pct}%`;
                    statusText.textContent = job.stage || t("upload.ytDownloading");
                    pctText.textContent = `${pct}%`;

                    if (job.status === "error") {
                        throw new Error(job.error || t("upload.ytFailed"));
                    }
                    if (job.status === "done") {
                        const res = job.result;
                        $("youtubeUrlInput").value = "";
                        if (state.mode === "batch") {
                            if (!state.batchItems.some((it) => it.wavName === res.wav_name && it.status !== "error")) {
                                state.batchItems.push({
                                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                                    origName: res.mp3_name,
                                    wavName: res.wav_name,
                                    mp3Url: res.mp3_url,
                                    mp3Name: res.mp3_name,
                                    status: "ready",
                                    progress: 100,
                                    stage: t("batch.statusReady"),
                                    result: null,
                                    error: null
                                });
                            }
                            renderBatchQueue();
                            showToast(t("upload.ytDownloadedBatch", { title: res.title }));
                        } else {
                            state.uploadedWav = res.wav_name;
                            $("uploadedFileName").textContent = res.mp3_name;
                            $("uploadedFileMsg").textContent = res.uploader
                                ? t("upload.ytFromUploader", { uploader: res.uploader })
                                : t("upload.ytFromGeneric");
                            const dlBtn = $("downloadMp3Btn");
                            dlBtn.href = downloadUrl(res.mp3_url, res.mp3_name);
                            dlBtn.download = res.mp3_name;
                            dlBtn.style.display = "";
                            $("previewAudio").src = apiUrl(res.mp3_url);
                            $("uploadedFile").classList.add("show");
                            showToast(t("upload.ytDownloaded", { title: res.title }));
                        }
                        break;
                    }
                }
            }
        } catch (err) {
            showAlert(err.message || t("upload.ytFailed"));
        } finally {
            state.isUploading = false;
            progWrap.classList.remove("show");
            progFill.classList.remove("indeterminate");
            updateActionState();
        }
    });

    async function uploadBatchFiles(files) {
        hideAlert();
        state.isUploading = true;
        updateActionState();

        const queued = [];
        for (const file of files) {
            if (state.batchItems.some((it) => it.origName === file.name && it.status !== "error")) {
                continue;
            }
            const item = {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                origName: file.name,
                wavName: "",
                status: "uploading",
                progress: 0,
                stage: t("batch.statusQueuedUpload"),
                result: null,
                error: null
            };
            state.batchItems.push(item);
            queued.push({ item, file });
        }
        renderBatchQueue();

        let uploadedCount = 0;
        let cursor = 0;

        async function worker() {
            while (cursor < queued.length) {
                const { item, file } = queued[cursor++];
                item.stage = t("batch.statusUploading", { pct: 0 });
                renderBatchQueue();
                try {
                    const res = await sendUploadXhr(file, (pct) => {
                        item.progress = pct;
                        item.stage = pct >= 100 ? t("batch.statusConverting") : t("batch.statusUploading", { pct });
                        renderBatchQueue();
                    });
                    item.wavName = res.data;
                    item.status = "ready";
                    item.progress = 100;
                    item.stage = t("batch.statusReady");
                    uploadedCount++;
                } catch (err) {
                    item.status = "error";
                    item.stage = t("upload.uploadFailed");
                    item.error = err.message || t("upload.uploadFailed");
                }
                renderBatchQueue();
            }
        }

        const workerCount = Math.min(UPLOAD_CONCURRENCY, queued.length);
        await Promise.all(Array.from({ length: workerCount }, () => worker()));

        state.isUploading = false;
        updateActionState();
        if (uploadedCount > 0) {
            showToast(t("upload.addedBatch", { count: uploadedCount, unit: fileUnit(uploadedCount) }));
        }
    }

    function renderBatchQueue() {
        const container = $("batchQueue");
        if (state.mode !== "batch" || state.batchItems.length === 0) {
            container.classList.remove("show");
            return;
        }
        container.classList.add("show");

        const readyCount = state.batchItems.filter((it) => it.status === "ready").length;
        const doneCount = state.batchItems.filter((it) => it.status === "done").length;
        const parts = [t("batch.filesCount", { count: state.batchItems.length, unit: fileUnit(state.batchItems.length) })];
        if (doneCount > 0) parts.push(t("batch.doneCount", { count: doneCount }));
        else if (readyCount > 0) parts.push(t("batch.readyCount", { count: readyCount }));
        $("batchQueueSummary").textContent = parts.join(" • ");

        $("batchAddMoreBtn").disabled = state.isUploading || state.isProcessing;
        $("batchClearBtn").disabled = state.isUploading || state.isProcessing;

        $("batchList").innerHTML = state.batchItems.map((it) => {
            const pillClass = it.status === "done" ? "done"
                : it.status === "error" ? "error"
                : (it.status === "running" || it.status === "uploading") ? "running"
                : it.status === "ready" ? "ready" : "";
            const showBar = it.status === "uploading" || it.status === "running" || it.status === "done" || it.status === "error";
            const fillClass = it.status === "done" ? "done" : it.status === "error" ? "error" : "";
            const titleText = it.error ? `${it.origName} — ${it.error}` : it.origName;
            return `
                <div class="batch-row" data-item-id="${it.id}">
                    <div class="batch-row-top">
                        <span class="batch-file-name" title="${escapeHtml(titleText)}">${escapeHtml(it.wavName || it.origName)}</span>
                        <div class="batch-row-right">
                            <span class="batch-pill ${pillClass}">${escapeHtml(it.stage)}</span>
                            ${it.mp3Url ? `<a class="batch-mini-btn" href="${escapeHtml(downloadUrl(it.mp3Url, it.mp3Name || it.origName))}" download="${escapeHtml(it.mp3Name || it.origName)}" style="text-decoration:none" title="${escapeHtml(t("upload.downloadMp3"))}">MP3</a>` : ""}
                            ${it.result ? `<button type="button" class="batch-mini-btn play" data-batch-action="load">${escapeHtml(t("batch.openInMixer"))}</button>` : ""}
                            ${(!state.isProcessing && !state.isUploading) ? `<button type="button" class="batch-mini-btn" data-batch-action="remove" title="${escapeHtml(t("batch.removeTitle"))}">&times;</button>` : ""}
                        </div>
                    </div>
                    ${showBar ? `<div class="batch-mini-bar"><div class="batch-mini-fill ${fillClass}" style="width:${Math.max(0, Math.min(100, it.progress))}%"></div></div>` : ""}
                </div>
            `;
        }).join("");
    }

    $("batchList").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-batch-action]");
        if (!btn) return;
        const row = btn.closest(".batch-row");
        const item = state.batchItems.find((it) => it.id === row.dataset.itemId);
        if (!item) return;

        if (btn.dataset.batchAction === "remove" && !state.isProcessing && !state.isUploading) {
            state.batchItems = state.batchItems.filter((it) => it.id !== item.id);
            renderBatchQueue();
            updateActionState();
        } else if (btn.dataset.batchAction === "load" && item.result) {
            const res = item.result;
            loadTrackIntoMixer({
                name: res.track_name || item.wavName.replace(/\.wav$/i, ""),
                dirname: res.dirname,
                stems: res.stems
            });
            $("mixerCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
    });

    // Model Status (async startup preload + first-run download indicator)
    let modelStatusTimer = null;

    async function fetchModelStatuses() {
        if (isGradio()) return;
        try {
            const resp = await fetch(apiUrl("/models/status"));
            const res = await resp.json();
            if (res.code !== 0 || !res.models) return;
            state.modelStatuses = res.models;
            renderModelStatuses();
            const anyBusy = Object.values(res.models).some(
                (m) => m.state === "loading" || m.state === "downloading"
            );
            clearTimeout(modelStatusTimer);
            if (anyBusy) {
                modelStatusTimer = setTimeout(fetchModelStatuses, 1000);
            }
        } catch {
            // ignore transient network errors
        }
    }

    function renderModelStatuses() {
        document.querySelectorAll("[data-model-status]").forEach((el) => {
            const key = el.dataset.modelStatus;
            const info = state.modelStatuses[key];
            if (!info) return;
            if (info.state === "remote") {
                el.className = "model-status loaded";
                el.textContent = t("model.statusRemote");
            } else if (info.state === "loaded") {
                el.className = `model-status ${info.state}`;
                el.textContent = t("model.statusLoaded");
            } else if (info.state === "loading") {
                el.className = `model-status ${info.state}`;
                el.textContent = t("model.statusLoading");
            } else if (info.state === "downloading") {
                el.className = `model-status ${info.state}`;
                el.textContent = info.progress > 0
                    ? t("model.statusDownloadingPct", { pct: info.progress })
                    : t("model.statusDownloading");
            } else if (info.state === "cached_on_disk") {
                el.className = `model-status ${info.state}`;
                el.textContent = t("model.statusCachedDisk");
            } else {
                el.className = `model-status ${info.state}`;
                el.textContent = t("model.statusFirstRun");
            }
        });
        updateActionState();
    }

    // Model Selection
    document.querySelectorAll(".model-option").forEach((btn) => {
        btn.addEventListener("click", () => {
            if (state.isProcessing) return;
            state.selectedModel = btn.dataset.model;
            document.querySelectorAll(".model-option").forEach((b) => {
                const active = b === btn;
                b.classList.toggle("selected", active);
                b.setAttribute("aria-checked", String(active));
            });
            updateActionState();
        });
    });

    function getRunnableBatchItems() {
        return state.batchItems.filter((it) => it.wavName && (it.status === "ready" || it.status === "done" || it.status === "error"));
    }

    function getSelectedModelHint(baseText) {
        const info = state.modelStatuses[state.selectedModel];
        if (info && info.state === "not_downloaded") {
            return t("model.firstRunHint", { base: baseText, model: state.selectedModel });
        }
        return baseText;
    }

    function updateActionState() {
        const btn = $("separateBtn");
        if (state.mode === "batch") {
            const runnable = getRunnableBatchItems();
            btn.disabled = runnable.length === 0 || state.isUploading || state.isProcessing;
            if (!state.isProcessing) {
                $("separateBtnText").textContent = runnable.length > 0
                    ? t("action.separateN", { count: runnable.length, unit: fileUnit(runnable.length) })
                    : t("action.startBatch");
                if (!state.isUploading) {
                    const base = runnable.length > 0
                        ? t("action.batchReady", { count: runnable.length, unit: fileUnit(runnable.length) })
                        : t("action.addBatchToBegin");
                    $("processStatus").textContent = getSelectedModelHint(base);
                }
            }
        } else {
            btn.disabled = !state.uploadedWav || state.isUploading || state.isProcessing;
            if (!state.isProcessing) {
                $("separateBtnText").textContent = t("action.start");
                if (!state.isUploading) {
                    const base = state.uploadedWav ? t("upload.readyToSeparate") : t("action.uploadToBegin");
                    $("processStatus").textContent = getSelectedModelHint(base);
                }
            }
        }
        btn.classList.toggle("loading", state.isProcessing);
        $("youtubeDownloadBtn").disabled = state.isUploading || state.isProcessing;
        $("youtubeUrlInput").disabled = state.isUploading || state.isProcessing;
    }

    function renderJobProgress({ stage, progress, step, status, elapsedSec }) {
        const pct = Math.max(0, Math.min(100, Math.round(progress)));
        $("jobProgress").classList.add("show");
        $("jobStage").textContent = stage;
        $("jobPct").textContent = `${pct}%`;
        $("jobElapsed").textContent = formatTime(elapsedSec);

        const bar = $("jobBarFill");
        bar.style.width = `${pct}%`;
        bar.classList.toggle("active", status === "queued" || status === "running");
        bar.classList.toggle("done", status === "done");
        bar.classList.toggle("error", status === "error");
        $("jobProgressBar").setAttribute("aria-valuenow", String(pct));

        if (status === "running" && pct >= 14 && pct < 96 && elapsedSec >= 2) {
            const estTotal = elapsedSec / (pct / 100);
            const remaining = Math.max(1, Math.round(estTotal - elapsedSec));
            $("jobEta").textContent = t("job.etaLeft", { time: formatTime(remaining) });
        } else {
            $("jobEta").textContent = "";
        }

        document.querySelectorAll(".job-step").forEach((el) => {
            const s = Number(el.dataset.step);
            el.classList.toggle("done", status === "done" || s < step);
            el.classList.toggle("active", status !== "done" && status !== "error" && s === step);
        });
    }

    async function upsertGradioTrack(track) {
        let storedInIdb = false;
        if (cacheDb) {
            try {
                // Keep at most 3 recent tracks in IndexedDB since Library sidebar is hidden in cloud mode
                const existing = await cacheDb.listTracks();
                const stale = existing
                    .filter((t) => t.name !== track.name)
                    .slice(2);
                for (const old of stale) {
                    await cacheDb.deleteTrack(old.name);
                }
                await cacheDb.saveTrack({
                    name: track.name,
                    dirname: "Browser Cache (IndexedDB)",
                    mtime: track.mtime,
                    stems: track.stems.map((s) => ({
                        name: s.name,
                        filename: s.filename,
                        blob: s.blob || null
                    }))
                });
                storedInIdb = true;
            } catch {
                // Fall back to in-memory blob cache if IndexedDB is blocked/full
            }
        }
        const entry = {
            ...track,
            dirname: storedInIdb ? "Browser Cache (IndexedDB)" : "Browser Memory (Session)"
        };
        state.tracks = [entry, ...state.tracks.filter((t) => t.name !== entry.name)];
        renderLibrary();
        return entry;
    }

    async function runGradioSeparation(uploadKey, model, quality, onStage) {
        const upload = state.gradioUploads[uploadKey];
        if (!upload || (!upload.file && !upload.fileData)) {
            throw new Error(`File "${uploadKey}" is no longer available. Please select it again.`);
        }

        // Step 1: Upload to HF Space right before GPU separation
        let fileData = upload.fileData;
        if (!fileData) {
            onStage?.("upload", 0);
            fileData = await cfg.gradioUploadFile(upload.file, (pct) => {
                onStage?.("upload", pct);
            });
            upload.fileData = fileData;
        }

        // Step 2: Run ZeroGPU stem separation (strip internal _uploadToken before sending to Gradio)
        onStage?.("separate", 0);
        const uploadToken = fileData?._uploadToken || "";
        const gradioInput = fileData ? { ...fileData } : fileData;
        if (gradioInput && "_uploadToken" in gradioInput) delete gradioInput._uploadToken;
        const [stemsList, jobToken] = await cfg.gradioCall(
            "separate_stems",
            [gradioInput, model, quality],
            { onHeartbeat: () => onStage?.("heartbeat") }
        );
        const fileItems = Array.isArray(stemsList) ? stemsList : [];
        if (!fileItems.length) {
            throw new Error("HF ZeroGPU returned no stem files.");
        }

        // Step 3: Download each stem ONCE into browser Blobs + IndexedDB cache (with retry)
        const stems = [];
        for (let i = 0; i < fileItems.length; i++) {
            const f = fileItems[i];
            const fname = f.orig_name || (f.path ? f.path.split("/").pop() : `stem_${i + 1}.wav`);
            const remoteUrl = cfg.resolveGradioFileUrl(f);
            onStage?.("cache", i + 1, fileItems.length, fname);
            let blob;
            try {
                blob = cfg.fetchBlobWithRetry
                    ? await cfg.fetchBlobWithRetry(remoteUrl)
                    : await fetch(remoteUrl).then((r) => {
                        if (!r.ok) throw new Error(`HTTP ${r.status}`);
                        return r.blob();
                    });
            } catch (err) {
                throw new Error(`Failed to fetch separated stem ${fname}: ${err.message || err}`);
            }
            stems.push({
                name: stripExt(fname) || fname,
                filename: fname,
                blob,
                url: ""
            });
        }

        // Step 4: Ask HF Space to delete temp job & assembled upload files immediately (fire-and-forget)
        if (typeof jobToken === "string" && jobToken.startsWith("sep_")) {
            cfg.gradioCall("cleanup_job", [jobToken]).catch(() => {});
        }
        if (typeof uploadToken === "string" && uploadToken.startsWith("up_")) {
            cfg.gradioCall("cleanup_job", [uploadToken]).catch(() => {});
        }
        upload.fileData = null;

        const track = {
            name: upload.trackName || stripExt(uploadKey) || uploadKey,
            dirname: "Browser Cache (IndexedDB)",
            mtime: Math.floor(Date.now() / 1000),
            stems,
            sourceFile: upload.file || null
        };
        return await upsertGradioTrack(track);
    }

    // Separation Request (Single or Batch Async Job with Live Progress)
    $("separateBtn").addEventListener("click", async () => {
        if (state.isProcessing || state.isUploading) return;
        const isBatch = state.mode === "batch";
        const runnableBatch = isBatch ? getRunnableBatchItems() : [];
        if (isBatch && runnableBatch.length === 0) return;
        if (!isBatch && !state.uploadedWav) return;

        hideAlert();
        state.isProcessing = true;
        updateActionState();
        $("separateBtnText").textContent = isBatch
            ? t("action.separatingN", { count: runnableBatch.length })
            : t("action.separating");

        if (isBatch) {
            runnableBatch.forEach((it) => {
                it.status = "queued";
                it.progress = 0;
                it.stage = t("batch.statusQueued");
                it.result = null;
                it.error = null;
            });
            renderBatchQueue();
        }

        const startTs = Date.now();
        let lastJobState = {
            stage: isBatch ? t("job.startingBatch", { count: runnableBatch.length }) : t("job.starting"),
            progress: 2,
            step: 1,
            status: "queued"
        };

        const syncDisplay = () => {
            const elapsedSec = Math.floor((Date.now() - startTs) / 1000);
            $("processStatus").textContent = `${lastJobState.stage} (${formatTime(elapsedSec)})`;
            renderJobProgress({ ...lastJobState, elapsedSec });
        };

        syncDisplay();
        const timerId = setInterval(syncDisplay, 500);

        try {
            if (isGradio()) {
                if (isBatch) {
                    let ok = 0;
                    let fail = 0;
                    const total = runnableBatch.length;
                    for (let idx = 0; idx < total; idx++) {
                        const item = runnableBatch[idx];
                        const basePct = Math.round((idx / total) * 100);
                        item.status = "running";
                        item.progress = 20;
                        item.stage = "HF ZeroGPU...";
                        renderBatchQueue();
                        lastJobState = {
                            stage: t("job.batchFileCloud", { idx: idx + 1, total, name: item.origName }),
                            progress: Math.max(5, basePct),
                            step: 2,
                            status: "running"
                        };
                        syncDisplay();
                        try {
                            const track = await runGradioSeparation(
                                item.wavName,
                                state.selectedModel,
                                state.quality,
                                (phase, a, b) => {
                                    if (phase === "upload") {
                                        item.progress = Math.max(5, Math.round(a * 0.25));
                                        item.stage = t("batch.statusUploading", { pct: a });
                                    } else if (phase === "separate") {
                                        item.progress = 30;
                                        item.stage = "HF ZeroGPU...";
                                    } else if (phase === "heartbeat") {
                                        item.progress = Math.min(82, item.progress + 5);
                                    } else if (phase === "cache") {
                                        item.progress = 85 + Math.round((a / Math.max(1, b)) * 13);
                                        item.stage = t("batch.statusCaching", { done: a, total: b });
                                    }
                                    renderBatchQueue();
                                }
                            );
                            item.status = "done";
                            item.progress = 100;
                            item.stage = t("batch.statusCached");
                            item.result = {
                                track_name: track.name,
                                dirname: track.dirname,
                                stems: track.stems,
                                sourceFile: track.sourceFile || null
                            };
                            ok++;
                            if (ok === 1 && !state.isPlaying) {
                                loadTrackIntoMixer(track);
                            }
                        } catch (fileErr) {
                            fail++;
                            item.status = "error";
                            item.stage = t("batch.statusFailed");
                            item.error = fileErr.message || t("job.failed");
                        }
                        renderBatchQueue();
                    }
                    const elapsed = Math.floor((Date.now() - startTs) / 1000);
                    const msg = fail > 0
                        ? t("job.batchPartial", { time: formatTime(elapsed), ok, fail })
                        : t("job.batchCompleteCached", { ok, unit: fileUnit(ok), time: formatTime(elapsed) });
                    lastJobState = {
                        stage: msg,
                        progress: 100,
                        step: 3,
                        status: ok === 0 && fail > 0 ? "error" : "done"
                    };
                    syncDisplay();
                    $("processStatus").textContent = msg;
                    showAlert(msg, fail > 0 ? "error" : "success");
                } else {
                    lastJobState = {
                        stage: t("job.uploadingCloud"),
                        progress: 4,
                        step: 1,
                        status: "running"
                    };
                    syncDisplay();
                    let inSeparatePhase = false;
                    const progressTick = setInterval(() => {
                        if (inSeparatePhase && lastJobState.status === "running") {
                            lastJobState = {
                                stage: t("job.separatingCloud", { model: state.selectedModel, quality: state.quality }),
                                progress: Math.min(82, lastJobState.progress + 3),
                                step: 2,
                                status: "running"
                            };
                        }
                    }, 1200);
                    try {
                        const track = await runGradioSeparation(
                            state.uploadedWav,
                            state.selectedModel,
                            state.quality,
                            (phase, a, b, fname) => {
                                if (phase === "upload") {
                                    inSeparatePhase = false;
                                    lastJobState = {
                                        stage: t("job.uploadingCloudPct", { pct: a }),
                                        progress: Math.max(4, Math.round(4 + a * 0.14)),
                                        step: 1,
                                        status: "running"
                                    };
                                    syncDisplay();
                                } else if (phase === "separate") {
                                    inSeparatePhase = true;
                                    lastJobState = {
                                        stage: t("job.separatingCloud", { model: state.selectedModel, quality: state.quality }),
                                        progress: 22,
                                        step: 2,
                                        status: "running"
                                    };
                                    syncDisplay();
                                } else if (phase === "cache") {
                                    inSeparatePhase = false;
                                    const pct = 84 + Math.round((a / Math.max(1, b)) * 14);
                                    lastJobState = {
                                        stage: t("job.cachingCloud", { done: a, total: b, name: fname }),
                                        progress: pct,
                                        step: 3,
                                        status: "running"
                                    };
                                    syncDisplay();
                                }
                            }
                        );
                        const elapsed = Math.floor((Date.now() - startTs) / 1000);
                        lastJobState = {
                            stage: t("job.cachedCloud"),
                            progress: 100,
                            step: 3,
                            status: "done"
                        };
                        syncDisplay();
                        $("processStatus").textContent = t("job.completedCached", { time: formatTime(elapsed) });
                        showAlert(t("job.separatedCachedAlert", { name: track.name, count: track.stems.length }), "success");
                        loadTrackIntoMixer(track);
                    } finally {
                        clearInterval(progressTick);
                    }
                }
            } else {
                let createResp;
                if (isBatch) {
                    createResp = await fetch(apiUrl("/jobs/batch"), {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            wav_names: runnableBatch.map((it) => it.wavName),
                            model: state.selectedModel,
                            quality: state.quality
                        })
                    });
                } else {
                    const body = new URLSearchParams({
                        wav_name: state.uploadedWav,
                        model: state.selectedModel,
                        quality: state.quality
                    });
                    createResp = await fetch(apiUrl("/jobs"), {
                        method: "POST",
                        headers: { "Content-Type": "application/x-www-form-urlencoded" },
                        body
                    });
                }

                const created = await createResp.json();
                if (created.code !== 0) {
                    throw new Error(created.msg || "Could not start separation job.");
                }

                const jobId = created.job_id;
                let lastCompletedCount = 0;

                while (true) {
                    await new Promise((r) => setTimeout(r, 350));
                    const pollResp = await fetch(apiUrl(`/jobs/${encodeURIComponent(jobId)}`));
                    const job = await pollResp.json();
                    if (job.code !== 0) {
                        throw new Error(job.msg || "Lost connection to job.");
                    }

                    lastJobState = {
                        stage: job.stage || "Separating...",
                        progress: job.progress ?? lastJobState.progress,
                        step: job.step || lastJobState.step,
                        status: job.status
                    };

                    if (isBatch && Array.isArray(job.items)) {
                        job.items.forEach((srvItem) => {
                            const localItem = state.batchItems.find((it) => it.wavName === srvItem.wav_name);
                            if (localItem) {
                                localItem.status = srvItem.status;
                                localItem.progress = srvItem.progress;
                                localItem.stage = srvItem.stage;
                                localItem.result = srvItem.result;
                                localItem.error = srvItem.error;
                            }
                        });
                        renderBatchQueue();
                        if ((job.completed_count || 0) > lastCompletedCount) {
                            lastCompletedCount = job.completed_count;
                            fetchLibrary();
                        }
                    }

                    syncDisplay();

                    if (job.status === "error") {
                        throw new Error(job.error || "Separation failed.");
                    }
                    if (job.status === "done") {
                        const elapsed = Math.floor((Date.now() - startTs) / 1000);
                        if (isBatch) {
                            const ok = job.completed_count || 0;
                            const fail = job.failed_count || 0;
                            const msg = fail > 0
                                ? t("job.batchPartial", { time: formatTime(elapsed), ok, fail })
                                : t("job.batchComplete", { ok, unit: fileUnit(ok), time: formatTime(elapsed) });
                            $("processStatus").textContent = msg;
                            showAlert(msg, fail > 0 ? "error" : "success");
                            const firstDone = state.batchItems.find((it) => it.status === "done" && it.result);
                            if (firstDone && !state.isPlaying) {
                                loadTrackIntoMixer({
                                    name: firstDone.result.track_name,
                                    dirname: firstDone.result.dirname,
                                    stems: firstDone.result.stems
                                });
                            }
                            await fetchLibrary();
                        } else {
                            const res = job.result;
                            const stems = res.stems || res.urllist.map((url, i) => ({
                                name: res.data[i],
                                filename: `${res.data[i]}.wav`,
                                url
                            }));
                            const track = {
                                name: res.track_name || state.uploadedWav.replace(/\.wav$/i, ""),
                                dirname: res.dirname,
                                stems
                            };
                            $("processStatus").textContent = t("job.completed", { time: formatTime(elapsed) });
                            showAlert(t("job.separatedAlert", { name: track.name, count: stems.length }), "success");
                            loadTrackIntoMixer(track);
                            await fetchLibrary();
                        }
                        break;
                    }
                }
            }
        } catch (err) {
            const elapsedSec = Math.floor((Date.now() - startTs) / 1000);
            lastJobState = {
                stage: err.message || t("job.failed"),
                progress: lastJobState.progress,
                step: lastJobState.step,
                status: "error"
            };
            renderJobProgress({ ...lastJobState, elapsedSec });
            showAlert(err.message || t("job.failed"));
            $("processStatus").textContent = t("job.failed");
        } finally {
            clearInterval(timerId);
            state.isProcessing = false;
            updateActionState();
            fetchModelStatuses();
            if (isBatch) renderBatchQueue();
        }
    });

    // Library
    async function fetchLibrary() {
        if (isGradio()) {
            state.tracks = cacheDb ? await cacheDb.listTracks() : [];
            const copyBtn = $("copyPathBtn");
            if (copyBtn) copyBtn.style.display = "none";
            renderLibrary();
            return;
        }
        try {
            const resp = await fetch(apiUrl("/history"));
            const res = await resp.json();
            if (res.code === 0) {
                state.tracks = res.tracks || [];
                renderLibrary();
            }
        } catch {
            $("libraryList").innerHTML = `<div class="library-empty">${escapeHtml(t("library.loadError"))}</div>`;
        }
    }

    function renderLibrary() {
        const q = $("librarySearch").value.trim().toLowerCase();
        const filtered = q
            ? state.tracks.filter((tItem) => tItem.name.toLowerCase().includes(q))
            : state.tracks;

        $("libraryCount").textContent = String(state.tracks.length);

        if (!filtered.length) {
            const emptyMsg = q
                ? t("library.noMatch")
                : (isGradio() ? t("library.emptyCloud") : t("library.emptyLocal"));
            $("libraryList").innerHTML = `<div class="library-empty">${escapeHtml(emptyMsg)}</div>`;
            return;
        }

        const activeName = state.activeTrack?.name;
        const cloudMode = isGradio();
        $("libraryList").innerHTML = filtered.map((tItem) => {
            const itemBtn = `
                <button type="button" class="library-item ${tItem.name === activeName ? "active" : ""}" data-track="${escapeHtml(tItem.name)}">
                    <div class="library-name" title="${escapeHtml(tItem.name)}">${escapeHtml(tItem.name)}</div>
                    <div class="library-meta">
                        <span class="stem-count-pill">${escapeHtml(t("library.stemsCount", { count: tItem.stems.length }))}</span>
                        <span>${formatDate(tItem.mtime)}</span>
                    </div>
                </button>
            `;
            if (!cloudMode) return itemBtn;
            return `
                <div class="library-item-wrap">
                    ${itemBtn}
                    <button type="button" class="library-del-btn" data-del-track="${escapeHtml(tItem.name)}" title="${escapeHtml(t("library.removeCacheTitle"))}" aria-label="${escapeHtml(t("library.removeCacheTitle"))}">&times;</button>
                </div>
            `;
        }).join("");
    }

    $("librarySearch").addEventListener("input", renderLibrary);
    $("libraryList").addEventListener("click", async (e) => {
        const delBtn = e.target.closest("[data-del-track]");
        if (delBtn && isGradio()) {
            const name = delBtn.dataset.delTrack;
            if (cacheDb) await cacheDb.deleteTrack(name);
            state.tracks = state.tracks.filter((tItem) => tItem.name !== name);
            if (state.activeTrack?.name === name) {
                cleanupAudio();
                state.activeTrack = null;
                $("mixerActive").classList.remove("show");
                $("presetBar").classList.remove("show");
                $("mixerEmpty").style.display = "";
            }
            renderLibrary();
            showToast(t("library.removedCache", { name }));
            return;
        }
        const item = e.target.closest(".library-item");
        if (!item) return;
        const track = state.tracks.find((t) => t.name === item.dataset.track);
        if (track) {
            loadTrackIntoMixer(track);
            renderLibrary();
        }
    });

    // Synchronized Stem Mixer
    function cleanupAudio() {
        cancelAnimationFrame(state.rafId);
        state.isPlaying = false;
        state.stems.forEach((s) => {
            s.audio.pause();
            s.audio.removeAttribute("src");
            s.audio.load();
            if (s._isObjectUrl && s.url) {
                URL.revokeObjectURL(s.url);
            }
        });
        state.stems = [];
        state.duration = 0;
        updatePlayIcon();
    }

    function sortStems(stems) {
        return [...stems].sort((a, b) => {
            const ia = STEM_ORDER.indexOf(a.name.toLowerCase());
            const ib = STEM_ORDER.indexOf(b.name.toLowerCase());
            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
    }

    function loadTrackIntoMixer(track) {
        cleanupAudio();
        state.activeTrack = track;

        const sorted = sortStems(track.stems);
        state.stems = sorted.map((s) => {
            const audio = new Audio();
            audio.preload = "auto";
            let resolvedUrl = apiUrl(s.url);
            let isObjUrl = false;
            if (s.blob instanceof Blob) {
                resolvedUrl = URL.createObjectURL(s.blob);
                isObjUrl = true;
            }
            audio.src = resolvedUrl;
            audio.addEventListener("loadedmetadata", () => {
                if (Number.isFinite(audio.duration) && audio.duration > state.duration) {
                    state.duration = audio.duration;
                    $("seekBar").max = String(state.duration);
                    $("totalTime").textContent = formatTime(state.duration);
                }
            });
            return {
                ...s,
                url: resolvedUrl,
                _isObjectUrl: isObjUrl,
                audio,
                volume: 1,
                muted: false,
                solo: false
            };
        });

        if (state.stems[0]) {
            state.stems[0].audio.addEventListener("ended", () => {
                if (state.loop) {
                    seekAll(0);
                    playAll();
                } else {
                    pauseAll();
                    seekAll(0);
                }
            });
        }

        $("mixerEmpty").style.display = "none";
        $("mixerActive").classList.add("show");
        $("presetBar").classList.add("show");
        $("mixerTrackTitle").textContent = track.name;
        $("mixerTrackPath").textContent = track.dirname || "";
        $("mixerTrackPath").title = track.dirname || "";
        $("seekBar").value = "0";
        $("seekBar").max = "100";
        $("currentTime").textContent = "0:00";
        $("totalTime").textContent = "0:00";

        const hasVocals = state.stems.some((s) => s.name.toLowerCase() === "vocals");
        document.querySelector('[data-preset="karaoke"]').style.display = hasVocals ? "" : "none";
        document.querySelector('[data-preset="vocals"]').style.display = hasVocals ? "" : "none";

        renderStems();
        applyMixVolumes();
        renderLibrary();
        loadLyricsForTrack(track.name);
    }

    function renderStems() {
        const list = $("stemsList");
        list.innerHTML = state.stems.map((s, idx) => {
            const color = STEM_COLORS[s.name.toLowerCase()] || "#6366f1";
            const label = stemLabel(s.name);
            return `
                <div class="stem-row" data-idx="${idx}" style="--stem-color: ${color}">
                    <div class="stem-label">
                        <span class="stem-swatch"></span>
                        <span class="stem-name-text" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
                    </div>
                    <div class="ms-group">
                        <button type="button" class="ms-btn mute" data-action="mute" title="${escapeHtml(t("mixer.muteTitle", { name: label }))}">M</button>
                        <button type="button" class="ms-btn solo" data-action="solo" title="${escapeHtml(t("mixer.soloTitle", { name: label, num: idx + 1 }))}">S</button>
                    </div>
                    <input type="range" class="stem-vol" min="0" max="100" value="${Math.round(s.volume * 100)}" aria-label="${escapeHtml(label)} volume">
                    <span class="vol-pct">${Math.round(s.volume * 100)}%</span>
                    <a class="dl-btn" href="${escapeHtml(downloadUrl(s.url, state.activeTrack.name + "_" + s.filename))}" download="${escapeHtml(state.activeTrack.name + "_" + s.filename)}" title="${escapeHtml(t("mixer.downloadTitle", { filename: s.filename }))}" aria-label="${escapeHtml(t("mixer.downloadTitle", { filename: s.filename }))}">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
                        </svg>
                    </a>
                </div>
            `;
        }).join("");
    }

    function applyMixVolumes() {
        const anySolo = state.stems.some((s) => s.solo);
        const rows = $("stemsList").querySelectorAll(".stem-row");

        state.stems.forEach((s, idx) => {
            const audible = !s.muted && (!anySolo || s.solo);
            s.audio.volume = audible ? Math.max(0, Math.min(1, s.volume * state.masterVolume)) : 0;
            const row = rows[idx];
            if (row) {
                row.classList.toggle("silenced", !audible);
                row.querySelector('[data-action="mute"]').classList.toggle("active", s.muted);
                row.querySelector('[data-action="solo"]').classList.toggle("active", s.solo);
                row.querySelector(".stem-vol").value = String(Math.round(s.volume * 100));
                row.querySelector(".vol-pct").textContent = `${Math.round(s.volume * 100)}%`;
            }
        });

        updatePresetHighlight();
    }

    function updatePresetHighlight() {
        const allBtn = document.querySelector('[data-preset="all"]');
        const karaokeBtn = document.querySelector('[data-preset="karaoke"]');
        const vocalsBtn = document.querySelector('[data-preset="vocals"]');
        if (!state.stems.length) return;

        const noneMutedOrSolo = state.stems.every((s) => !s.muted && !s.solo);
        const isKaraoke = state.stems.every((s) =>
            s.name.toLowerCase() === "vocals" ? (s.muted && !s.solo) : (!s.muted && !s.solo)
        );
        const isVocalsOnly = state.stems.every((s) =>
            s.name.toLowerCase() === "vocals" ? (!s.muted && s.solo) : (!s.solo)
        );

        allBtn.classList.toggle("active", noneMutedOrSolo);
        karaokeBtn.classList.toggle("active", isKaraoke);
        vocalsBtn.classList.toggle("active", isVocalsOnly);
    }

    async function triggerBlobDownload(url, filename) {
        try {
            showToast(t("mixer.downloading", { filename: filename || "audio" }));
            const resp = await fetch(url);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const blob = await resp.blob();
            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = blobUrl;
            a.download = filename || "download.wav";
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
        } catch {
            window.open(url, "_blank", "noopener");
        }
    }

    $("stemsList").addEventListener("click", (e) => {
        const dl = e.target.closest(".dl-btn");
        if (dl && isGradio() && !dl.href.startsWith("blob:")) {
            e.preventDefault();
            triggerBlobDownload(dl.href, dl.getAttribute("download") || "stem.wav");
            return;
        }
        const btn = e.target.closest(".ms-btn");
        if (!btn) return;
        const idx = Number(btn.closest(".stem-row").dataset.idx);
        const stem = state.stems[idx];
        if (!stem) return;
        if (btn.dataset.action === "mute") {
            stem.muted = !stem.muted;
        } else if (btn.dataset.action === "solo") {
            stem.solo = !stem.solo;
            if (stem.solo) stem.muted = false;
        }
        applyMixVolumes();
    });

    $("stemsList").addEventListener("input", (e) => {
        if (!e.target.classList.contains("stem-vol")) return;
        const idx = Number(e.target.closest(".stem-row").dataset.idx);
        const stem = state.stems[idx];
        if (!stem) return;
        stem.volume = Number(e.target.value) / 100;
        applyMixVolumes();
    });

    // Presets
    $("presetBar").addEventListener("click", (e) => {
        const btn = e.target.closest(".chip-btn");
        if (!btn || !state.stems.length) return;
        const preset = btn.dataset.preset;
        state.stems.forEach((s) => {
            const isVocals = s.name.toLowerCase() === "vocals";
            if (preset === "all") {
                s.muted = false;
                s.solo = false;
            } else if (preset === "karaoke") {
                s.solo = false;
                s.muted = isVocals;
            } else if (preset === "vocals") {
                s.muted = false;
                s.solo = isVocals;
            }
        });
        applyMixVolumes();
    });

    $("copyPathBtn").addEventListener("click", async () => {
        const path = state.activeTrack?.dirname;
        if (!path) return;
        try {
            await navigator.clipboard.writeText(path);
            showToast(t("mixer.pathCopied"));
        } catch {
            showToast(path);
        }
    });

    // Transport Controls
    function updatePlayIcon() {
        $("playIcon").innerHTML = state.isPlaying
            ? '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>'
            : '<polygon points="6 4 20 12 6 20 6 4"/>';
    }

    function getMasterTime() {
        return state.stems[0]?.audio.currentTime || 0;
    }

    function seekAll(time) {
        const clamped = Math.max(0, Math.min(state.duration || 0, time));
        state.stems.forEach((s) => {
            if (Number.isFinite(s.audio.duration)) {
                s.audio.currentTime = Math.min(clamped, s.audio.duration);
            } else {
                s.audio.currentTime = clamped;
            }
        });
        $("seekBar").value = String(clamped);
        $("currentTime").textContent = formatTime(clamped);
        updateSyncedLyricsHighlight(clamped, true);
    }

    async function playAll() {
        if (!state.stems.length) return;
        const t = getMasterTime();
        state.stems.forEach((s) => {
            if (Math.abs(s.audio.currentTime - t) > 0.04) {
                s.audio.currentTime = t;
            }
        });
        try {
            await Promise.all(state.stems.map((s) => s.audio.play()));
            state.isPlaying = true;
            updatePlayIcon();
            tickPlayback();
        } catch {
            pauseAll();
        }
    }

    function pauseAll() {
        state.stems.forEach((s) => s.audio.pause());
        state.isPlaying = false;
        cancelAnimationFrame(state.rafId);
        updatePlayIcon();
    }

    function tickPlayback(now = performance.now()) {
        if (!state.isPlaying || !state.stems.length) return;
        const refTime = getMasterTime();

        if (!state.isSeeking) {
            $("seekBar").value = String(refTime);
            $("currentTime").textContent = formatTime(refTime);
        }
        updateSyncedLyricsHighlight(refTime, false);

        if (now - state.lastSyncCheck > 500) {
            state.lastSyncCheck = now;
            for (let i = 1; i < state.stems.length; i++) {
                const a = state.stems[i].audio;
                if (!a.paused && Math.abs(a.currentTime - refTime) > 0.08) {
                    a.currentTime = refTime;
                }
            }
        }
        state.rafId = requestAnimationFrame(tickPlayback);
    }

    $("playPauseBtn").addEventListener("click", () => {
        if (state.isPlaying) pauseAll();
        else playAll();
    });
    $("restartBtn").addEventListener("click", () => seekAll(0));
    $("backBtn").addEventListener("click", () => seekAll(getMasterTime() - 5));
    $("fwdBtn").addEventListener("click", () => seekAll(getMasterTime() + 5));
    $("loopBtn").addEventListener("click", () => {
        state.loop = !state.loop;
        $("loopBtn").classList.toggle("active", state.loop);
    });
    $("masterVolume").addEventListener("input", (e) => {
        state.masterVolume = Number(e.target.value) / 100;
        applyMixVolumes();
    });

    const seekBar = $("seekBar");
    seekBar.addEventListener("pointerdown", () => { state.isSeeking = true; });
    seekBar.addEventListener("input", () => {
        $("currentTime").textContent = formatTime(Number(seekBar.value));
    });
    seekBar.addEventListener("change", () => {
        seekAll(Number(seekBar.value));
        state.isSeeking = false;
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
        const tag = document.activeElement?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        if (!state.stems.length) return;

        if (e.code === "Space") {
            e.preventDefault();
            if (state.isPlaying) pauseAll();
            else playAll();
        } else if (e.code === "ArrowLeft") {
            e.preventDefault();
            seekAll(getMasterTime() - 5);
        } else if (e.code === "ArrowRight") {
            e.preventDefault();
            seekAll(getMasterTime() + 5);
        } else if (e.key === "r" || e.key === "R") {
            e.preventDefault();
            seekAll(0);
        } else if (e.key >= "1" && e.key <= "6") {
            const idx = Number(e.key) - 1;
            if (state.stems[idx]) {
                state.stems[idx].solo = !state.stems[idx].solo;
                if (state.stems[idx].solo) state.stems[idx].muted = false;
                applyMixVolumes();
            }
        }
    });

    // Synced Lyrics Engine (LRCLIB + Local Track Cache)
    function parseLrc(lrcText) {
        if (!lrcText) return [];
        const lines = [];
        const timeTagRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
        for (const rawLine of lrcText.split(/\r?\n/)) {
            const times = [];
            let match;
            timeTagRe.lastIndex = 0;
            while ((match = timeTagRe.exec(rawLine)) !== null) {
                const min = Number(match[1]);
                const sec = Number(match[2]);
                const fracRaw = match[3] || "0";
                const frac = Number(fracRaw) / Math.pow(10, fracRaw.length);
                times.push(min * 60 + sec + frac);
            }
            if (!times.length) continue;
            const text = rawLine.replace(timeTagRe, "").trim();
            if (!text) continue;
            for (const t of times) {
                lines.push({ time: t, text });
            }
        }
        lines.sort((a, b) => a.time - b.time);
        return lines;
    }

    function formatLrcTimestamp(sec) {
        const clamped = Math.max(0, Number(sec) || 0);
        const mins = Math.floor(clamped / 60);
        const rem = clamped - mins * 60;
        const secStr = rem.toFixed(2).padStart(5, "0");
        return `[${String(mins).padStart(2, "0")}:${secStr}]`;
    }

    function applyLyricsRecord(record) {
        state.lyrics = record || null;
        state.lyricsOffset = Number(record?.offset || 0);
        state.lyricsActiveIdx = -1;
        state.isEditingLyrics = false;
        state.lyricsLines = record?.syncedLyrics ? parseLrc(record.syncedLyrics) : [];

        const hasSynced = state.lyricsLines.length > 0;
        const hasPlain = Boolean(record?.plainLyrics);
        const badge = $("lyricsBadge");

        if (record && (hasSynced || hasPlain)) {
            const label = [record.trackName, record.artistName].filter(Boolean).join(" — ");
            $("lyricsMeta").textContent = label;
            $("lyricsMeta").title = label;
            badge.style.display = "";
            badge.className = `lyrics-badge ${hasSynced ? "" : "plain"}`;
            const modeLabel = hasSynced ? t("lyrics.synced") : t("lyrics.plain");
            badge.textContent = record.source ? `${modeLabel} • ${record.source}` : modeLabel;
            $("lyricsOffsetCtrl").style.display = hasSynced ? "inline-flex" : "none";
            $("lyricsOffsetVal").textContent = `${state.lyricsOffset >= 0 ? "+" : ""}${state.lyricsOffset.toFixed(1)}s`;
            $("lyricsCopyBtn").style.display = "";
            $("lyricsDownloadBtn").style.display = "";
            $("lyricsDownloadBtn").textContent = hasSynced ? t("lyrics.saveLrc") : t("lyrics.saveTxt");
        } else {
            $("lyricsMeta").textContent = "";
            badge.style.display = "none";
            $("lyricsOffsetCtrl").style.display = "none";
            $("lyricsCopyBtn").style.display = "none";
            $("lyricsDownloadBtn").style.display = "none";
        }

        const vp = $("lyricsViewport");
        if (hasSynced) {
            const tip = escapeHtml(t("lyrics.lineTooltip"));
            vp.innerHTML = state.lyricsLines.map((line, idx) => `
                <button type="button" class="lyric-line" data-lyric-idx="${idx}" data-lyric-time="${line.time}" title="${tip}">
                    <span class="lyric-line-time">${formatTime(line.time)}</span><span class="lyric-line-text">${escapeHtml(line.text)}</span>
                </button>
            `).join("");
            updateSyncedLyricsHighlight(getMasterTime(), true);
        } else if (hasPlain) {
            vp.innerHTML = `<div class="lyrics-plain" title="${escapeHtml(t("lyrics.plainTooltip"))}">${escapeHtml(record.plainLyrics)}</div>`;
        } else {
            vp.innerHTML = `<div class="lyrics-placeholder" title="${escapeHtml(t("lyrics.plainTooltip"))}">${t("lyrics.placeholderHtml")}</div>`;
        }
    }

    function updateSyncedLyricsHighlight(currentTime, forceScroll) {
        if (!state.lyricsLines.length || state.isEditingLyrics) return;
        const t = currentTime + state.lyricsOffset;
        let idx = -1;
        for (let i = 0; i < state.lyricsLines.length; i++) {
            if (state.lyricsLines[i].time <= t + 0.05) idx = i;
            else break;
        }
        if (idx === state.lyricsActiveIdx && !forceScroll) return;
        state.lyricsActiveIdx = idx;

        const vp = $("lyricsViewport");
        const nodes = vp.querySelectorAll(".lyric-line");
        nodes.forEach((node, i) => {
            node.classList.toggle("active", i === idx);
            node.classList.toggle("past", idx >= 0 && i < idx);
        });
        if (idx >= 0 && nodes[idx]) {
            const targetTop = nodes[idx].offsetTop - vp.offsetTop - vp.clientHeight / 2 + nodes[idx].clientHeight / 2;
            vp.scrollTo({ top: Math.max(0, targetTop), behavior: forceScroll ? "auto" : "smooth" });
        }
    }

    function renderLyricsCandidates() {
        const box = $("lyricsCandidates");
        if (!state.lyricsCandidates.length) {
            box.innerHTML = "";
            return;
        }
        const activeId = state.lyrics?.id;
        box.innerHTML = state.lyricsCandidates.slice(0, 10).map((c, idx) => `
            <button type="button" class="lyrics-candidate ${activeId && c.id === activeId ? "selected" : ""}" data-cand-idx="${idx}">
                <span class="lyrics-cand-main">
                    <strong>${escapeHtml(c.trackName || "Untitled")}</strong>
                    ${c.artistName ? `<span class="lyrics-cand-artist"> — ${escapeHtml(c.artistName)}</span>` : ""}
                </span>
                <span class="lyrics-cand-right">
                    <span>${c.duration ? formatTime(c.duration) : ""}</span>
                    <span class="lyrics-badge ${c.syncedLyrics ? "" : "plain"}">${escapeHtml(c.syncedLyrics ? t("lyrics.synced") : t("lyrics.plain"))}</span>
                </span>
            </button>
        `).join("");
    }

    async function persistLyrics(trackName, record) {
        if (!trackName || !record) return;
        if (isGradio()) {
            try {
                localStorage.setItem(`vs_lyrics_${trackName}`, JSON.stringify(record));
            } catch {
                // ignore storage errors
            }
            return;
        }
        try {
            await fetch(apiUrl("/lyrics/save"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ track: trackName, lyrics: record })
            });
        } catch {
            // non-fatal
        }
    }

    async function queryLrclibDirect(query, duration) {
        const params = new URLSearchParams({ q: query });
        const lrclibBase = (cfg && cfg.getLrclibBase && cfg.getLrclibBase()) || "https://lrclib.net";
        const resp = await fetch(`${lrclibBase}/api/search?${params.toString()}`);
        if (!resp.ok) throw new Error(`LRCLIB HTTP ${resp.status}`);
        const rawItems = await resp.json();
        if (!Array.isArray(rawItems)) return [];
        const durNum = duration != null && Number.isFinite(Number(duration)) ? Number(duration) : null;
        const candidates = [];
        for (const item of rawItems) {
            const synced = (item.syncedLyrics || "").trim() || null;
            const plain = (item.plainLyrics || "").trim() || null;
            if (!synced && !plain) continue;
            const itemDur = item.duration ?? null;
            const durDiff = (durNum !== null && itemDur !== null)
                ? Math.abs(Number(itemDur) - durNum)
                : 999.0;
            candidates.push({
                id: item.id,
                trackName: item.trackName || "",
                artistName: item.artistName || "",
                albumName: item.albumName || "",
                duration: itemDur,
                syncedLyrics: synced,
                plainLyrics: plain,
                source: "LRCLIB",
                _s0: synced ? 0 : 1,
                _s1: durDiff <= 5 ? 0 : (durDiff <= 15 ? 1 : 2),
                _s2: durDiff
            });
        }
        candidates.sort((a, b) => (a._s0 - b._s0) || (a._s1 - b._s1) || (a._s2 - b._s2));
        candidates.forEach((c) => { delete c._s0; delete c._s1; delete c._s2; });
        return candidates;
    }

    async function searchLyricsOnline(query, duration, autoPick = false, token = state.lyricsReqToken) {
        const q = (query || "").trim();
        if (!q) return;
        if (!autoPick) {
            $("lyricsCandidates").innerHTML = `<div style="font-size:12px;color:var(--text-dim);padding:6px 2px">${escapeHtml(t("lyrics.searchingLrclib"))}</div>`;
        }
        try {
            let res;
            if (isGradio()) {
                // Query LRCLIB directly from browser (zero HF Space load!)
                const results = await queryLrclibDirect(q, duration);
                res = { code: 0, results };
            } else {
                const params = new URLSearchParams({ q });
                if (duration) params.set("duration", String(duration));
                const resp = await fetch(apiUrl(`/lyrics/search?${params.toString()}`));
                res = await resp.json();
            }
            if (token !== state.lyricsReqToken) return;

            if (res.code !== 0) {
                state.lyricsCandidates = [];
                $("lyricsCandidates").innerHTML = `<div style="font-size:12px;color:var(--danger);padding:6px 2px">${escapeHtml(res.msg || t("lyrics.lrclibError"))}</div>`;
                if (autoPick) applyLyricsRecord(null);
                return;
            }
            state.lyricsCandidates = res.results || [];
            if (autoPick) {
                if (state.lyricsCandidates.length > 0) {
                    const best = { ...state.lyricsCandidates[0], offset: 0 };
                    applyLyricsRecord(best);
                    persistLyrics(state.activeTrack?.name, best);
                } else {
                    applyLyricsRecord(null);
                    $("lyricsSearchBox").classList.add("show");
                }
            }
            renderLyricsCandidates();
            if (!autoPick && !state.lyricsCandidates.length) {
                $("lyricsCandidates").innerHTML = `<div style="font-size:12px;color:var(--text-dim);padding:6px 2px">${escapeHtml(t("lyrics.noMatches"))}</div>`;
            }
        } catch {
            if (token !== state.lyricsReqToken) return;
            if (autoPick) {
                $("lyricsViewport").innerHTML = `<div class="lyrics-placeholder">${escapeHtml(t("lyrics.lrclibError"))}</div>`;
            }
        }
    }

    function setLyricsBusy(show, stage = "", pct = null) {
        const bar = $("lyricsBusyBar");
        bar.classList.toggle("show", show);
        if (show) {
            $("lyricsBusyStage").textContent = stage;
            $("lyricsBusyPct").textContent = pct !== null ? `${Math.round(pct)}%` : "";
            const fill = $("lyricsBusyFill");
            fill.style.width = pct !== null ? `${Math.max(5, Math.min(100, pct))}%` : "45%";
            fill.classList.remove("done", "error");
        }
        $("lyricsFingerprintBtn").disabled = show;
        $("lyricsWhisperBtn").disabled = show;
        $("whisperModelSelect").disabled = show;
        $("whisperLangSelect").disabled = show;
    }

    async function loadLyricsForTrack(trackName) {
        const token = ++state.lyricsReqToken;
        state.lyrics = null;
        state.lyricsLines = [];
        state.lyricsCandidates = [];
        state.lyricsActiveIdx = -1;
        setLyricsBusy(false);
        $("lyricsCandidates").innerHTML = "";
        $("lyricsSearchBox").classList.remove("show");
        $("lyricsMeta").textContent = "";
        $("lyricsBadge").style.display = "none";
        $("lyricsOffsetCtrl").style.display = "none";
        $("lyricsCopyBtn").style.display = "none";
        $("lyricsDownloadBtn").style.display = "none";
        $("lyricsViewport").innerHTML = `<div class="lyrics-placeholder">${escapeHtml(t("lyrics.searching"))}</div>`;

        try {
            if (isGradio()) {
                const suggested = cleanTrackQuery(trackName);
                $("lyricsQueryInput").value = suggested;
                try {
                    const cachedRaw = localStorage.getItem(`vs_lyrics_${trackName}`);
                    if (cachedRaw) {
                        applyLyricsRecord(JSON.parse(cachedRaw));
                        return;
                    }
                } catch {
                    // ignore cache errors
                }
                await searchLyricsOnline(suggested, state.duration || null, true, token);
                return;
            }
            const resp = await fetch(apiUrl(`/lyrics?track=${encodeURIComponent(trackName)}`));
            const res = await resp.json();
            if (token !== state.lyricsReqToken) return;
            const suggested = res.suggested_query || trackName;
            $("lyricsQueryInput").value = suggested;
            if (res.cached && res.lyrics) {
                applyLyricsRecord(res.lyrics);
                return;
            }
            await searchLyricsOnline(suggested, res.duration || state.duration || null, true, token);
        } catch {
            if (token !== state.lyricsReqToken) return;
            applyLyricsRecord(null);
        }
    }

    // Audio Fingerprinting (Shazam -> LRCLIB)
    $("lyricsFingerprintBtn").addEventListener("click", async () => {
        const trackName = state.activeTrack?.name;
        if (!trackName) return;
        const token = ++state.lyricsReqToken;
        setLyricsBusy(true, t("lyrics.fpWorking"), 35);
        try {
            let res;
            if (isGradio()) {
                let fpBlobOrFile = state.activeTrack?.sourceFile || null;
                let fpName = fpBlobOrFile?.name || `${trackName}.wav`;
                if (!fpBlobOrFile) {
                    const preferred = state.stems.find((s) => s.name.toLowerCase() === "accompaniment")
                        || state.stems.find((s) => s.name.toLowerCase() === "vocals")
                        || state.stems[0];
                    if (preferred?.blob instanceof Blob) {
                        fpBlobOrFile = new File([preferred.blob], preferred.filename || "audio.wav", { type: "audio/wav" });
                        fpName = fpBlobOrFile.name;
                    }
                }
                if (!fpBlobOrFile) {
                    throw new Error(t("lyrics.fpFailed"));
                }
                setLyricsBusy(true, t("lyrics.fpUploading", { name: fpName }), 18);
                const fpFileData = await cfg.gradioUploadFile(fpBlobOrFile);
                if (token !== state.lyricsReqToken) return;
                setLyricsBusy(true, t("lyrics.fpWorking"), 55);
                const [jsonStr] = await cfg.gradioCall("fingerprint_lyrics", [
                    fpFileData,
                    state.duration ? String(state.duration) : ""
                ]);
                res = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
            } else {
                const resp = await fetch(apiUrl("/lyrics/fingerprint"), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ track: trackName })
                });
                res = await resp.json();
            }
            if (token !== state.lyricsReqToken) return;

            if (res.code !== 0) {
                showToast(res.msg || t("lyrics.fpFailed"));
                $("lyricsCandidates").innerHTML = `<div style="font-size:12px;color:var(--danger);padding:6px 2px">${escapeHtml(res.msg || t("lyrics.fpFailed"))}</div>`;
                $("lyricsSearchBox").classList.add("show");
                return;
            }

            if (res.query) $("lyricsQueryInput").value = res.query;
            state.lyricsCandidates = res.results || [];
            const idLabel = [res.identified?.title, res.identified?.artist].filter(Boolean).join(" — ");

            if (state.lyricsCandidates.length > 0) {
                const best = { ...state.lyricsCandidates[0], offset: 0 };
                applyLyricsRecord(best);
                persistLyrics(trackName, best);
                renderLyricsCandidates();
                showToast(t("lyrics.fpIdentified", { label: idLabel }));
            } else {
                renderLyricsCandidates();
                $("lyricsSearchBox").classList.add("show");
                showToast(t("lyrics.fpNoLyrics", { label: idLabel }));
            }
        } catch (err) {
            if (token === state.lyricsReqToken) {
                showToast(`Fingerprint error: ${err.message}`);
            }
        } finally {
            if (token === state.lyricsReqToken) setLyricsBusy(false);
        }
    });

    // Local Whisper Transcription on vocals.wav
    $("lyricsWhisperBtn").addEventListener("click", async () => {
        const trackName = state.activeTrack?.name;
        if (!trackName) return;
        const token = ++state.lyricsReqToken;
        const model = $("whisperModelSelect").value;
        const language = $("whisperLangSelect").value;

        setLyricsBusy(true, t("lyrics.whisperStarting", { model }), 5);
        try {
            if (isGradio()) {
                const vocalStem = state.stems.find((s) => s.name.toLowerCase() === "vocals") || state.stems[0];
                let whisperFile = null;
                if (vocalStem?.blob instanceof Blob) {
                    whisperFile = new File([vocalStem.blob], vocalStem.filename || "vocals.wav", { type: "audio/wav" });
                } else if (state.activeTrack?.sourceFile) {
                    whisperFile = state.activeTrack.sourceFile;
                }
                if (!whisperFile) {
                    throw new Error(t("lyrics.whisperNoVocals"));
                }
                setLyricsBusy(true, t("lyrics.whisperUploading", { name: whisperFile.name }), 10);
                const targetFile = await cfg.gradioUploadFile(whisperFile, (pct) => {
                    if (token === state.lyricsReqToken) {
                        setLyricsBusy(true, t("lyrics.whisperUploadingPct", { name: whisperFile.name, pct }), Math.max(10, Math.round(10 + pct * 0.12)));
                    }
                });
                if (token !== state.lyricsReqToken) return;
                const startMs = Date.now();
                let pct = 24;
                const tick = setInterval(() => {
                    if (token !== state.lyricsReqToken) return;
                    pct = Math.min(92, pct + 4);
                    const sec = Math.floor((Date.now() - startMs) / 1000);
                    setLyricsBusy(true, t("lyrics.whisperCloudRunning", { model, time: formatTime(sec) }), pct);
                }, 1000);
                try {
                    const [jsonStr] = await cfg.gradioCall("transcribe_whisper", [targetFile, model, language || ""]);
                    if (token !== state.lyricsReqToken) return;
                    const parsed = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
                    if (!parsed || !parsed.syncedLyrics) {
                        throw new Error(t("lyrics.whisperNoVocals"));
                    }
                    const detectedLang = (parsed.language || language || "").toUpperCase();
                    const langSuffix = detectedLang ? `, ${detectedLang}` : "";
                    const record = {
                        id: `whisper:${model}:${Date.now()}`,
                        trackName: cleanTrackQuery(trackName),
                        artistName: `Transcribed (vocals.wav${langSuffix})`,
                        albumName: "",
                        duration: state.duration || null,
                        syncedLyrics: parsed.syncedLyrics,
                        plainLyrics: parsed.plainLyrics,
                        source: `Whisper (${model})`,
                        offset: 0.0
                    };
                    applyLyricsRecord(record);
                    persistLyrics(trackName, record);
                    $("lyricsSearchBox").classList.remove("show");
                    showToast(t("lyrics.whisperDone", { model }));
                } finally {
                    clearInterval(tick);
                }
            } else {
                const createResp = await fetch(apiUrl("/lyrics/whisper"), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ track: trackName, model, language })
                });
                const created = await createResp.json();
                if (token !== state.lyricsReqToken) return;
                if (created.code !== 0) {
                    throw new Error(created.msg || "Could not start Whisper transcription.");
                }

                const jobId = created.job_id;
                while (true) {
                    await new Promise((r) => setTimeout(r, 400));
                    if (token !== state.lyricsReqToken) return;
                    const pollResp = await fetch(apiUrl(`/jobs/${encodeURIComponent(jobId)}`));
                    const job = await pollResp.json();
                    if (token !== state.lyricsReqToken) return;
                    if (job.code !== 0) {
                        throw new Error(job.msg || "Lost Whisper job status.");
                    }
                    setLyricsBusy(true, `${job.stage} (${formatTime(job.elapsed || 0)})`, job.progress ?? 30);

                    if (job.status === "error") {
                        throw new Error(job.error || "Whisper transcription failed.");
                    }
                    if (job.status === "done") {
                        applyLyricsRecord(job.result);
                        $("lyricsSearchBox").classList.remove("show");
                        showToast(t("lyrics.whisperDone", { model }));
                        break;
                    }
                }
            }
        } catch (err) {
            if (token === state.lyricsReqToken) {
                showAlert(err.message || "Whisper transcription failed.");
            }
        } finally {
            if (token === state.lyricsReqToken) setLyricsBusy(false);
        }
    });

    // Inline Line Editing & Raw Lyrics Editor
    let lyricClickTimer = null;

    function commitSyncedLinesEdit(nextLines, jumpToIdx = null) {
        const cleaned = nextLines.filter((l) => l.text.trim().length > 0);
        const scrollTop = $("lyricsViewport").scrollTop;
        const base = state.lyrics || {
            id: `manual:${Date.now()}`,
            trackName: state.activeTrack?.name || "",
            artistName: "",
            albumName: "",
            duration: state.duration || null,
            source: "Edited",
            offset: 0
        };
        const updated = {
            ...base,
            syncedLyrics: cleaned.length
                ? cleaned.map((l) => `${formatLrcTimestamp(l.time)} ${l.text.trim()}`).join("\n")
                : null,
            plainLyrics: cleaned.length
                ? cleaned.map((l) => l.text.trim()).join("\n")
                : null
        };
        applyLyricsRecord(updated);
        $("lyricsViewport").scrollTop = scrollTop;
        persistLyrics(state.activeTrack?.name, updated);
        showToast(t("lyrics.saved"));
        if (jumpToIdx !== null && jumpToIdx >= 0 && jumpToIdx < state.lyricsLines.length) {
            startInlineLineEdit(jumpToIdx);
        }
    }

    function startInlineLineEdit(idx) {
        const line = state.lyricsLines[idx];
        const vp = $("lyricsViewport");
        const row = vp.querySelector(`.lyric-line[data-lyric-idx="${idx}"]`);
        if (!line || !row) return;

        state.isEditingLyrics = true;
        const wrap = document.createElement("div");
        wrap.className = "lyric-line-edit";
        wrap.innerHTML = `
            <span class="lyric-line-time">${formatTime(line.time)}</span>
            <input type="text" class="lyric-line-input" aria-label="Edit lyric line">
        `;
        const input = wrap.querySelector(".lyric-line-input");
        input.value = line.text;
        row.replaceWith(wrap);
        input.focus();
        input.select();

        let finished = false;
        const cancel = () => {
            if (finished) return;
            finished = true;
            const scrollTop = vp.scrollTop;
            applyLyricsRecord(state.lyrics);
            vp.scrollTop = scrollTop;
        };

        const save = (jumpDelta = 0) => {
            if (finished) return;
            finished = true;
            const newText = input.value.trim();
            if (newText === line.text && jumpDelta === 0) {
                const scrollTop = vp.scrollTop;
                applyLyricsRecord(state.lyrics);
                vp.scrollTop = scrollTop;
                return;
            }
            const nextLines = state.lyricsLines.map((l, i) =>
                i === idx ? { ...l, text: newText } : l
            );
            const targetIdx = jumpDelta !== 0
                ? (newText ? idx + jumpDelta : (jumpDelta > 0 ? idx : idx - 1))
                : null;
            commitSyncedLinesEdit(nextLines, targetIdx);
        };

        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                save(0);
            } else if (e.key === "Escape") {
                e.preventDefault();
                cancel();
            } else if (e.key === "Tab") {
                e.preventDefault();
                save(e.shiftKey ? -1 : 1);
            }
        });
        input.addEventListener("blur", () => save(0));
    }

    function openRawLyricsEditor() {
        if (!state.activeTrack) return;
        state.isEditingLyrics = true;
        const initialText = state.lyrics?.syncedLyrics || state.lyrics?.plainLyrics || "";
        const vp = $("lyricsViewport");
        vp.innerHTML = `
            <div class="lyrics-raw-editor">
                <textarea class="lyrics-raw-textarea" id="lyricsRawTextarea" placeholder="${escapeHtml(t("lyrics.rawPlaceholder"))}"></textarea>
                <div class="lyrics-raw-actions">
                    <span class="lyrics-raw-hint">${escapeHtml(t("lyrics.rawHint"))}</span>
                    <div class="lyrics-raw-btns">
                        <button type="button" class="batch-mini-btn" id="lyricsRawCancelBtn">${escapeHtml(t("lyrics.cancel"))}</button>
                        <button type="button" class="batch-mini-btn play" id="lyricsRawSaveBtn">${escapeHtml(t("lyrics.saveBtn"))}</button>
                    </div>
                </div>
            </div>
        `;
        const ta = $("lyricsRawTextarea");
        ta.value = initialText;
        ta.focus();

        const cancel = () => {
            applyLyricsRecord(state.lyrics);
        };

        const save = () => {
            const raw = ta.value.trim();
            const parsed = parseLrc(raw);
            const hasSynced = parsed.length > 0;
            const base = state.lyrics || {
                id: `manual:${Date.now()}`,
                trackName: state.activeTrack?.name || "",
                artistName: "",
                albumName: "",
                duration: state.duration || null,
                source: "Manual",
                offset: 0
            };
            const updated = {
                ...base,
                syncedLyrics: hasSynced ? raw : null,
                plainLyrics: hasSynced
                    ? parsed.map((l) => l.text).join("\n")
                    : (raw || null)
            };
            applyLyricsRecord(updated);
            persistLyrics(state.activeTrack?.name, updated);
            showToast(t("lyrics.saved"));
        };

        $("lyricsRawCancelBtn").addEventListener("click", cancel);
        $("lyricsRawSaveBtn").addEventListener("click", save);
        ta.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                e.preventDefault();
                cancel();
            } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                save();
            }
        });
    }

    $("lyricsEditBtn").addEventListener("click", () => {
        if (state.isEditingLyrics) {
            applyLyricsRecord(state.lyrics);
        } else {
            openRawLyricsEditor();
        }
    });

    $("lyricsViewport").addEventListener("click", (e) => {
        if (state.isEditingLyrics) return;
        const lineBtn = e.target.closest(".lyric-line");
        if (!lineBtn) return;
        const targetTime = Math.max(0, Number(lineBtn.dataset.lyricTime) - state.lyricsOffset);
        clearTimeout(lyricClickTimer);
        lyricClickTimer = setTimeout(() => {
            if (state.isEditingLyrics) return;
            seekAll(targetTime);
            if (!state.isPlaying) playAll();
        }, 220);
    });

    $("lyricsViewport").addEventListener("dblclick", (e) => {
        if (state.isEditingLyrics) return;
        clearTimeout(lyricClickTimer);
        const lineBtn = e.target.closest(".lyric-line");
        if (lineBtn) {
            e.preventDefault();
            startInlineLineEdit(Number(lineBtn.dataset.lyricIdx));
            return;
        }
        if (e.target.closest(".lyrics-plain") || e.target.closest(".lyrics-placeholder")) {
            e.preventDefault();
            openRawLyricsEditor();
        }
    });

    $("lyricsSearchToggleBtn").addEventListener("click", () => {
        const box = $("lyricsSearchBox");
        const opening = !box.classList.contains("show");
        box.classList.toggle("show", opening);
        if (opening) {
            $("lyricsQueryInput").focus();
            $("lyricsQueryInput").select();
            if (state.lyricsCandidates.length) renderLyricsCandidates();
        }
    });

    $("lyricsSearchForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const q = $("lyricsQueryInput").value.trim();
        if (q) searchLyricsOnline(q, state.duration || null, false, state.lyricsReqToken);
    });

    $("lyricsCandidates").addEventListener("click", (e) => {
        const btn = e.target.closest(".lyrics-candidate");
        if (!btn) return;
        const cand = state.lyricsCandidates[Number(btn.dataset.candIdx)];
        if (!cand) return;
        const chosen = { ...cand, offset: 0 };
        applyLyricsRecord(chosen);
        renderLyricsCandidates();
        persistLyrics(state.activeTrack?.name, chosen);
        $("lyricsSearchBox").classList.remove("show");
        showToast(t("lyrics.updatedSaved"));
    });

    function nudgeLyricsOffset(delta) {
        if (!state.lyrics) return;
        state.lyricsOffset = Math.round((state.lyricsOffset + delta) * 10) / 10;
        state.lyrics.offset = state.lyricsOffset;
        $("lyricsOffsetVal").textContent = `${state.lyricsOffset >= 0 ? "+" : ""}${state.lyricsOffset.toFixed(1)}s`;
        updateSyncedLyricsHighlight(getMasterTime(), true);
        persistLyrics(state.activeTrack?.name, state.lyrics);
    }

    $("offsetMinusBtn").addEventListener("click", () => nudgeLyricsOffset(-0.5));
    $("offsetPlusBtn").addEventListener("click", () => nudgeLyricsOffset(0.5));

    $("lyricsCopyBtn").addEventListener("click", async () => {
        const text = state.lyrics?.plainLyrics || state.lyrics?.syncedLyrics;
        if (!text) return;
        try {
            await navigator.clipboard.writeText(text);
            showToast(t("lyrics.copied"));
        } catch {
            showToast(t("lyrics.copyFailed"));
        }
    });

    $("lyricsDownloadBtn").addEventListener("click", () => {
        if (!state.lyrics || !state.activeTrack) return;
        const isSynced = Boolean(state.lyrics.syncedLyrics);
        const content = isSynced ? state.lyrics.syncedLyrics : (state.lyrics.plainLyrics || "");
        const ext = isSynced ? "lrc" : "txt";
        const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${state.activeTrack.name}.${ext}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    $("downloadMp3Btn").addEventListener("click", (e) => {
        if (!isGradio()) return;
        const btn = $("downloadMp3Btn");
        if (btn.href && btn.href !== "#") {
            e.preventDefault();
            triggerBlobDownload(btn.href, btn.download || "youtube_audio.mp3");
        }
    });

    function renderHardwarePill() {
        const hwEl = $("hwPill");
        if (!hwEl || !state.hwState) return;
        const { isGpu, key, raw } = state.hwState;
        const label = key ? t(key) : (raw || t(isGpu ? "hw.cuda" : "hw.cpu"));
        hwEl.className = `hw-pill ${isGpu ? "cuda" : "cpu"}`;
        hwEl.innerHTML = `<span class="hw-dot"></span><span id="hwPillText">${escapeHtml(label)}</span>`;
    }

    function setHardwarePill(isGpu, key, raw = "") {
        state.hwState = { isGpu, key, raw };
        renderHardwarePill();
    }

    function refreshLocalizedUi() {
        applyQuality(state.quality);
        if (state.mode === "batch") {
            $("dropzoneTitle").textContent = t("upload.dropBatchTitle");
            $("dropzoneSub").textContent = t("upload.dropBatchSub");
        } else {
            $("dropzoneTitle").textContent = t("upload.dropSingleTitle");
            $("dropzoneSub").textContent = t("upload.dropSingleSub");
        }
        const emptySub = $("mixerEmptySub");
        if (emptySub) {
            emptySub.textContent = isGradio() ? t("mixer.emptySubCloud") : t("mixer.emptySubLocal");
        }
        renderHardwarePill();
        renderModelStatuses();
        renderBatchQueue();
        renderLibrary();
        if (state.stems.length) {
            renderStems();
            applyMixVolumes();
        }
        if (state.activeTrack && !state.isEditingLyrics) {
            applyLyricsRecord(state.lyrics);
        }
        if (state.lyricsCandidates.length) {
            renderLyricsCandidates();
        }
    }

    if (i18n) {
        i18n.onChange(() => refreshLocalizedUi());
    }

    async function fetchBackendHealth() {
        if (isGradio()) {
            try {
                const resp = await fetch(`${cfg.getApiBase()}/gradio_api/info`);
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                setHardwarePill(true, "hw.zerogpuDirect");
                state.modelStatuses = {
                    "2stems": { state: "remote", downloaded: true, progress: 100 },
                    "4stems": { state: "remote", downloaded: true, progress: 100 },
                    "6stems": { state: "remote", downloaded: true, progress: 100 }
                };
                renderModelStatuses();
            } catch {
                setHardwarePill(false, "hw.waking");
                setTimeout(fetchBackendHealth, 5000);
            }
            return;
        }
        try {
            const resp = await fetch(apiUrl("/api/health"));
            const res = await resp.json();
            if (res.code !== 0) return;
            const verEl = $("versionBadge");
            if (verEl && res.version) {
                verEl.textContent = `v${res.version}`;
            }
            const hwKey = res.remote_gpu_space
                ? "hw.zerogpuRemote"
                : (res.cuda ? "hw.cuda" : "hw.cpu");
            setHardwarePill(Boolean(res.cuda), hwKey, res.hardware_label || "");
            if (res.models) {
                state.modelStatuses = res.models;
                renderModelStatuses();
            }
        } catch {
            // ignore transient network errors on initial load
        }
    }

    if (isGradio()) {
        const ytSec = $("youtubeSection");
        if (ytSec) ytSec.style.display = "none";
        const libSide = $("librarySidebar");
        if (libSide) libSide.style.display = "none";
        const shell = $("appShell");
        if (shell) shell.classList.add("no-sidebar");
        const footer = $("legalFooter");
        if (footer) footer.classList.add("no-sidebar");
        const emptySub = $("mixerEmptySub");
        if (emptySub) emptySub.textContent = t("mixer.emptySubCloud");
    }

    fetchBackendHealth();
    fetchLibrary();
    fetchModelStatuses();
})();
