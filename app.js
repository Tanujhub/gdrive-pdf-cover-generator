(function () {
  "use strict";

  const MAX_LINKS = 10;
  const {
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    normalizeDriveUrl,
    renderCoverCanvas,
    buildPdfBytes,
  } = window.DrivePdfBuilder;

  const form = document.getElementById("pdfForm");
  const titleInput = document.getElementById("titleInput");
  const linksContainer = document.getElementById("linksContainer");
  const addLinkBtn = document.getElementById("addLinkBtn");
  const linkCountBadge = document.getElementById("linkCountBadge");
  const directDownloadToggle = document.getElementById("directDownloadToggle");
  const subtitleInput = document.getElementById("subtitleInput");
  const themeSelect = document.getElementById("themeSelect");

  const posterDropzone = document.getElementById("posterDropzone");
  const posterInput = document.getElementById("posterInput");
  const posterEmpty = document.getElementById("posterEmpty");
  const posterPreviewWrap = document.getElementById("posterPreviewWrap");
  const posterThumb = document.getElementById("posterThumb");
  const posterName = document.getElementById("posterName");
  const scanPosterBtn = document.getElementById("scanPosterBtn");
  const removePosterBtn = document.getElementById("removePosterBtn");
  const autoOcrToggle = document.getElementById("autoOcrToggle");
  const ocrSuggestionBox = document.getElementById("ocrSuggestionBox");
  const ocrSuggestionText = document.getElementById("ocrSuggestionText");
  const ocrCandidatesList = document.getElementById("ocrCandidatesList");

  const mergePdfInput = document.getElementById("mergePdfInput");
  const clearMergePdfBtn = document.getElementById("clearMergePdfBtn");
  const statusBox = document.getElementById("statusBox");
  const generateBtn = document.getElementById("generateBtn");
  const demoBtn = document.getElementById("demoBtn");
  const resetBtn = document.getElementById("resetBtn");
  const previewCanvas = document.getElementById("previewCanvas");

  let linkRows = [{ label: "Download Now / डाउनलोड करें", url: "" }];
  let posterImage = null;
  let posterFileName = "";
  let lastAutoTitle = "";
  let ocrRunId = 0;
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

  function updateLinkCountUI() {
    linkCountBadge.textContent = linkRows.length + " लिंक";
    addLinkBtn.disabled = linkRows.length >= MAX_LINKS;
    addLinkBtn.textContent =
      linkRows.length >= MAX_LINKS
        ? "अधिकतम " + MAX_LINKS + " लिंक जोड़े जा सकते हैं"
        : "+ एक और लिंक जोड़ें (Optional)";
  }

  function renderLinkRows() {
    linksContainer.innerHTML = "";
    linkRows.forEach((row, index) => {
      const card = document.createElement("div");
      card.className = "link-item";

      const head = document.createElement("div");
      head.className = "link-item-head";

      const title = document.createElement("span");
      title.className = "link-item-title";
      title.textContent = index === 0 ? "लिंक #1 (मुख्य)" : "लिंक #" + (index + 1) + " (वैकल्पिक)";
      head.appendChild(title);

      if (index > 0) {
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "btn btn-danger-sm";
        removeBtn.textContent = "हटाएं";
        removeBtn.addEventListener("click", () => {
          linkRows.splice(index, 1);
          renderLinkRows();
          refreshPreview();
        });
        head.appendChild(removeBtn);
      }

      const grid = document.createElement("div");
      grid.className = "link-item-grid";

      const labelInput = document.createElement("input");
      labelInput.type = "text";
      labelInput.maxLength = 48;
      labelInput.placeholder = index === 0 ? "बटन नाम (जैसे Part 1 / Download)" : "बटन नाम (जैसे Part " + (index + 1) + ")";
      labelInput.value = row.label;
      labelInput.addEventListener("input", () => {
        row.label = labelInput.value;
        schedulePreview();
      });

      const urlInput = document.createElement("input");
      urlInput.type = "url";
      urlInput.placeholder = "https://drive.google.com/file/d/... या /folders/...";
      urlInput.value = row.url;
      urlInput.required = index === 0;
      urlInput.addEventListener("input", () => {
        row.url = urlInput.value;
        schedulePreview();
      });

      grid.appendChild(labelInput);
      grid.appendChild(urlInput);
      card.appendChild(head);
      card.appendChild(grid);
      linksContainer.appendChild(card);
    });

    updateLinkCountUI();
  }

  function getConfig(strict) {
    const resolvedLinks = [];
    for (let i = 0; i < linkRows.length; i++) {
      const row = linkRows[i];
      const rawUrl = (row.url || "").trim();
      const label = (row.label || "").trim();

      if (!rawUrl) {
        if (strict && i === 0) {
          throw new Error("कृपया कम से कम मुख्य Google Drive लिंक दर्ज करें।");
        }
        if (strict && label) {
          throw new Error("लिंक #" + (i + 1) + " का Google Drive URL खाली है।");
        }
        if (!strict && i === 0) {
          resolvedLinks.push({
            label: label || "Download Now / डाउनलोड करें",
            url: "",
          });
        }
        continue;
      }

      let finalUrl = rawUrl;
      try {
        finalUrl = normalizeDriveUrl(rawUrl, directDownloadToggle.checked);
      } catch (err) {
        if (strict) {
          throw new Error("लिंक #" + (i + 1) + ": " + err.message);
        }
      }

      resolvedLinks.push({
        label: label || (linkRows.length === 1 ? "Download Now / डाउनलोड करें" : "Download Part " + (i + 1)),
        url: finalUrl,
      });
    }

    if (strict && resolvedLinks.length === 0) {
      throw new Error("कृपया कम से कम एक मान्य Google Drive लिंक दर्ज करें।");
    }

    return {
      title: titleInput.value.trim(),
      subtitle: subtitleInput.value.trim(),
      theme: themeSelect.value,
      links: resolvedLinks,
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

  function renderCandidateChips(candidates) {
    ocrCandidatesList.innerHTML = "";
    if (!candidates || candidates.length === 0) {
      ocrSuggestionBox.hidden = true;
      return;
    }
    candidates.forEach((candidateText) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "ocr-chip";
      chip.textContent = candidateText;
      chip.addEventListener("click", () => {
        titleInput.value = candidateText;
        lastAutoTitle = candidateText;
        refreshPreview();
        showStatus("चयनित टाइटल लागू किया गया: " + candidateText, "success");
      });
      ocrCandidatesList.appendChild(chip);
    });
    ocrSuggestionBox.hidden = false;
  }

  async function extractTitleFromPoster(forceOverwrite) {
    if (!posterImage || !window.PosterOcrHelper) return;
    const currentRun = ++ocrRunId;
    ocrSuggestionBox.hidden = true;
    scanPosterBtn.disabled = true;
    showStatus("पोस्टर से एडवांस मल्टी-पास OCR चल रहा है (Hindi/English)...", "success");

    let passCount = 0;
    const res = await window.PosterOcrHelper.runPosterOcr(posterImage, posterFileName, (m) => {
      if (currentRun !== ocrRunId) return;
      if (m.status === "recognizing text") {
        if (m.progress === 0) passCount++;
        const pct = Math.round((m.progress || 0) * 100);
        showStatus("पोस्टर हेडलाइन स्कैन हो रही है (पास " + Math.max(1, passCount) + "/3 · " + pct + "%)...", "success");
      }
    });

    if (currentRun !== ocrRunId) return;
    scanPosterBtn.disabled = false;

    if (!res.title) {
      showStatus("पोस्टर से साफ़ टेक्स्ट नहीं मिल पाया — आप ऊपर टाइटल खुद लिख सकते हैं।", "error");
      return;
    }

    const currentTitle = titleInput.value.trim();
    const canAutoFill = forceOverwrite || !currentTitle || currentTitle === lastAutoTitle;

    if (canAutoFill) {
      titleInput.value = res.title;
      lastAutoTitle = res.title;
      refreshPreview();
      showStatus(
        res.source === "ocr"
          ? "पोस्टर से हेडलाइन टाइटल भर दिया गया: " + res.title
          : "पोस्टर फ़ाइल नाम से टाइटल भरा गया: " + res.title,
        "success"
      );
      ocrSuggestionText.textContent = "अन्य मिले हुए विकल्प (चाहें तो बदलें):";
      renderCandidateChips((res.candidates || []).slice(1));
    } else {
      ocrSuggestionText.textContent = "पोस्टर से मिले टाइटल विकल्प (लागू करने के लिए टैप करें):";
      renderCandidateChips(res.candidates || [res.title]);
      clearStatus();
    }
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
        posterFileName = file.name;
        posterThumb.src = evt.target.result;
        posterName.textContent = file.name;
        posterEmpty.hidden = true;
        posterPreviewWrap.hidden = false;
        clearStatus();
        refreshPreview();
        if (autoOcrToggle.checked) {
          extractTitleFromPoster(false);
        }
      };
      img.src = evt.target.result;
    };
    reader.readAsDataURL(file);
  }

  function clearPoster() {
    ocrRunId++;
    posterImage = null;
    posterFileName = "";
    ocrCandidatesList.innerHTML = "";
    ocrSuggestionBox.hidden = true;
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

  addLinkBtn.addEventListener("click", () => {
    if (linkRows.length >= MAX_LINKS) return;
    if (linkRows.length === 1 && linkRows[0].label === "Download Now / डाउनलोड करें") {
      linkRows[0].label = "Download Part 1";
    }
    linkRows.push({ label: "Download Part " + (linkRows.length + 1), url: "" });
    renderLinkRows();
    refreshPreview();
  });

  [titleInput, subtitleInput].forEach((el) => {
    el.addEventListener("input", schedulePreview);
  });
  [directDownloadToggle, themeSelect].forEach((el) => {
    el.addEventListener("change", refreshPreview);
  });

  posterDropzone.addEventListener("click", (e) => {
    if (e.target === removePosterBtn || e.target === scanPosterBtn) return;
    posterInput.click();
  });

  scanPosterBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    extractTitleFromPoster(true);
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
    subtitleInput.value = "नीचे दिए बटन पर क्लिक करके दोनों भाग Google Drive से डाउनलोड करें";
    themeSelect.value = "saffron";
    linkRows = [
      {
        label: "Part 1 — Main eBook Bundle",
        url: "https://drive.google.com/drive/folders/1TVEjXj8GgQHLQeWru5OjIEtOqeWP-oCN",
      },
      {
        label: "Part 2 — Bonus PDF Collection",
        url: "https://drive.google.com/file/d/138Z9nbI75DEqJj6a3wDdZ2OHXGATzojg/view?usp=sharing",
      },
    ];
    renderLinkRows();
    clearStatus();
    refreshPreview();
  });

  resetBtn.addEventListener("click", () => {
    form.reset();
    linkRows = [{ label: "Download Now / डाउनलोड करें", url: "" }];
    renderLinkRows();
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
      const { linkAnnotations } = renderCoverCanvas(hiResCanvas, config);

      const pngBlob = await new Promise((resolve) =>
        hiResCanvas.toBlob(resolve, "image/png")
      );
      const pngBytes = await pngBlob.arrayBuffer();

      const pdfBytes = await buildPdfBytes({
        title: config.title,
        pngBytes,
        linkAnnotations,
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

      showStatus(
        "PDF तैयार होकर डाउनलोड हो गया! पहले पेज पर " +
          config.links.length +
          " क्लिकेबल लिंक जुड़ गए हैं।",
        "success"
      );
    } catch (err) {
      console.error(err);
      showStatus("PDF बनाते समय त्रुटि आई: " + (err.message || err), "error");
    } finally {
      generateBtn.disabled = false;
      generateBtn.textContent = "PDF बनाएं और डाउनलोड करें";
    }
  });

  renderLinkRows();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(refreshPreview);
  }
  refreshPreview();
})();
