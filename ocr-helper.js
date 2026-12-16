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
      .replace(/[|~`^_*•·=+<>[\]{}]+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[\s\-–—:,.!?/\\'"()]+|[\s\-–—:,.!?/\\'"()]+$/g, "")
      .trim();
  }

  function isGarbageOrNoise(text) {
    if (!text || text.length < 3) return true;
    if (/^(https?:\/\/|www\.|@)/i.test(text)) return true;
    // Filter phone numbers and pure price/offer badges
    if (/^\+?\d[\d\s\-]{7,}$/.test(text)) return true;
    if (/^(only\s*)?(rs\.?|inr|₹)?\s*\d+\s*\/?-?\s*(only)?$/i.test(text)) return true;

    const letters = text.match(/\p{L}/gu) || [];
    const marks = text.match(/\p{M}/gu) || [];
    const digits = text.match(/\p{N}/gu) || [];
    const spaces = text.match(/\s/g) || [];
    const total = text.length;
    const validCount = letters.length + marks.length + digits.length + spaces.length;

    // Must contain at least 3 letters (avoid pure symbols/numbers) and low symbol noise
    if (letters.length < 3) return true;
    if (validCount / total < 0.68) return true;

    // Filter single-character spaced gibberish like "a b c d"
    const words = text.split(/\s+/).filter(Boolean);
    const singleCharWords = words.filter((w) => w.length === 1).length;
    if (words.length >= 3 && singleCharWords / words.length > 0.65) return true;

    return false;
  }

  function titleFromFilename(filename) {
    const base = String(filename || "")
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!base) return "";
    if (/^(img|pxl|dsc|screenshot|photo|image|inshot|vid|snap)[\s_\d]*$/i.test(base)) {
      return "";
    }
    return base.slice(0, 120);
  }

  /**
   * Compute Otsu's optimal binarization threshold for a grayscale histogram (0..255).
   */
  function computeOtsuThreshold(grayValues) {
    const hist = new Int32Array(256);
    for (let i = 0; i < grayValues.length; i++) {
      hist[grayValues[i]]++;
    }
    const total = grayValues.length || 1;
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];

    let sumB = 0;
    let wB = 0;
    let maxVar = -1;
    let threshold = 128;

    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const betweenVar = wB * wF * (mB - mF) * (mB - mF);
      if (betweenVar > maxVar) {
        maxVar = betweenVar;
        threshold = t;
      }
    }
    return threshold;
  }

  /**
   * Preprocess RGBA pixel buffer into a high-contrast black-on-white binary RGBA buffer.
   * mode: "otsu" (auto-inverts dark backgrounds) or "bright-text" (extracts bright white/gold/yellow text).
   */
  function binarizePixels(rgba, width, height, mode) {
    const count = width * height;
    const gray = new Uint8Array(count);

    let minVal = 255;
    let maxVal = 0;
    for (let i = 0; i < count; i++) {
      const idx = i * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      // "bright-text" uses max channel so saturated yellow/gold/cyan headlines stay bright
      const lum =
        mode === "bright-text"
          ? Math.max(r, g, Math.round(b * 0.9))
          : Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      gray[i] = lum;
      if (lum < minVal) minVal = lum;
      if (lum > maxVal) maxVal = lum;
    }

    // Contrast stretch
    const span = Math.max(1, maxVal - minVal);
    for (let i = 0; i < count; i++) {
      gray[i] = Math.min(255, Math.max(0, Math.round(((gray[i] - minVal) * 255) / span)));
    }

    const threshold =
      mode === "bright-text"
        ? Math.max(150, computeOtsuThreshold(gray))
        : computeOtsuThreshold(gray);

    // Count bright pixels (and border pixels) to detect dark-background posters
    let brightPixels = 0;
    let borderBright = 0;
    let borderTotal = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const isBright = gray[y * width + x] > threshold;
        if (isBright) brightPixels++;
        if (y < 8 || y >= height - 8 || x < 8 || x >= width - 8) {
          borderTotal++;
          if (isBright) borderBright++;
        }
      }
    }

    // For black-on-white OCR: background should be white (255), text should be black (0).
    // In bright-text mode, bright pixels ARE the text -> make them 0 and background 255.
    // In otsu mode, if border/majority is dark, invert so light text becomes black on white.
    const isDarkBackground =
      mode === "bright-text" ||
      borderBright / Math.max(1, borderTotal) < 0.45 ||
      brightPixels / count < 0.45;

    const out = new Uint8ClampedArray(rgba.length);
    for (let i = 0; i < count; i++) {
      const isAbove = gray[i] > threshold;
      const val = isDarkBackground ? (isAbove ? 0 : 255) : isAbove ? 255 : 0;
      const idx = i * 4;
      out[idx] = val;
      out[idx + 1] = val;
      out[idx + 2] = val;
      out[idx + 3] = 255;
    }
    return out;
  }

  function normalizeTextKey(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "")
      .trim();
  }

  function collectScoredLinesFromPass(ocrData, passMeta) {
    const imgW = (passMeta && passMeta.width) || 1000;
    const imgH = (passMeta && passMeta.height) || 1000;
    const passWeight = (passMeta && passMeta.weight) || 1.0;
    const region = (passMeta && passMeta.region) || "full";

    const lines = [];
    if (ocrData && Array.isArray(ocrData.lines) && ocrData.lines.length > 0) {
      for (const item of ocrData.lines) {
        const conf = typeof item.confidence === "number" ? item.confidence : 80;
        const cleaned = cleanOcrLine(item.text);
        if (conf < 32 || isGarbageOrNoise(cleaned)) continue;

        const bbox = item.bbox || {};
        const x0 = typeof bbox.x0 === "number" ? bbox.x0 : 0;
        const x1 = typeof bbox.x1 === "number" ? bbox.x1 : imgW;
        const y0 = typeof bbox.y0 === "number" ? bbox.y0 : 0;
        const y1 = typeof bbox.y1 === "number" ? bbox.y1 : 28;

        const height = Math.max(1, y1 - y0);
        const width = Math.max(1, x1 - x0);
        const relHeight = height / imgH;
        const relY = y0 / imgH;
        const centerDist = Math.abs((x0 + x1) / 2 / imgW - 0.5);

        lines.push({
          text: cleaned,
          height,
          width,
          relHeight,
          relY,
          centerDist,
          conf,
          region,
          passWeight,
        });
      }
    } else {
      const plainText = typeof ocrData === "string" ? ocrData : (ocrData && ocrData.text) || "";
      plainText.split(/\r?\n/).forEach((line, idx) => {
        const cleaned = cleanOcrLine(line);
        if (!isGarbageOrNoise(cleaned)) {
          lines.push({
            text: cleaned,
            height: 28,
            width: imgW * 0.6,
            relHeight: 0.05,
            relY: Math.min(0.9, idx * 0.08),
            centerDist: 0.1,
            conf: 80,
            region,
            passWeight,
          });
        }
      });
    }

    if (lines.length === 0) return [];

    const maxRelH = Math.max(...lines.map((l) => l.relHeight), 0.01);
    return lines.map((line, index) => {
      const words = line.text.split(/\s+/).filter(Boolean);
      const heightScore = (line.relHeight / maxRelH) * 55;
      // Top 55% of poster gets strong priority; bottom edge gets penalized
      const posScore = line.relY <= 0.55 ? (1 - line.relY / 0.55) * 22 : -15;
      const centerScore = (1 - Math.min(1, line.centerDist * 2)) * 12;
      const confScore = ((line.conf - 30) / 70) * 14;
      const wordScore = words.length >= 2 && words.length <= 9 ? 14 : words.length === 1 ? 3 : 7;
      const promoPenalty =
        /(only|rs\.?|₹\s*\d+|\/\s*-|whatsapp|telegram|join|subscribe|order\s*now|download\s*now)/i.test(
          line.text
        )
          ? -30
          : 0;
      const regionBonus = line.region === "top-crop" ? 8 : 0;

      const score =
        (heightScore + posScore + centerScore + confScore + wordScore + promoPenalty + regionBonus) *
        line.passWeight;

      return {
        ...line,
        index,
        score,
      };
    });
  }

  /**
   * Combine multiple OCR pass outputs, rank headline candidates, and merge adjacent multi-line titles.
   */
  function extractPosterMetadataFromPasses(passes, fallbackFilename) {
    const allScored = [];
    const passMergedHeadlines = [];

    for (const pass of passes) {
      const scored = collectScoredLinesFromPass(pass.data, pass.meta);
      if (scored.length === 0) continue;
      allScored.push(...scored);

      // Build best single/2-line headline within this pass
      const sorted = [...scored].sort((a, b) => b.score - a.score);
      const top = sorted[0];
      let combined = top.text;

      // Check immediate neighbor lines in original reading order with similar font size
      const next = scored[top.index + 1];
      if (
        next &&
        next.height >= top.height * 0.7 &&
        next.height <= top.height * 1.4 &&
        (combined + " " + next.text).length <= 115 &&
        !/(only|rs\.?|₹\s*\d+|whatsapp|join)/i.test(next.text)
      ) {
        combined = combined + " " + next.text;
      }

      passMergedHeadlines.push({
        text: combined,
        score: top.score + (combined !== top.text ? 12 : 0),
        conf: top.conf,
      });
    }

    const candidates = [];
    const seenKeys = new Set();

    const pushCandidate = (text, score) => {
      const clean = cleanOcrLine(text).slice(0, 140);
      const key = normalizeTextKey(clean);
      if (!key || key.length < 3 || seenKeys.has(key)) return;
      seenKeys.add(key);
      candidates.push({ text: clean, score });
    };

    passMergedHeadlines
      .sort((a, b) => b.score - a.score)
      .forEach((item) => pushCandidate(item.text, item.score));

    allScored
      .sort((a, b) => b.score - a.score)
      .forEach((item) => pushCandidate(item.text, item.score - 2));

    if (candidates.length === 0) {
      const fallback = titleFromFilename(fallbackFilename);
      return {
        title: fallback,
        subtitle: "",
        candidates: fallback ? [fallback] : [],
        source: fallback ? "filename" : "none",
      };
    }

    const bestTitle = candidates[0].text;
    const secondary = candidates.find(
      (c) => !bestTitle.includes(c.text) && !c.text.includes(bestTitle) && c.text.length >= 6
    );

    return {
      title: bestTitle,
      subtitle: secondary ? secondary.text : "",
      candidates: candidates.slice(0, 4).map((c) => c.text),
      source: "ocr",
    };
  }

  /**
   * Backward-compatible wrapper for single-pass OCR data or raw text.
   */
  function extractPosterMetadata(ocrData, fallbackFilename) {
    return extractPosterMetadataFromPasses(
      [{ data: ocrData, meta: { width: 1000, height: 1000, region: "full", weight: 1 } }],
      fallbackFilename
    );
  }

  function createProcessedCanvas(img, cropRatioY, upscale, mode) {
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const cropH = Math.max(1, Math.round(srcH * cropRatioY));

    const maxTargetW = 1600;
    const scale = Math.min(upscale, maxTargetW / Math.max(1, srcW));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(cropH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, srcW, cropH, 0, 0, dstW, dstH);

    if (mode !== "raw") {
      const imageData = ctx.getImageData(0, 0, dstW, dstH);
      const processed = binarizePixels(imageData.data, dstW, dstH, mode);
      imageData.data.set(processed);
      ctx.putImageData(imageData, 0, 0);
    }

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

      // Pass 1: Top 62% headline zone with Otsu binarization + auto dark-bg inversion
      const topOtsuCanvas = createProcessedCanvas(img, 0.62, 1.5, "otsu");
      const pass1 = await worker.recognize(topOtsuCanvas);

      // Pass 2: Top 62% bright-text/gold-banner extraction (catches yellow/white text on colored banners)
      const topBrightCanvas = createProcessedCanvas(img, 0.62, 1.5, "bright-text");
      const pass2 = await worker.recognize(topBrightCanvas);

      // Pass 3: Full poster clean color/raw pass (catches titles placed lower or stylized)
      const fullRawCanvas = createProcessedCanvas(img, 1.0, 1.25, "raw");
      const pass3 = await worker.recognize(fullRawCanvas);

      const parsed = extractPosterMetadataFromPasses(
        [
          {
            data: pass1 && pass1.data,
            meta: { width: topOtsuCanvas.width, height: topOtsuCanvas.height, region: "top-crop", weight: 1.1 },
          },
          {
            data: pass2 && pass2.data,
            meta: { width: topBrightCanvas.width, height: topBrightCanvas.height, region: "top-crop", weight: 1.05 },
          },
          {
            data: pass3 && pass3.data,
            meta: { width: fullRawCanvas.width, height: fullRawCanvas.height, region: "full", weight: 0.95 },
          },
        ],
        filename
      );

      return {
        ...parsed,
        rawText: [
          pass1 && pass1.data && pass1.data.text,
          pass2 && pass2.data && pass2.data.text,
          pass3 && pass3.data && pass3.data.text,
        ]
          .filter(Boolean)
          .join("\n---\n"),
      };
    } catch (_err) {
      const fallback = titleFromFilename(filename);
      return {
        title: fallback,
        subtitle: "",
        candidates: fallback ? [fallback] : [],
        source: fallback ? "filename" : "error",
        rawText: "",
      };
    }
  }

  return {
    cleanOcrLine,
    isGarbageOrNoise,
    computeOtsuThreshold,
    binarizePixels,
    extractPosterMetadata,
    extractPosterMetadataFromPasses,
    titleFromFilename,
    runPosterOcr,
  };
});
