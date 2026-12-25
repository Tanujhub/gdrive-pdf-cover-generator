(function () {
  "use strict";

  const MAX_LINKS = 100;
  const {
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    COVER_MAX_LINKS,
    EXTRA_PAGE_MAX_LINKS,
    normalizeDriveUrl,
    renderCoverCanvas,
    renderExtraLinksCanvas,
    buildPdfBytes,
  } = window.DrivePdfBuilder;

  const form = document.getElementById("pdfForm");
  const titleInput = document.getElementById("titleInput");
  const linksContainer = document.getElementById("linksContainer");
  const addLinkBtn = document.getElementById("addLinkBtn");
  const linkCountBadge = document.getElementById("linkCountBadge");
  const directDownloadToggle = document.getElementById("directDownloadToggle");
  const subtitleInput = document.getElementById("subtitleInput");
  const brandInput = document.getElementById("brandInput");
  const storeUrlInput = document.getElementById("storeUrlInput");
  const telegramUrlInput = document.getElementById("telegramUrlInput");
  const themeSelect = document.getElementById("themeSelect");
  const themeCards = Array.from(document.querySelectorAll(".theme-card"));

  const posterDropzone = document.getElementById("posterDropzone");
  const posterInput = document.getElementById("posterInput");
  const posterEmpty = document.getElementById("posterEmpty");
  const posterPreviewWrap = document.getElementById("posterPreviewWrap");
  const posterThumb = document.getElementById("posterThumb");
  const posterName = document.getElementById("posterName");
  const posterDims = document.getElementById("posterDims");
  const removePosterBtn = document.getElementById("removePosterBtn");

  const mergePdfInput = document.getElementById("mergePdfInput");
  const clearMergePdfBtn = document.getElementById("clearMergePdfBtn");
  const statusBox = document.getElementById("statusBox");
  const generateBtn = document.getElementById("generateBtn");
  const demoBtn = document.getElementById("demoBtn");
  const resetBtn = document.getElementById("resetBtn");
  const previewCanvas = document.getElementById("previewCanvas");

  let linkRows = [{ label: "Download Now / डाउनलोड करें", url: "" }];
  let posterImage = null;
  let posterObjectUrl = null;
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

  function setTheme(themeName) {
    themeSelect.value = themeName;
    themeCards.forEach((card) => {
      card.classList.toggle("active", card.dataset.theme === themeName);
    });
    refreshPreview();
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
      labelInput.placeholder =
        index === 0 ? "बटन नाम (जैसे Part 1 / Download)" : "बटन नाम (जैसे Part " + (index + 1) + ")";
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
        label:
          label ||
          (linkRows.length === 1 ? "Download Now / डाउनलोड करें" : "Download Part " + (i + 1)),
        url: finalUrl,
      });
    }

    if (strict && resolvedLinks.length === 0) {
      throw new Error("कृपया कम से कम एक मान्य Google Drive लिंक दर्ज करें।");
    }

    const brandName = brandInput ? brandInput.value.trim() : "";
    let storeUrl = storeUrlInput ? storeUrlInput.value.trim() : "";
    let telegramUrl = telegramUrlInput ? telegramUrlInput.value.trim() : "";

    if (storeUrl) {
      try {
        storeUrl = normalizeDriveUrl(storeUrl, false);
      } catch (err) {
        if (strict) {
          throw new Error("स्टोर / वेबसाइट लिंक: " + err.message);
        }
      }
    }

    if (telegramUrl) {
      try {
        telegramUrl = normalizeDriveUrl(telegramUrl, false);
      } catch (err) {
        if (strict) {
          throw new Error("Telegram लिंक: " + err.message);
        }
      }
    }

    return {
      title: titleInput.value.trim(),
      subtitle: subtitleInput.value.trim(),
      brandName,
      storeUrl,
      telegramUrl,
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

  function revokePosterUrl() {
    if (posterObjectUrl) {
      URL.revokeObjectURL(posterObjectUrl);
      posterObjectUrl = null;
    }
  }

  function isLikelyImageFile(file) {
    if (!file) return false;
    if (file.type && file.type.startsWith("image/")) return true;
    // Some Android content providers leave file.type empty
    if (!file.type) {
      if (!file.name || /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(file.name)) {
        return true;
      }
    }
    return false;
  }

  function applyLoadedImage(img, srcUrl, file) {
    posterImage = img;
    posterThumb.src = srcUrl;
    posterName.textContent = file.name || "poster-image";
    posterDims.textContent =
      (img.naturalWidth || img.width) + " × " + (img.naturalHeight || img.height) + " px";
    posterEmpty.hidden = true;
    posterPreviewWrap.hidden = false;
    posterDropzone.classList.add("has-file");
    clearStatus();
    refreshPreview();
  }

  function loadPosterFile(file) {
    if (!isLikelyImageFile(file)) {
      showStatus("कृपया मान्य इमेज फ़ाइल (JPG, PNG, WebP) चुनें।", "error");
      return;
    }

    revokePosterUrl();
    const objectUrl = URL.createObjectURL(file);
    posterObjectUrl = objectUrl;

    const img = new Image();
    img.onload = function () {
      applyLoadedImage(img, objectUrl, file);
    };
    img.onerror = function () {
      // Fallback to DataURL if object URL fails in a restricted WebView
      revokePosterUrl();
      const reader = new FileReader();
      reader.onload = function (evt) {
        const fallbackImg = new Image();
        fallbackImg.onload = function () {
          applyLoadedImage(fallbackImg, evt.target.result, file);
        };
        fallbackImg.onerror = function () {
          showStatus("यह इमेज फ़ाइल लोड नहीं हो सकी। कृपया PNG या JPG चुनें।", "error");
        };
        fallbackImg.src = evt.target.result;
      };
      reader.onerror = function () {
        showStatus("इमेज पढ़ने में समस्या आई। कृपया दूसरी इमेज चुनें।", "error");
      };
      reader.readAsDataURL(file);
    };
    img.src = objectUrl;
  }

  function clearPoster() {
    revokePosterUrl();
    posterImage = null;
    posterInput.value = "";
    posterThumb.removeAttribute("src");
    posterEmpty.hidden = false;
    posterPreviewWrap.hidden = true;
    posterDropzone.classList.remove("has-file");
    refreshPreview();
  }

  function slugifyFilename(title) {
    const cleaned = title
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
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

  [titleInput, subtitleInput, brandInput, storeUrlInput, telegramUrlInput].forEach((el) => {
    if (el) el.addEventListener("input", schedulePreview);
  });
  directDownloadToggle.addEventListener("change", refreshPreview);

  themeCards.forEach((card) => {
    card.addEventListener("click", () => setTheme(card.dataset.theme));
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
    e.preventDefault();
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
    setTheme("saffron");
    clearStatus();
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
    setTheme("saffron");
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

      const pdfPages = [{ pngBytes, linkAnnotations }];
      const totalLinks = config.links.length;
      if (totalLinks > COVER_MAX_LINKS) {
        const extraTotalPages = Math.ceil(
          (totalLinks - COVER_MAX_LINKS) / EXTRA_PAGE_MAX_LINKS
        );
        const totalPages = 1 + extraTotalPages;
        for (let offset = COVER_MAX_LINKS, pageIdx = 2; offset < totalLinks; offset += EXTRA_PAGE_MAX_LINKS, pageIdx++) {
          const chunk = config.links.slice(offset, offset + EXTRA_PAGE_MAX_LINKS);
          const extraCanvas = document.createElement("canvas");
          extraCanvas.width = CANVAS_WIDTH;
          extraCanvas.height = CANVAS_HEIGHT;
          const extraResult = renderExtraLinksCanvas(extraCanvas, config, chunk, {
            startIndex: offset,
            pageNumber: pageIdx,
            totalPages,
            totalLinks,
          });
          const extraBlob = await new Promise((resolve) =>
            extraCanvas.toBlob(resolve, "image/png")
          );
          const extraPngBytes = await extraBlob.arrayBuffer();
          pdfPages.push({
            pngBytes: extraPngBytes,
            linkAnnotations: extraResult.linkAnnotations,
          });
        }
      }

      const pdfBytes = await buildPdfBytes({
        title: config.title,
        pages: pdfPages,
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
        pdfPages.length > 1
          ? "PDF तैयार होकर डाउनलोड हो गया! कुल " +
              pdfPages.length +
              " पेज पर " +
              config.links.length +
              " क्लिकेबल लिंक जुड़ गए हैं।"
          : "PDF तैयार होकर डाउनलोड हो गया! पहले पेज पर " +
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
