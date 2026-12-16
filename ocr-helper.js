(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PosterOcrHelper = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  let cachedWorkerPromise = null;

  function cleanOcrLine(line) {
    return String(line || "")
      .replace(/[|~`^_*•·]+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[\s\-–—:,.!?/\\]+|[\s\-–—:,.!?/\\]+$/g, "")
      .trim();
  }

  function isMeaningfulLine(text) {
    if (!text || text.length < 3) return false;
    if (/^(https?:\/\/|www\.|@)/i.test(text)) return false;
    const alnumMatches = text.match(/[\p{L}\p{N}]/gu) || [];
    return alnumMatches.length >= 3;
  }

  function titleFromFilename(filename) {
    const base = String(filename || "")
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!base) return "";
    // Avoid meaningless camera filenames like IMG_20261216_123456
    if (/^(img|pxl|dsc|screenshot|photo|image)[\s_\d]*$/i.test(base)) {
      return "";
    }
    return base.slice(0, 120);
  }

  /**
   * Extract the most likely Title (and optional Subtitle) from Tesseract OCR data or raw text.
   */
  function extractPosterMetadata(ocrData, fallbackFilename) {
    const rawLines = [];

    if (ocrData && Array.isArray(ocrData.lines) && ocrData.lines.length > 0) {
      for (const item of ocrData.lines) {
        const conf = typeof item.confidence === "number" ? item.confidence : 80;
        const cleaned = cleanOcrLine(item.text);
        if (conf < 25 || !isMeaningfulLine(cleaned)) continue;
        const bbox = item.bbox || {};
        const height =
          typeof bbox.y1 === "number" && typeof bbox.y0 === "number"
            ? Math.max(1, bbox.y1 - bbox.y0)
            : 20;
        const top = typeof bbox.y0 === "number" ? bbox.y0 : 0;
        rawLines.push({ text: cleaned, height, top, conf });
      }
    } else {
      const plainText = typeof ocrData === "string" ? ocrData : (ocrData && ocrData.text) || "";
      plainText.split(/\r?\n/).forEach((line, idx) => {
        const cleaned = cleanOcrLine(line);
        if (isMeaningfulLine(cleaned)) {
          rawLines.push({ text: cleaned, height: 24, top: idx * 30, conf: 80 });
        }
      });
    }

    if (rawLines.length === 0) {
      const fallback = titleFromFilename(fallbackFilename);
      return {
        title: fallback,
        subtitle: "",
        source: fallback ? "filename" : "none",
      };
    }

    const maxHeight = Math.max(...rawLines.map((l) => l.height));
    const maxTop = Math.max(...rawLines.map((l) => l.top), 1);

    const scored = rawLines.map((line, index) => {
      const wordCount = line.text.split(/\s+/).length;
      const heightScore = (line.height / maxHeight) * 60;
      const positionScore = (1 - line.top / (maxTop + 1)) * 20;
      const lengthScore = wordCount >= 2 && wordCount <= 10 ? 15 : 5;
      const pricePenalty = /(only|rs\.?|₹\s*\d+|\/\s*-)/i.test(line.text) ? -25 : 0;
      return {
        ...line,
        index,
        score: heightScore + positionScore + lengthScore + pricePenalty,
      };
    });

    scored.sort((a, b) => b.score - a.score);
    const primary = scored[0];
    let title = primary.text;

    // Combine an immediately following line if it shares a similar headline font size.
    const nextLine = rawLines[primary.index + 1];
    if (
      nextLine &&
      nextLine.height >= primary.height * 0.72 &&
      (title + " " + nextLine.text).length <= 110 &&
      !/(only|rs\.?|₹\s*\d+)/i.test(nextLine.text)
    ) {
      title = title + " " + nextLine.text;
    }

    // Pick a secondary line as optional subtitle if available and distinct from title.
    let subtitle = "";
    for (const candidate of rawLines) {
      if (!title.includes(candidate.text) && candidate.text.length >= 6) {
        subtitle = candidate.text.slice(0, 140);
        break;
      }
    }

    return {
      title: title.slice(0, 140),
      subtitle,
      source: "ocr",
    };
  }

  function prepareOcrImage(img, maxDim) {
    const limit = maxDim || 1400;
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const scale = Math.min(1, limit / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  async function getOcrWorker(onProgress) {
    const scope = typeof globalThis !== "undefined" ? globalThis : self;
    if (!scope.Tesseract || typeof scope.Tesseract.createWorker !== "function") {
      throw new Error("Tesseract OCR लोड नहीं हो पाया।");
    }
    if (!cachedWorkerPromise) {
      cachedWorkerPromise = scope.Tesseract.createWorker("hin+eng", 1, {
        logger: function (m) {
          if (onProgress && m && typeof m.progress === "number") {
            onProgress(m);
          }
        },
      }).catch((err) => {
        cachedWorkerPromise = null;
        throw err;
      });
    }
    return cachedWorkerPromise;
  }

  async function runPosterOcr(img, filename, onProgress) {
    try {
      const worker = await getOcrWorker(onProgress);
      const canvas = prepareOcrImage(img, 1400);
      const result = await worker.recognize(canvas);
      const parsed = extractPosterMetadata(result && result.data, filename);
      return {
        ...parsed,
        rawText: (result && result.data && result.data.text) || "",
      };
    } catch (_err) {
      const fallback = titleFromFilename(filename);
      return {
        title: fallback,
        subtitle: "",
        source: fallback ? "filename" : "error",
        rawText: "",
      };
    }
  }

  return {
    cleanOcrLine,
    extractPosterMetadata,
    titleFromFilename,
    runPosterOcr,
  };
});
