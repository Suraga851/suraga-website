import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

const UI_TEXT = {
    en: {
        back: "Back",
        close: "Close",
        download: "Download",
        print: "Print",
        prevPage: "Previous page",
        nextPage: "Next page",
        zoomOut: "Zoom out",
        zoomIn: "Zoom in",
        fitWidth: "Fit",
        fitWidthLabel: "Fit to width",
        loading: "Loading document...",
        notFound: "Document not found.",
        loadFailed: "Could not render this document in the viewer.",
        retry: "Retry",
        downloadOriginal: "Download PDF",
        defaultTitle: "Document Viewer"
    },
    ar: {
        back: "رجوع",
        close: "إغلاق",
        download: "تحميل",
        print: "طباعة",
        prevPage: "الصفحة السابقة",
        nextPage: "الصفحة التالية",
        zoomOut: "تصغير",
        zoomIn: "تكبير",
        fitWidth: "ملاءمة",
        fitWidthLabel: "ملاءمة العرض",
        loading: "جاري تحميل المستند...",
        notFound: "المستند غير موجود.",
        loadFailed: "تعذر عرض هذا المستند داخل العارض.",
        retry: "إعادة المحاولة",
        downloadOriginal: "تحميل ملف PDF",
        defaultTitle: "عارض المستندات"
    }
};

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3.0;
const ZOOM_STEP = 0.25;

const readCatalog = () => {
    const node = document.getElementById("doc-catalog");
    if (!node) return {};
    try {
        return JSON.parse(node.textContent || "{}");
    } catch {
        return {};
    }
};

