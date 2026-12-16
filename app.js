(function () {
  "use strict";

  const {
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    normalizeDriveUrl,
    renderCoverCanvas,
    buildPdfBytes,
  } = window.DrivePdfBuilder;

  const form = document.getElementById("pdfForm");
  const titleInput = document.getElementById("titleInput");
  const driveUrlInput = document.getElementById("driveUrlInput");
  const directDownloadToggle = document.getElementById("directDownloadToggle");
  const subtitleInput = document.getElementById("subtitleInput");
  const buttonLabelInput = document.getElementById("buttonLabelInput");
  const themeSelect = document.getElementById("themeSelect");

  const posterDropzone = document.getElementById("posterDropzone");
  const posterInput = document.getElementById("posterInput");
  const posterEmpty = document.getElementById("posterEmpty");
  const posterPreviewWrap = document.getElementById("posterPreviewWrap");
  const posterThumb = document.getElementById("posterThumb");
  const posterName = document.getElementById("posterName");
  const removePosterBtn = document.getElementById("removePosterBtn");

  const mergePdfInput = document.getElementById("mergePdfInput");
  const clearMergePdfBtn = document.getElementById("clearMergePdfBtn");
  const statusBox = document.getElementById("statusBox");
  const generateBtn = document.getElementById("generateBtn");
  const demoBtn = document.getElementById("demoBtn");
  const resetBtn = document.getElementById("resetBtn");
  const previewCanvas = document.getElementById("previewCanvas");

  let posterImage = null;
  let existingPdfBytes = null;
  let previewTimer = null;

  function showStatus(message, kind) {
    statusBox.textContent = message;
    statusBox.className = "status-box " + kind;
    statusBox.hidden = false;
  }

  function clearStatus() {
    statusBox.hidden = true;
    statusBox.textContent = "";
  }

  function getConfig(strict) {
    const rawUrl = driveUrlInput.value.trim();
    let finalUrl = rawUrl;
    if (rawUrl) {
      try {
        finalUrl = normalizeDriveUrl(rawUrl, directDownloadToggle.checked);
      } catch (err) {
        if (strict) throw err;
      }
    }
    return {
      title: titleInput.value.trim(),
      subtitle: subtitleInput.value.trim(),
      buttonLabel: buttonLabelInput.value.trim() || "Download Now / डाउनलोड करें",
      theme: themeSelect.value,
      finalUrl,
      posterImage,
    };
  }

  function refreshPreview() {
    renderCoverCanvas(previewCanvas, getConfig(false));
  }

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreview, 60);
  }

  function loadPosterFile(file) {
    if (!file || !file.type.startsWith("image/")) {
      showStatus("कृपया PNG, JPG या WebP इमेज चुनें।", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = function (evt) {
      const img = new Image();
      img.onload = function () {
        posterImage = img;
        posterThumb.src = evt.target.result;
        posterName.textContent = file.name;
        posterEmpty.hidden = true;
        posterPreviewWrap.hidden = false;
        clearStatus();
        refreshPreview();
      };
      img.src = evt.target.result;
    };
    reader.readAsDataURL(file);
  }

  function clearPoster() {
    posterImage = null;
    posterInput.value = "";
    posterThumb.removeAttribute("src");
    posterEmpty.hidden = false;
    posterPreviewWrap.hidden = true;
    refreshPreview();
  }

  function slugifyFilename(title) {
    const cleaned = title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
    return (cleaned || "download-link") + ".pdf";
  }

  [titleInput, driveUrlInput, subtitleInput, buttonLabelInput].forEach((el) => {
    el.addEventListener("input", schedulePreview);
  });
  [directDownloadToggle, themeSelect].forEach((el) => {
    el.addEventListener("change", refreshPreview);
  });

  posterDropzone.addEventListener("click", (e) => {
    if (e.target === removePosterBtn) return;
    posterInput.click();
  });

  posterDropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    posterDropzone.classList.add("dragover");
  });

  posterDropzone.addEventListener("dragleave", () => {
    posterDropzone.classList.remove("dragover");
  });

  posterDropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    posterDropzone.classList.remove("dragover");
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      loadPosterFile(e.dataTransfer.files[0]);
    }
  });

  posterInput.addEventListener("change", () => {
    if (posterInput.files && posterInput.files[0]) {
      loadPosterFile(posterInput.files[0]);
    }
  });

  removePosterBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    clearPoster();
  });

  mergePdfInput.addEventListener("change", async () => {
    const file = mergePdfInput.files && mergePdfInput.files[0];
    if (!file) {
      existingPdfBytes = null;
      clearMergePdfBtn.hidden = true;
      return;
    }
    existingPdfBytes = await file.arrayBuffer();
    clearMergePdfBtn.hidden = false;
    clearStatus();
  });

  clearMergePdfBtn.addEventListener("click", () => {
    mergePdfInput.value = "";
    existingPdfBytes = null;
    clearMergePdfBtn.hidden = true;
  });

  demoBtn.addEventListener("click", () => {
    titleInput.value = "350+ तंत्र-मंत्र दुर्लभ eBook कलेक्शन";
    driveUrlInput.value = "https://drive.google.com/file/d/1TVEjXj8GgQHLQeWru5OjIEtOqeWP-oCN/view?usp=sharing";
    subtitleInput.value = "नीचे दिए गए बटन या लिंक पर क्लिक करके सभी PDF किताबें तुरंत डाउनलोड करें";
    buttonLabelInput.value = "Download Now / डाउनलोड करें";
    themeSelect.value = "saffron";
    clearStatus();
    refreshPreview();
  });

  resetBtn.addEventListener("click", () => {
    form.reset();
    buttonLabelInput.value = "Download Now / डाउनलोड करें";
    clearPoster();
    mergePdfInput.value = "";
    existingPdfBytes = null;
    clearMergePdfBtn.hidden = true;
    clearStatus();
    refreshPreview();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearStatus();

    const title = titleInput.value.trim();
    if (!title) {
      showStatus("कृपया PDF के लिए टाइटल दर्ज करें।", "error");
      titleInput.focus();
      return;
    }

    let config;
    try {
      config = getConfig(true);
    } catch (err) {
      showStatus(err.message, "error");
      driveUrlInput.focus();
      return;
    }

    if (!config.finalUrl) {
      showStatus("कृपया Google Drive लिंक दर्ज करें।", "error");
      driveUrlInput.focus();
      return;
    }

    generateBtn.disabled = true;
    generateBtn.textContent = "PDF तैयार हो रहा है...";

    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }

      const hiResCanvas = document.createElement("canvas");
      hiResCanvas.width = CANVAS_WIDTH;
      hiResCanvas.height = CANVAS_HEIGHT;
      const { buttonRect, linkRect } = renderCoverCanvas(hiResCanvas, config);

      const pngBlob = await new Promise((resolve) =>
        hiResCanvas.toBlob(resolve, "image/png")
      );
      const pngBytes = await pngBlob.arrayBuffer();

      const pdfBytes = await buildPdfBytes({
        title: config.title,
        finalUrl: config.finalUrl,
        pngBytes,
        buttonRect,
        linkRect,
        existingPdfBytes,
      });

      const blob = new Blob([pdfBytes], { type: "application/pdf" });
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = slugifyFilename(config.title);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

      showStatus("PDF तैयार होकर डाउनलोड हो गया! पहले पेज पर क्लिकेबल Google Drive लिंक जुड़ गया है।", "success");
    } catch (err) {
      console.error(err);
      showStatus("PDF बनाते समय त्रुटि आई: " + (err.message || err), "error");
    } finally {
      generateBtn.disabled = false;
      generateBtn.textContent = "PDF बनाएं और डाउनलोड करें";
    }
  });

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(refreshPreview);
  }
  refreshPreview();
})();
