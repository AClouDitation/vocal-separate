(() => {
    const STORAGE_KEY = "vocal_separate_locale";
    const DEFAULT_LOCALE = "en-US";

    const MESSAGES = {
        "en-US": {
            // Topbar & Hardware
            "hw.connecting": "Connecting...",
            "hw.cuda": "CUDA GPU • FP16",
            "hw.cpu": "CPU Mode",
            "hw.zerogpuDirect": "HF ZeroGPU • Direct",
            "hw.zerogpuRemote": "HF ZeroGPU • Remote",
            "hw.waking": "HF Space Waking...",
            "topbar.toggleTheme": "Toggle light / dark theme",
            "topbar.languageAria": "Language",

            // Upload & Mode Card
            "upload.cardTitle": "New Separation",
            "upload.modeSingle": "Single File",
            "upload.modeBatch": "Batch Mode",
            "upload.dropSingleTitle": "Drop an audio or video file here, or click to browse",
            "upload.dropSingleSub": "Drop multiple files at once to switch to Batch Mode automatically",
            "upload.dropBatchTitle": "Drop multiple audio or video files here, or click to add files",
            "upload.dropBatchSub": "Uploads convert in parallel and the model loads once for the whole batch",
            "upload.ytDivider": "or download MP3 from YouTube",
            "upload.ytPlaceholder": "Paste YouTube link (youtube.com/watch?v=... or youtu.be/...)",
            "upload.ytDownloadBtn": "Download MP3",
            "upload.uploading": "Uploading...",
            "upload.uploadingFile": "Uploading {name}...",
            "upload.preparingWav": "Preparing WAV audio...",
            "upload.readyToSeparate": "Ready to separate",
            "upload.loadedInBrowser": "Loaded in browser • Will upload when separation starts",
            "upload.downloadMp3": "Download MP3",
            "upload.downloadMp3Title": "Download extracted MP3",
            "upload.replaceFile": "Replace file",
            "upload.fileUploaded": "File uploaded",
            "upload.uploadFailed": "Upload failed",
            "upload.switchedBatch": "Switched to Batch Mode ({count} files)",
            "upload.addedBatch": "Added {count} {unit} to batch",
            "upload.fileUnitSingular": "file",
            "upload.fileUnitPlural": "files",
            "upload.ytConnecting": "Connecting to YouTube...",
            "upload.ytDownloadingCloud": "Downloading MP3 on HF Space...",
            "upload.ytDownloading": "Downloading...",
            "upload.ytFromUploader": "From YouTube ({uploader}) • Ready to separate",
            "upload.ytFromGeneric": "Downloaded from YouTube • Ready to separate",
            "upload.ytDownloaded": "Downloaded \"{title}.mp3\"",
            "upload.ytDownloadedBatch": "Downloaded \"{title}.mp3\" to batch",
            "upload.ytFailed": "YouTube download failed.",

            // Batch Queue
            "batch.queued": "0 files queued",
            "batch.addMore": "+ Add Files",
            "batch.clear": "Clear",
            "batch.filesCount": "{count} {unit}",
            "batch.doneCount": "{count} done",
            "batch.readyCount": "{count} ready",
            "batch.statusQueuedUpload": "Queued to upload...",
            "batch.statusUploading": "Uploading {pct}%",
            "batch.statusConverting": "Converting to WAV...",
            "batch.statusReady": "Ready",
            "batch.statusQueued": "Queued",
            "batch.statusFailed": "Failed",
            "batch.statusDone": "Done",
            "batch.statusCached": "Cached",
            "batch.statusCaching": "Caching {done}/{total}...",
            "batch.openInMixer": "Open in Mixer",
            "batch.removeTitle": "Remove",

            // Models & Quality
            "model.sectionLabel": "Separation Model",
            "model.qualityMaxHint": "Max quality (overlap 4 / 2 shifts)",
            "model.qualityFastHint": "~2× faster (overlap 2 / 1 shift)",
            "model.qualityHigh": "High Quality",
            "model.qualityFast": "Fast (2×)",
            "model.2stemsName": "2 Stems",
            "model.2stemsTag": "Recommended",
            "model.2stemsStems": "Vocals • Accompaniment",
            "model.4stemsName": "4 Stems",
            "model.4stemsTag": "Band",
            "model.4stemsStems": "Vocals • Drums • Bass • Other",
            "model.6stemsName": "6 Stems",
            "model.6stemsTag": "Full",
            "model.6stemsStems": "Vocals • Drums • Bass • Guitar • Piano • Other",
            "model.checking": "Checking...",
            "model.statusRemote": "Ready (ZeroGPU)",
            "model.statusLoaded": "Ready in memory",
            "model.statusLoading": "Preloading...",
            "model.statusDownloadingPct": "Downloading {pct}%...",
            "model.statusDownloading": "Downloading...",
            "model.statusCachedDisk": "Downloaded",
            "model.statusFirstRun": "Downloads on first run",
            "model.firstRunHint": "{base} • {model} will download on first run",

            // Action & Job Progress
            "action.start": "Start Separation",
            "action.startBatch": "Start Batch Separation",
            "action.separateN": "Separate {count} {unit}",
            "action.separating": "Separating...",
            "action.separatingN": "Separating ({count} files)...",
            "action.uploadToBegin": "Upload a file to begin",
            "action.addBatchToBegin": "Add files to begin batch separation",
            "action.batchReady": "{count} {unit} ready",
            "job.starting": "Starting separation job...",
            "job.startingBatch": "Starting batch ({count} files)...",
            "job.step1": "1. Load Model",
            "job.step2": "2. Separate Stems",
            "job.step3": "3. Save WAVs",
            "job.etaLeft": "• ~{time} left",
            "job.uploadingCloud": "Uploading audio to HF Space...",
            "job.uploadingCloudPct": "Uploading audio to HF Space ({pct}%)...",
            "job.separatingCloud": "Separating stems on HF ZeroGPU ({model}, {quality})...",
            "job.cachingCloud": "Caching stems in browser ({done}/{total}: {name})...",
            "job.cachedCloud": "Cached locally in browser",
            "job.batchFileCloud": "File {idx}/{total}: {name} (HF ZeroGPU)",
            "job.completed": "Completed in {time}",
            "job.completedCached": "Completed in {time} • Cached in browser",
            "job.separatedAlert": "Separated \"{name}\" into {count} stems.",
            "job.separatedCachedAlert": "Separated \"{name}\" into {count} stems and saved to browser cache.",
            "job.batchComplete": "Batch complete: separated {ok} {unit} in {time}.",
            "job.batchCompleteCached": "Batch complete: separated & cached {ok} {unit} in browser ({time}).",
            "job.batchPartial": "Batch finished in {time}: {ok} succeeded, {fail} failed.",
            "job.failed": "Separation failed",

            // Stem Mixer
            "mixer.title": "Stem Mixer",
            "mixer.presetAll": "All Stems",
            "mixer.presetKaraoke": "Karaoke",
            "mixer.presetVocals": "Vocals Only",
            "mixer.copyPath": "Copy Path",
            "mixer.copyPathTitle": "Copy output folder path",
            "mixer.pathCopied": "Output path copied",
            "mixer.emptyTitle": "No track loaded",
            "mixer.emptySubLocal": "Separate a new file above or pick any track from your Library",
            "mixer.emptySubCloud": "Separate an audio or video file above to load its stems here",
            "mixer.restartTitle": "Restart (R)",
            "mixer.backTitle": "Back 5s (Left Arrow)",
            "mixer.playPauseTitle": "Play / Pause (Space)",
            "mixer.fwdTitle": "Forward 5s (Right Arrow)",
            "mixer.loopTitle": "Toggle Loop",
            "mixer.muteTitle": "Mute {name}",
            "mixer.soloTitle": "Solo {name} ({num})",
            "mixer.downloadTitle": "Download {filename}",
            "mixer.downloading": "Downloading {filename}...",
            "mixer.browserCacheLabel": "Browser Cache (IndexedDB)",
            "mixer.browserMemoryLabel": "Browser Memory (Session)",

            // Stem display names
            "stem.vocals": "Vocals",
            "stem.accompaniment": "Accompaniment",
            "stem.instrumental": "Instrumental",
            "stem.drums": "Drums",
            "stem.bass": "Bass",
            "stem.guitar": "Guitar",
            "stem.piano": "Piano",
            "stem.other": "Other",

            // Lyrics Panel
            "lyrics.heading": "Lyrics",
            "lyrics.offsetTitle": "Adjust lyrics timing offset",
            "lyrics.edit": "Edit",
            "lyrics.editTitle": "Edit raw lyrics (or double-click any line)",
            "lyrics.copy": "Copy",
            "lyrics.saveLrc": "Save .lrc",
            "lyrics.saveTxt": "Save .txt",
            "lyrics.findVia": "Find via:",
            "lyrics.titleMatch": "Title Match",
            "lyrics.titleMatchTitle": "Search LRCLIB by title or artist",
            "lyrics.fingerprint": "Audio Fingerprint",
            "lyrics.fingerprintTitle": "Identify song from audio waveform via Shazam, then fetch synced lyrics",
            "lyrics.whisperModelTitle": "Whisper model size",
            "lyrics.whisperLangTitle": "Vocal language",
            "lyrics.whisperAutoLang": "Auto lang",
            "lyrics.langZh": "Chinese",
            "lyrics.langEn": "English",
            "lyrics.langJa": "Japanese",
            "lyrics.langKo": "Korean",
            "lyrics.localWhisper": "Local Whisper",
            "lyrics.localWhisperTitle": "Transcribe vocals.wav with Whisper",
            "lyrics.working": "Working...",
            "lyrics.searchPlaceholder": "Search song title or artist...",
            "lyrics.findBtn": "Find Lyrics",
            "lyrics.loading": "Loading lyrics...",
            "lyrics.searching": "Searching for synced lyrics...",
            "lyrics.searchingLrclib": "Searching LRCLIB...",
            "lyrics.synced": "Synced",
            "lyrics.plain": "Plain",
            "lyrics.noMatches": "No matches found. Try adding or removing the artist name.",
            "lyrics.lrclibError": "Could not reach LRCLIB right now.",
            "lyrics.placeholderHtml": "No lyrics matched by filename.<br>Use <strong>Audio Fingerprint</strong>, <strong>Local Whisper</strong>, <strong>Title Match</strong>, or double-click here to enter lyrics.",
            "lyrics.lineTooltip": "Click to seek • Double-click to edit",
            "lyrics.plainTooltip": "Double-click to edit lyrics",
            "lyrics.rawPlaceholder": "Paste or edit lyrics here (supports [mm:ss.xx] LRC timestamps or plain text)...",
            "lyrics.rawHint": "Ctrl+Enter to save • Esc to cancel",
            "lyrics.cancel": "Cancel",
            "lyrics.saveBtn": "Save Lyrics",
            "lyrics.saved": "Lyrics saved",
            "lyrics.updatedSaved": "Lyrics updated & saved",
            "lyrics.copied": "Lyrics copied",
            "lyrics.copyFailed": "Could not copy lyrics",
            "lyrics.fpWorking": "Fingerprinting audio via Shazam...",
            "lyrics.fpUploading": "Uploading {name} for Shazam fingerprint...",
            "lyrics.fpIdentified": "Identified: {label}",
            "lyrics.fpNoLyrics": "Identified \"{label}\", but no lyrics found on LRCLIB — try Local Whisper",
            "lyrics.fpFailed": "Could not identify song",
            "lyrics.whisperStarting": "Starting Whisper ({model})...",
            "lyrics.whisperUploading": "Uploading {name} to HF ZeroGPU...",
            "lyrics.whisperUploadingPct": "Uploading {name} ({pct}%)...",
            "lyrics.whisperCloudRunning": "Transcribing on HF ZeroGPU Whisper ({model})... ({time})",
            "lyrics.whisperDone": "Transcribed with Whisper ({model})",
            "lyrics.whisperNoVocals": "Whisper did not detect any sung vocals in this track.",

            // Shortcuts
            "shortcuts.playPause": "Play / Pause",
            "shortcuts.seek": "Seek ±5s",
            "shortcuts.restart": "Restart",
            "shortcuts.solo": "Solo stem",
            "shortcuts.editLyrics": "Edit lyrics",
            "shortcuts.dblClick": "Dbl-click",

            // Library Sidebar
            "library.title": "Library",
            "library.searchPlaceholder": "Search separated tracks...",
            "library.loading": "Loading library...",
            "library.loadError": "Could not load library.",
            "library.noMatch": "No matching tracks",
            "library.emptyLocal": "No separated tracks yet",
            "library.emptyCloud": "No tracks cached in browser yet",
            "library.stemsCount": "{count} stems",
            "library.removeCacheTitle": "Remove from browser cache",
            "library.removedCache": "Removed \"{name}\" from browser cache",

            // Disclaimer Footer
            "disclaimer.title": "Disclaimer & Legal Notice",
            "disclaimer.meta": "MITNC-1.0 · Click to expand",
            "disclaimer.personalHtml": "<strong>Personal &amp; Educational Use Only:</strong> Vocal Separate is provided solely for personal music practice, study, and research. Output quality depends on the source recording and open-source separation/transcription models.",
            "disclaimer.copyrightHtml": "<strong>User Content &amp; Copyright:</strong> You are solely responsible for all audio, video, or YouTube URLs you upload, import, separate, or transcribe. By using this tool, you represent that you own or hold all necessary rights and permissions to process the content and will comply with all applicable copyright laws and third-party terms of service.",
            "disclaimer.liabilityHtml": "<strong>No Warranty &amp; Limitation of Liability:</strong> This software is provided &ldquo;AS IS&rdquo; without warranty of any kind, express or implied. Third-party services and models (including Hugging Face Spaces, LRCLIB, Shazam, OpenAI Whisper, and yt-dlp) may change or produce inaccurate outputs. To the maximum extent permitted by law, the authors and operators disclaim all liability for any loss or claim arising from use of this application.",
            "disclaimer.licenseHtml": "Licensed under the MIT + NO CLAUDE License (MITNC-1.0 &middot; LicenseRef-MITNC-1.0) — see <code>LICENSE</code> for details."
        },

        "zh-CN": {
            // Topbar & Hardware
            "hw.connecting": "连接中...",
            "hw.cuda": "CUDA GPU • FP16",
            "hw.cpu": "CPU 模式",
            "hw.zerogpuDirect": "HF ZeroGPU • 直连",
            "hw.zerogpuRemote": "HF ZeroGPU • 远程",
            "hw.waking": "HF Space 唤醒中...",
            "topbar.toggleTheme": "切换浅色 / 深色主题",
            "topbar.languageAria": "切换语言",

            // Upload & Mode Card
            "upload.cardTitle": "新建分离任务",
            "upload.modeSingle": "单曲模式",
            "upload.modeBatch": "批量模式",
            "upload.dropSingleTitle": "拖拽音频或视频文件到这里，或点击选择文件",
            "upload.dropSingleSub": "一次拖入多个文件会自动切换到批量模式",
            "upload.dropBatchTitle": "拖拽多个音频或视频文件到这里，或点击添加文件",
            "upload.dropBatchSub": "文件并行转换，整批任务仅加载一次模型",
            "upload.ytDivider": "或粘贴 YouTube 链接下载 MP3",
            "upload.ytPlaceholder": "粘贴 YouTube 链接（youtube.com/watch?v=... 或 youtu.be/...）",
            "upload.ytDownloadBtn": "下载 MP3",
            "upload.uploading": "上传中...",
            "upload.uploadingFile": "正在上传 {name}...",
            "upload.preparingWav": "正在转换为 WAV 音频...",
            "upload.readyToSeparate": "已就绪，可以开始分离",
            "upload.loadedInBrowser": "已在浏览器就绪 • 点击开始分离后再上传",
            "upload.downloadMp3": "下载 MP3",
            "upload.downloadMp3Title": "下载提取的 MP3",
            "upload.replaceFile": "更换文件",
            "upload.fileUploaded": "文件已上传",
            "upload.uploadFailed": "上传失败",
            "upload.switchedBatch": "已切换至批量模式（{count} 个文件）",
            "upload.addedBatch": "已添加 {count} {unit}到批量队列",
            "upload.fileUnitSingular": "个文件",
            "upload.fileUnitPlural": "个文件",
            "upload.ytConnecting": "正在连接 YouTube...",
            "upload.ytDownloadingCloud": "正在 HF Space 下载 MP3...",
            "upload.ytDownloading": "下载中...",
            "upload.ytFromUploader": "来自 YouTube（{uploader}）• 已就绪",
            "upload.ytFromGeneric": "已从 YouTube 下载 • 已就绪",
            "upload.ytDownloaded": "已下载 \"{title}.mp3\"",
            "upload.ytDownloadedBatch": "已下载 \"{title}.mp3\" 并加入批量队列",
            "upload.ytFailed": "YouTube 下载失败。",

            // Batch Queue
            "batch.queued": "队列中 0 个文件",
            "batch.addMore": "+ 添加文件",
            "batch.clear": "清空",
            "batch.filesCount": "{count} {unit}",
            "batch.doneCount": "{count} 个完成",
            "batch.readyCount": "{count} 个就绪",
            "batch.statusQueuedUpload": "等待上传...",
            "batch.statusUploading": "上传中 {pct}%",
            "batch.statusConverting": "转换 WAV 中...",
            "batch.statusReady": "就绪",
            "batch.statusQueued": "排队中",
            "batch.statusFailed": "失败",
            "batch.statusDone": "完成",
            "batch.statusCached": "已缓存",
            "batch.statusCaching": "缓存中 {done}/{total}...",
            "batch.openInMixer": "在混音器打开",
            "batch.removeTitle": "移除",

            // Models & Quality
            "model.sectionLabel": "分离模型",
            "model.qualityMaxHint": "最高质量（overlap 4 / 2 shifts）",
            "model.qualityFastHint": "约 2× 加速（overlap 2 / 1 shift）",
            "model.qualityHigh": "高质量",
            "model.qualityFast": "快速 (2×)",
            "model.2stemsName": "2 音轨",
            "model.2stemsTag": "推荐",
            "model.2stemsStems": "人声 • 伴奏",
            "model.4stemsName": "4 音轨",
            "model.4stemsTag": "乐队",
            "model.4stemsStems": "人声 • 鼓 • 贝斯 • 其他",
            "model.6stemsName": "6 音轨",
            "model.6stemsTag": "全轨",
            "model.6stemsStems": "人声 • 鼓 • 贝斯 • 吉他 • 钢琴 • 其他",
            "model.checking": "检查中...",
            "model.statusRemote": "已就绪 (ZeroGPU)",
            "model.statusLoaded": "已在内存中就绪",
            "model.statusLoading": "预加载中...",
            "model.statusDownloadingPct": "下载中 {pct}%...",
            "model.statusDownloading": "下载中...",
            "model.statusCachedDisk": "已下载",
            "model.statusFirstRun": "首次运行时自动下载",
            "model.firstRunHint": "{base} • {model} 将在首次运行时自动下载",

            // Action & Job Progress
            "action.start": "开始分离",
            "action.startBatch": "开始批量分离",
            "action.separateN": "分离 {count} {unit}",
            "action.separating": "分离中...",
            "action.separatingN": "正在分离（{count} 个文件）...",
            "action.uploadToBegin": "请先上传音频或视频文件",
            "action.addBatchToBegin": "添加文件以开始批量分离",
            "action.batchReady": "{count} {unit}已就绪",
            "job.starting": "正在启动分离任务...",
            "job.startingBatch": "正在启动批量任务（{count} 个文件）...",
            "job.step1": "1. 加载模型",
            "job.step2": "2. 分离音轨",
            "job.step3": "3. 保存 WAV",
            "job.etaLeft": "• 预计剩余 {time}",
            "job.uploadingCloud": "正在上传音频到 HF Space...",
            "job.uploadingCloudPct": "正在上传音频到 HF Space（{pct}%）...",
            "job.separatingCloud": "HF ZeroGPU 正在分离音轨（{model}, {quality}）...",
            "job.cachingCloud": "正在缓存音轨到浏览器（{done}/{total}: {name}）...",
            "job.cachedCloud": "已缓存在本地浏览器",
            "job.batchFileCloud": "第 {idx}/{total} 个：{name}（HF ZeroGPU）",
            "job.completed": "已完成，用时 {time}",
            "job.completedCached": "已完成（用时 {time}）• 已缓存在浏览器",
            "job.separatedAlert": "已将 \"{name}\" 分离为 {count} 条音轨。",
            "job.separatedCachedAlert": "已将 \"{name}\" 分离为 {count} 条音轨并存入浏览器缓存。",
            "job.batchComplete": "批量完成：共分离 {ok} {unit}（用时 {time}）。",
            "job.batchCompleteCached": "批量完成：共分离并缓存 {ok} {unit}到浏览器（用时 {time}）。",
            "job.batchPartial": "批量结束（用时 {time}）：{ok} 成功，{fail} 失败。",
            "job.failed": "分离失败",

            // Stem Mixer
            "mixer.title": "多轨混音器",
            "mixer.presetAll": "全部音轨",
            "mixer.presetKaraoke": "伴奏 (KTV)",
            "mixer.presetVocals": "仅人声",
            "mixer.copyPath": "复制路径",
            "mixer.copyPathTitle": "复制输出文件夹路径",
            "mixer.pathCopied": "输出路径已复制",
            "mixer.emptyTitle": "尚未加载曲目",
            "mixer.emptySubLocal": "在上方分离新文件，或从右侧曲库选择已有曲目",
            "mixer.emptySubCloud": "在上方上传并分离音频或视频，音轨将加载到这里",
            "mixer.restartTitle": "从头播放 (R)",
            "mixer.backTitle": "后退 5 秒 (左方向键)",
            "mixer.playPauseTitle": "播放 / 暂停 (空格)",
            "mixer.fwdTitle": "前进 5 秒 (右方向键)",
            "mixer.loopTitle": "循环播放",
            "mixer.muteTitle": "静音 {name}",
            "mixer.soloTitle": "独奏 {name} ({num})",
            "mixer.downloadTitle": "下载 {filename}",
            "mixer.downloading": "正在下载 {filename}...",
            "mixer.browserCacheLabel": "浏览器本地缓存 (IndexedDB)",
            "mixer.browserMemoryLabel": "浏览器会话内存",

            // Stem display names
            "stem.vocals": "人声",
            "stem.accompaniment": "伴奏",
            "stem.instrumental": "伴奏",
            "stem.drums": "鼓组",
            "stem.bass": "贝斯",
            "stem.guitar": "吉他",
            "stem.piano": "钢琴",
            "stem.other": "其他",

            // Lyrics Panel
            "lyrics.heading": "同步歌词",
            "lyrics.offsetTitle": "微调歌词时间偏移",
            "lyrics.edit": "编辑",
            "lyrics.editTitle": "编辑原始歌词（或双击任意一行）",
            "lyrics.copy": "复制",
            "lyrics.saveLrc": "导出 .lrc",
            "lyrics.saveTxt": "导出 .txt",
            "lyrics.findVia": "获取方式：",
            "lyrics.titleMatch": "歌名匹配",
            "lyrics.titleMatchTitle": "按歌名或歌手搜索 LRCLIB 歌词库",
            "lyrics.fingerprint": "听歌识曲",
            "lyrics.fingerprintTitle": "通过 Shazam 音频指纹识别歌曲并自动拉取同步歌词",
            "lyrics.whisperModelTitle": "Whisper 模型规格",
            "lyrics.whisperLangTitle": "人声语种",
            "lyrics.whisperAutoLang": "自动识别语种",
            "lyrics.langZh": "中文",
            "lyrics.langEn": "英文",
            "lyrics.langJa": "日文",
            "lyrics.langKo": "韩文",
            "lyrics.localWhisper": "Whisper 转写",
            "lyrics.localWhisperTitle": "使用 Whisper 转写人声音轨生成同步歌词",
            "lyrics.working": "处理中...",
            "lyrics.searchPlaceholder": "输入歌名或歌手搜索...",
            "lyrics.findBtn": "搜索歌词",
            "lyrics.loading": "正在加载歌词...",
            "lyrics.searching": "正在匹配同步歌词...",
            "lyrics.searchingLrclib": "正在搜索 LRCLIB...",
            "lyrics.synced": "同步",
            "lyrics.plain": "纯文本",
            "lyrics.noMatches": "未找到匹配歌词，可尝试增删歌手名再搜索。",
            "lyrics.lrclibError": "暂时无法连接 LRCLIB 服务。",
            "lyrics.placeholderHtml": "按文件名未匹配到歌词。<br>可点击 <strong>听歌识曲</strong>、<strong>Whisper 转写</strong>、<strong>歌名匹配</strong>，或双击此处手动输入歌词。",
            "lyrics.lineTooltip": "单击跳转播放 • 双击行内编辑",
            "lyrics.plainTooltip": "双击编辑歌词",
            "lyrics.rawPlaceholder": "在此粘贴或编辑歌词（支持 [mm:ss.xx] LRC 时间戳或纯文本）...",
            "lyrics.rawHint": "Ctrl+Enter 保存 • Esc 取消",
            "lyrics.cancel": "取消",
            "lyrics.saveBtn": "保存歌词",
            "lyrics.saved": "歌词已保存",
            "lyrics.updatedSaved": "歌词已更新并保存",
            "lyrics.copied": "歌词已复制",
            "lyrics.copyFailed": "无法复制歌词",
            "lyrics.fpWorking": "正在通过 Shazam 识别音频指纹...",
            "lyrics.fpUploading": "正在上传 {name} 进行 Shazam 识曲...",
            "lyrics.fpIdentified": "识别成功：{label}",
            "lyrics.fpNoLyrics": "已识别为 \"{label}\"，但 LRCLIB 暂无歌词 — 可尝试 Whisper 转写",
            "lyrics.fpFailed": "未能识别该歌曲",
            "lyrics.whisperStarting": "正在启动 Whisper（{model}）...",
            "lyrics.whisperUploading": "正在上传 {name} 到 HF ZeroGPU...",
            "lyrics.whisperUploadingPct": "正在上传 {name}（{pct}%）...",
            "lyrics.whisperCloudRunning": "HF ZeroGPU Whisper（{model}）转写中...（{time}）",
            "lyrics.whisperDone": "Whisper（{model}）转写完成",
            "lyrics.whisperNoVocals": "Whisper 未在该音轨中检测到可识别的人声歌词。",

            // Shortcuts
            "shortcuts.playPause": "播放 / 暂停",
            "shortcuts.seek": "快进/快退 5 秒",
            "shortcuts.restart": "重头播放",
            "shortcuts.solo": "独奏音轨",
            "shortcuts.editLyrics": "编辑歌词",
            "shortcuts.dblClick": "双击",

            // Library Sidebar
            "library.title": "本地曲库",
            "library.searchPlaceholder": "搜索已分离曲目...",
            "library.loading": "正在加载曲库...",
            "library.loadError": "无法加载曲库。",
            "library.noMatch": "没有匹配的曲目",
            "library.emptyLocal": "暂无已分离曲目",
            "library.emptyCloud": "浏览器暂无缓存曲目",
            "library.stemsCount": "{count} 轨",
            "library.removeCacheTitle": "从浏览器缓存中移除",
            "library.removedCache": "已从浏览器缓存移除 \"{name}\"",

            // Disclaimer Footer
            "disclaimer.title": "免责声明与法律提示",
            "disclaimer.meta": "MITNC-1.0 · 点击展开",
            "disclaimer.personalHtml": "<strong>仅供个人学习与研究使用：</strong>Vocal Separate 仅用于个人练歌、音乐学习与技术研究。分离与转写效果取决于原始录音质量及开源模型能力。",
            "disclaimer.copyrightHtml": "<strong>音频内容与版权责任：</strong>您对自己上传、导入、分离或转写的所有音频、视频及链接承担全部责任。使用本工具即表示您确认拥有相关内容的合法权利或授权，并将遵守适用的版权法规与第三方服务条款。",
            "disclaimer.liabilityHtml": "<strong>无担保与责任限制：</strong>本软件按“现状”（AS IS）提供，不作任何明示或暗示的担保。第三方服务与模型（包括 Hugging Face Spaces、LRCLIB、Shazam、OpenAI Whisper 及 yt-dlp）可能变更或产生不准确输出。在法律允许的最大范围内，作者及运营方不对因使用本应用而导致的任何损失或索赔承担责任。",
            "disclaimer.licenseHtml": "本软件采用 MIT + NO CLAUDE License (MITNC-1.0 &middot; LicenseRef-MITNC-1.0) 协议授权 — 详见 <code>LICENSE</code>。"
        }
    };

    const listeners = new Set();

    function normalizeLocale(raw) {
        if (!raw || typeof raw !== "string") return DEFAULT_LOCALE;
        const cleaned = raw.trim().replace("_", "-").toLowerCase();
        if (cleaned.startsWith("zh")) return "zh-CN";
        if (cleaned.startsWith("en")) return "en-US";
        return DEFAULT_LOCALE;
    }

    function detectInitialLocale() {
        try {
            const params = new URLSearchParams(window.location.search);
            const qLang = params.get("lang");
            if (qLang) {
                const resolved = normalizeLocale(qLang);
                try {
                    localStorage.setItem(STORAGE_KEY, resolved);
                } catch {
                    // ignore storage errors
                }
                return resolved;
            }
        } catch {
            // ignore URL errors
        }
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            if (saved) return normalizeLocale(saved);
        } catch {
            // ignore storage errors
        }
        return DEFAULT_LOCALE;
    }

    let currentLocale = detectInitialLocale();

    function t(key, params = null) {
        const dict = MESSAGES[currentLocale] || MESSAGES[DEFAULT_LOCALE];
        let text = dict[key];
        if (text === undefined) {
            text = MESSAGES[DEFAULT_LOCALE][key];
        }
        if (text === undefined) return key;
        if (!params || typeof params !== "object") return text;
        return String(text).replace(/\{(\w+)\}/g, (match, name) => (
            params[name] !== undefined && params[name] !== null ? String(params[name]) : match
        ));
    }

    function applyDom(root = document) {
        if (!root || typeof root.querySelectorAll !== "function") return;
        document.documentElement.lang = currentLocale;
        root.querySelectorAll("[data-i18n]").forEach((el) => {
            const key = el.getAttribute("data-i18n");
            if (key) el.textContent = t(key);
        });
        root.querySelectorAll("[data-i18n-html]").forEach((el) => {
            const key = el.getAttribute("data-i18n-html");
            if (key) el.innerHTML = t(key);
        });
        root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
            const key = el.getAttribute("data-i18n-placeholder");
            if (key) el.setAttribute("placeholder", t(key));
        });
        root.querySelectorAll("[data-i18n-title]").forEach((el) => {
            const key = el.getAttribute("data-i18n-title");
            if (key) el.setAttribute("title", t(key));
        });
        root.querySelectorAll("[data-i18n-aria]").forEach((el) => {
            const key = el.getAttribute("data-i18n-aria");
            if (key) el.setAttribute("aria-label", t(key));
        });
        root.querySelectorAll(".lang-btn[data-lang]").forEach((btn) => {
            const active = btn.getAttribute("data-lang") === currentLocale;
            btn.classList.toggle("active", active);
            btn.setAttribute("aria-pressed", String(active));
        });
    }

    function setLocale(nextLocale, persist = true) {
        currentLocale = normalizeLocale(nextLocale);
        if (persist) {
            try {
                localStorage.setItem(STORAGE_KEY, currentLocale);
            } catch {
                // ignore storage errors
            }
        }
        applyDom(document);
        listeners.forEach((fn) => {
            try {
                fn(currentLocale);
            } catch (err) {
                console.error("[i18n] listener error:", err);
            }
        });
        return currentLocale;
    }

    function onChange(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
    }

    function stemLabel(stemName) {
        const key = `stem.${String(stemName || "").toLowerCase()}`;
        const translated = t(key);
        return translated !== key ? translated : stemName;
    }

    window.VocalSeparateI18n = {
        DEFAULT_LOCALE,
        MESSAGES,
        normalizeLocale,
        getLocale: () => currentLocale,
        setLocale,
        applyDom,
        onChange,
        t,
        stemLabel,
    };
})();