const init = async () => {
    const params = new URLSearchParams(window.location.search);
    const lang = params.get("lang") === "ar" ? "ar" : "en";
    const docKey = (params.get("doc") || "").trim();
    const copy = UI_TEXT[lang];
    const catalog = readCatalog();

    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";

    const backBtn = document.getElementById("back-btn");
    const docTitleEl = document.getElementById("doc-title");
    const prevBtn = document.getElementById("prev-page");
    const nextBtn = document.getElementById("next-page");
    const pageNumEl = document.getElementById("page-num");
    const pageCountEl = document.getElementById("page-count");
    const zoomOutBtn = document.getElementById("zoom-out");
    const zoomInBtn = document.getElementById("zoom-in");
    const zoomResetBtn = document.getElementById("zoom-reset");
    const downloadBtn = document.getElementById("download-btn");
    const downloadLabelEl = document.getElementById("download-label");
    const printBtn = document.getElementById("print-btn");
    const progressTrack = document.getElementById("progress-track");
    const progressBar = document.getElementById("progress-bar");
    const loadingBox = document.getElementById("loading-box");
    const loadingText = document.getElementById("loading-text");
    const errorBox = document.getElementById("error-box");
    const errorText = document.getElementById("error-text");
    const retryBtn = document.getElementById("retry-btn");
    const errorDownloadBtn = document.getElementById("error-download-btn");
    const stage = document.getElementById("viewer-stage");
    const pagesContainer = document.getElementById("pages-container");

    // Apply localized labels
    if (backBtn) backBtn.setAttribute("aria-label", window.opener ? copy.close : copy.back);
    if (prevBtn) prevBtn.setAttribute("aria-label", copy.prevPage);
    if (nextBtn) nextBtn.setAttribute("aria-label", copy.nextPage);
    if (zoomOutBtn) zoomOutBtn.setAttribute("aria-label", copy.zoomOut);
    if (zoomInBtn) zoomInBtn.setAttribute("aria-label", copy.zoomIn);
    if (zoomResetBtn) {
        zoomResetBtn.textContent = copy.fitWidth;
        zoomResetBtn.setAttribute("aria-label", copy.fitWidthLabel);
    }
    if (downloadLabelEl) downloadLabelEl.textContent = copy.download;
    if (downloadBtn) downloadBtn.setAttribute("aria-label", copy.download);
    if (printBtn) printBtn.setAttribute("aria-label", copy.print);
    if (loadingText) loadingText.textContent = copy.loading;
    if (retryBtn) retryBtn.textContent = copy.retry;
    if (errorDownloadBtn) errorDownloadBtn.textContent = copy.downloadOriginal;

    // Back / Close navigation
    const homeHref = lang === "ar" ? "/ar.html" : "/";
    backBtn?.addEventListener("click", () => {
        if (window.opener && !window.opener.closed) {
            window.close();
        }
        // If window.close() was blocked or opened directly, navigate back to portfolio.
        if (window.history.length > 1) {
            window.history.back();
        } else {
            window.location.href = homeHref;
        }
    });

    // Enforce strict document allowlist so arbitrary URLs / path traversal cannot be loaded.
    const docEntry = Object.prototype.hasOwnProperty.call(catalog, docKey) ? catalog[docKey] : null;
    if (!docEntry) {
        if (docTitleEl) docTitleEl.textContent = copy.defaultTitle;
        document.title = copy.defaultTitle;
        if (loadingBox) loadingBox.hidden = true;
        if (errorBox) errorBox.hidden = false;
        if (errorText) errorText.textContent = copy.notFound;
        if (retryBtn) retryBtn.hidden = true;
        if (errorDownloadBtn) errorDownloadBtn.hidden = true;
        if (downloadBtn) downloadBtn.setAttribute("aria-disabled", "true");
        return;
    }

    const title = docEntry[lang] || docEntry.en || copy.defaultTitle;
    const pdfUrl = `/assets/docs/${encodeURIComponent(docKey)}.pdf`;
    const fileName = `${docKey}.pdf`;

    if (docTitleEl) docTitleEl.textContent = title;
    document.title = `${title} — ${copy.defaultTitle}`;
    if (downloadBtn instanceof HTMLAnchorElement) {
        downloadBtn.href = pdfUrl;
        downloadBtn.download = fileName;
    }
    if (errorDownloadBtn instanceof HTMLAnchorElement) {
        errorDownloadBtn.href = pdfUrl;
        errorDownloadBtn.download = fileName;
    }

    const workerSrc = document.body.dataset.worker;
    if (workerSrc) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
    }

    let pdfDoc = null;
    let currentPage = 1;
    let fitMode = true;
    let zoomFactor = 1.0;
    let renderGeneration = 0;
    let activeTasks = [];
    let pageCards = [];
    let observer = null;

    const updateNavControls = () => {
        const total = pdfDoc?.numPages || 0;
        if (pageNumEl) pageNumEl.textContent = total ? String(currentPage) : "0";
        if (pageCountEl) pageCountEl.textContent = total ? String(total) : "—";
        if (prevBtn) prevBtn.disabled = currentPage <= 1;
        if (nextBtn) nextBtn.disabled = !total || currentPage >= total;
        if (zoomOutBtn) zoomOutBtn.disabled = !total || (!fitMode && zoomFactor <= MIN_ZOOM);
        if (zoomInBtn) zoomInBtn.disabled = !total || (!fitMode && zoomFactor >= MAX_ZOOM);
        if (zoomResetBtn) {
            zoomResetBtn.textContent = fitMode ? copy.fitWidth : `${Math.round(zoomFactor * 100)}%`;
        }
    };

    const computeScale = (page) => {
        const unscaled = page.getViewport({ scale: 1 });
        const stageWidth = stage ? stage.clientWidth : window.innerWidth;
        const horizontalPadding = window.innerWidth <= 720 ? 16 : 36;
        const availableWidth = Math.max(240, stageWidth - horizontalPadding);
        const fitScale = Math.min(availableWidth / unscaled.width, 2.2);
        return fitMode ? fitScale : fitScale * zoomFactor;
    };

    const cancelActiveRenders = () => {
        for (const task of activeTasks) {
            try {
                task.cancel();
            } catch {
                // Ignore already-finished tasks
            }
        }
        activeTasks = [];
    };

    const setupPageObserver = () => {
        observer?.disconnect();
        if (!stage || pageCards.length === 0 || typeof IntersectionObserver === "undefined") return;

        const ratios = new Map();
        observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    ratios.set(entry.target, entry.intersectionRatio);
                }
                let bestPage = currentPage;
                let bestRatio = 0;
                for (const [el, ratio] of ratios.entries()) {
                    if (ratio > bestRatio) {
                        bestRatio = ratio;
                        bestPage = Number(el.dataset.page) || bestPage;
                    }
                }
                if (bestPage !== currentPage) {
                    currentPage = bestPage;
                    updateNavControls();
                }
            },
            { root: stage, threshold: [0, 0.25, 0.5, 0.75, 1] }
        );

        for (const card of pageCards) {
            observer.observe(card);
        }
    };

    const renderAllPages = async () => {
        if (!pdfDoc || !pagesContainer) return;
        const myGen = ++renderGeneration;
        cancelActiveRenders();

        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const numPages = pdfDoc.numPages;

        // Build or reuse page containers
        if (pageCards.length !== numPages) {
            pagesContainer.innerHTML = "";
            pageCards = [];
            for (let i = 1; i <= numPages; i++) {
                const card = document.createElement("div");
                card.className = "pdf-page-card";
                card.dataset.page = String(i);
                const canvas = document.createElement("canvas");
                canvas.setAttribute("role", "img");
                canvas.setAttribute("aria-label", `${title} (${i} / ${numPages})`);
                card.appendChild(canvas);
                pagesContainer.appendChild(card);
                pageCards.push(card);
            }
            setupPageObserver();
        }

        for (let pageNumber = 1; pageNumber <= numPages; pageNumber++) {
            if (myGen !== renderGeneration) return;

            const page = await pdfDoc.getPage(pageNumber);
            if (myGen !== renderGeneration) return;

            const scale = computeScale(page);
            const viewport = page.getViewport({ scale });
            const card = pageCards[pageNumber - 1];
            const canvas = card.querySelector("canvas");
            if (!canvas) continue;

            const ctx = canvas.getContext("2d", { alpha: false });
            if (!ctx) continue;

            canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
            canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
            canvas.style.width = `${Math.floor(viewport.width)}px`;
            canvas.style.height = `${Math.floor(viewport.height)}px`;

            const renderTask = page.render({
                canvasContext: ctx,
                viewport,
                transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined
            });
            activeTasks.push(renderTask);

            try {
                await renderTask.promise;
            } catch (err) {
                if (err?.name === "RenderingCancelledException") return;
                throw err;
            }
        }
    };

    const scrollToPage = (targetPage) => {
        if (!pdfDoc) return;
        const clamped = Math.min(Math.max(targetPage, 1), pdfDoc.numPages);
        currentPage = clamped;
        updateNavControls();
        pageCards[clamped - 1]?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const loadDocument = async () => {
        if (errorBox) errorBox.hidden = true;
        if (loadingBox) loadingBox.hidden = false;
        if (progressTrack) progressTrack.classList.remove("done");
        if (progressBar) progressBar.style.width = "15%";

        try {
            const loadingTask = pdfjsLib.getDocument({
                url: pdfUrl,
                isEvalSupported: false,
                useSystemFonts: true
            });

            loadingTask.onProgress = ({ loaded, total }) => {
                if (!progressBar) return;
                if (total > 0) {
                    const pct = Math.min(95, Math.max(15, Math.round((loaded / total) * 100)));
                    progressBar.style.width = `${pct}%`;
                }
            };

            pdfDoc = await loadingTask.promise;
            currentPage = 1;
            updateNavControls();

            if (loadingBox) loadingBox.hidden = true;
            await renderAllPages();

            if (progressBar) progressBar.style.width = "100%";
            if (progressTrack) progressTrack.classList.add("done");
        } catch (error) {
            console.error("PDF viewer failed to load document:", error);
            if (loadingBox) loadingBox.hidden = true;
            if (progressTrack) progressTrack.classList.add("done");
            if (errorBox) errorBox.hidden = false;
            if (errorText) errorText.textContent = copy.loadFailed;
        }
    };

    prevBtn?.addEventListener("click", () => scrollToPage(currentPage - 1));
    nextBtn?.addEventListener("click", () => scrollToPage(currentPage + 1));

    zoomInBtn?.addEventListener("click", () => {
        fitMode = false;
        zoomFactor = Math.min(MAX_ZOOM, Math.round((zoomFactor + ZOOM_STEP) * 100) / 100);
        updateNavControls();
        renderAllPages();
    });

    zoomOutBtn?.addEventListener("click", () => {
        fitMode = false;
        zoomFactor = Math.max(MIN_ZOOM, Math.round((zoomFactor - ZOOM_STEP) * 100) / 100);
        updateNavControls();
        renderAllPages();
    });

    zoomResetBtn?.addEventListener("click", () => {
        fitMode = true;
        zoomFactor = 1.0;
        updateNavControls();
        renderAllPages();
    });

    printBtn?.addEventListener("click", () => window.print());
    retryBtn?.addEventListener("click", () => loadDocument());

    // Keyboard shortcuts on desktop
    document.addEventListener("keydown", (event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "ArrowRight" || event.key === "PageDown") {
            event.preventDefault();
            scrollToPage(currentPage + 1);
        } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
            event.preventDefault();
            scrollToPage(currentPage - 1);
        } else if (event.key === "+" || event.key === "=") {
            event.preventDefault();
            zoomInBtn?.click();
        } else if (event.key === "-") {
            event.preventDefault();
            zoomOutBtn?.click();
        } else if (event.key === "0") {
            event.preventDefault();
            zoomResetBtn?.click();
        }
    });

    // Re-fit pages cleanly on resize / mobile orientation change
    let resizeTimer = null;
    let lastWidth = window.innerWidth;
    window.addEventListener("resize", () => {
        if (window.innerWidth === lastWidth) return;
        lastWidth = window.innerWidth;
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            if (pdfDoc) renderAllPages();
        }, 180);
    });

    updateNavControls();
    await loadDocument();
};

init();
