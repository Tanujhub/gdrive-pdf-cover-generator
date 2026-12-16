(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DrivePdfBuilder = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // A4 dimensions in PDF points (72 DPI) and high-DPI render canvas (150 DPI).
  const PDF_WIDTH = 595.28;
  const PDF_HEIGHT = 841.89;
  const CANVAS_WIDTH = 1240;
  const CANVAS_HEIGHT = 1754;

  const THEMES = {
    saffron: {
      bgTop: "#FFFDF7",
      bgBottom: "#FFF3D6",
      cardBg: "#FFFFFF",
      border: "#F59E0B",
      titleColor: "#1F1300",
      subtitleColor: "#5C4726",
      badgeBg: "#FEF3C7",
      badgeText: "#92400E",
      buttonStart: "#F59E0B",
      buttonEnd: "#D97706",
      buttonText: "#FFFFFF",
      linkColor: "#B45309",
      footerColor: "#78603A",
    },
    indigo: {
      bgTop: "#0F172A",
      bgBottom: "#1E1B4B",
      cardBg: "#172036",
      border: "#6366F1",
      titleColor: "#F8FAFC",
      subtitleColor: "#CBD5E1",
      badgeBg: "#312E81",
      badgeText: "#C7D2FE",
      buttonStart: "#6366F1",
      buttonEnd: "#4F46E5",
      buttonText: "#FFFFFF",
      linkColor: "#93C5FD",
      footerColor: "#94A3B8",
    },
    emerald: {
      bgTop: "#F4FBF8",
      bgBottom: "#E3F6EE",
      cardBg: "#FFFFFF",
      border: "#10B981",
      titleColor: "#064E3B",
      subtitleColor: "#375A4F",
      badgeBg: "#D1FAE5",
      badgeText: "#065F46",
      buttonStart: "#10B981",
      buttonEnd: "#059669",
      buttonText: "#FFFFFF",
      linkColor: "#047857",
      footerColor: "#4B6B60",
    },
    classic: {
      bgTop: "#FFFFFF",
      bgBottom: "#F8FAFC",
      cardBg: "#FFFFFF",
      border: "#CBD5E1",
      titleColor: "#0F172A",
      subtitleColor: "#475569",
      badgeBg: "#E2E8F0",
      badgeText: "#1E293B",
      buttonStart: "#0F172A",
      buttonEnd: "#1E293B",
      buttonText: "#FFFFFF",
      linkColor: "#2563EB",
      footerColor: "#64748B",
    },
  };

  /**
   * Validate and optionally convert Google Drive file links to direct-download URLs.
   * Folder links (/drive/folders/...) are preserved untouched.
   */
  function normalizeDriveUrl(rawUrl, directDownload) {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) {
      return "";
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_err) {
      throw new Error("कृपया एक मान्य URL दर्ज करें (जैसे https://drive.google.com/...)।");
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("केवल http:// या https:// लिंक मान्य हैं।");
    }

    if (!directDownload) {
      return parsed.toString();
    }

    const host = parsed.hostname.toLowerCase();
    if (host.includes("drive.google.com")) {
      // Leave folder URLs as-is since folders cannot use uc?export=download.
      if (parsed.pathname.includes("/folders/")) {
        return parsed.toString();
      }
      const fileMatch = parsed.pathname.match(/\/file\/d\/([^/]+)/);
      const idParam = parsed.searchParams.get("id");
      const fileId = (fileMatch && fileMatch[1]) || idParam;
      if (fileId) {
        return "https://drive.google.com/uc?export=download&id=" + encodeURIComponent(fileId);
      }
    }
    return parsed.toString();
  }

  function wrapLines(ctx, text, maxWidth) {
    const clean = String(text || "").trim();
    if (!clean) return [];
    const words = clean.split(/\s+/);
    const lines = [];
    let current = "";

    for (const word of words) {
      const candidate = current ? current + " " + word : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else if (!current) {
        // Hard-break long unbroken strings such as URLs.
        let chunk = "";
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  /**
   * Render the cover page onto a 1240x1754 canvas (or scaled preview canvas)
   * and return exact PDF-point rectangles for clickable link annotations.
   */
  function renderCoverCanvas(canvas, config) {
    const ctx = canvas.getContext("2d");
    const scaleX = canvas.width / CANVAS_WIDTH;
    const scaleY = canvas.height / CANVAS_HEIGHT;

    ctx.save();
    ctx.scale(scaleX, scaleY);

    const theme = THEMES[config.theme] || THEMES.saffron;
    const title = (config.title || "").trim() || "आपका ई-बुक / फ़ाइल टाइटल";
    const subtitle = (config.subtitle || "").trim();
    const buttonLabel = (config.buttonLabel || "").trim() || "Download Now / डाउनलोड करें";
    const displayUrl = (config.finalUrl || "").trim() || "https://drive.google.com/file/d/your-link";

    // Background gradient
    const bgGrad = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
    bgGrad.addColorStop(0, theme.bgTop);
    bgGrad.addColorStop(1, theme.bgBottom);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Outer frame card
    const pad = 64;
    const cardW = CANVAS_WIDTH - pad * 2;
    const cardH = CANVAS_HEIGHT - pad * 2;
    drawRoundedRect(ctx, pad, pad, cardW, cardH, 32);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = theme.border;
    ctx.stroke();

    // Top badge
    const badgeW = 340;
    const badgeH = 54;
    const badgeX = (CANVAS_WIDTH - badgeW) / 2;
    const badgeY = 112;
    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 27);
    ctx.fillStyle = theme.badgeBg;
    ctx.fill();
    ctx.fillStyle = theme.badgeText;
    ctx.font = '700 24px "Noto Sans Devanagari", "Inter", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("DIGITAL DOWNLOAD", CANVAS_WIDTH / 2, badgeY + badgeH / 2 + 1);

    // Title at top
    const textMaxW = cardW - 120;
    ctx.fillStyle = theme.titleColor;
    ctx.font = '800 58px "Noto Sans Devanagari", "Inter", sans-serif';
    const titleLines = wrapLines(ctx, title, textMaxW).slice(0, 4);
    let cursorY = 235;
    const titleLineHeight = 76;
    for (const line of titleLines) {
      ctx.fillText(line, CANVAS_WIDTH / 2, cursorY);
      cursorY += titleLineHeight;
    }

    // Optional subtitle
    if (subtitle) {
      cursorY += 10;
      ctx.fillStyle = theme.subtitleColor;
      ctx.font = '500 30px "Noto Sans Devanagari", "Inter", sans-serif';
      const subLines = wrapLines(ctx, subtitle, textMaxW).slice(0, 3);
      for (const line of subLines) {
        ctx.fillText(line, CANVAS_WIDTH / 2, cursorY);
        cursorY += 44;
      }
    }

    // Reserve bottom area for download button + clickable URL
    const bottomBlockStartY = 1230;

    // Optional Poster image centered between title block and download block
    if (config.posterImage) {
      const img = config.posterImage;
      const boxTop = Math.max(cursorY + 28, 420);
      const boxBottom = bottomBlockStartY - 44;
      const availH = Math.max(boxBottom - boxTop, 220);
      const availW = cardW - 160;
      const ratio = Math.min(availW / img.width, availH / img.height);
      const drawW = img.width * ratio;
      const drawH = img.height * ratio;
      const drawX = (CANVAS_WIDTH - drawW) / 2;
      const drawY = boxTop + (availH - drawH) / 2;

      ctx.save();
      drawRoundedRect(ctx, drawX, drawY, drawW, drawH, 22);
      ctx.clip();
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
      ctx.restore();

      drawRoundedRect(ctx, drawX, drawY, drawW, drawH, 22);
      ctx.lineWidth = 3;
      ctx.strokeStyle = theme.border;
      ctx.stroke();
    } else {
      // Decorative divider when no poster is supplied
      const midY = Math.max(cursorY + 120, 760);
      ctx.strokeStyle = theme.border;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(CANVAS_WIDTH / 2 - 140, midY);
      ctx.lineTo(CANVAS_WIDTH / 2 + 140, midY);
      ctx.stroke();

      ctx.fillStyle = theme.subtitleColor;
      ctx.font = '600 32px "Noto Sans Devanagari", "Inter", sans-serif';
      ctx.fillText("नीचे दिए गए लिंक पर क्लिक करके फ़ाइल डाउनलोड करें", CANVAS_WIDTH / 2, midY + 75);
    }

    // Download CTA Button
    const btnW = 760;
    const btnH = 124;
    const btnX = (CANVAS_WIDTH - btnW) / 2;
    const btnY = bottomBlockStartY;
    const btnGrad = ctx.createLinearGradient(btnX, btnY, btnX + btnW, btnY + btnH);
    btnGrad.addColorStop(0, theme.buttonStart);
    btnGrad.addColorStop(1, theme.buttonEnd);
    drawRoundedRect(ctx, btnX, btnY, btnW, btnH, 24);
    ctx.fillStyle = btnGrad;
    ctx.fill();

    ctx.fillStyle = theme.buttonText;
    ctx.font = '800 38px "Noto Sans Devanagari", "Inter", sans-serif';
    ctx.fillText(buttonLabel, CANVAS_WIDTH / 2, btnY + btnH / 2 + 2);

    // Clickable URL box below button
    const urlLabelY = btnY + btnH + 64;
    ctx.fillStyle = theme.footerColor;
    ctx.font = '600 24px "Inter", "Noto Sans Devanagari", sans-serif';
    ctx.fillText("Direct Download Link (Tap to Open):", CANVAS_WIDTH / 2, urlLabelY);

    ctx.fillStyle = theme.linkColor;
    ctx.font = '600 24px "Inter", monospace';
    const urlLines = wrapLines(ctx, displayUrl, textMaxW).slice(0, 3);
    const linkStartY = urlLabelY + 44;
    let linkY = linkStartY;
    for (const line of urlLines) {
      ctx.fillText(line, CANVAS_WIDTH / 2, linkY);
      linkY += 34;
    }

    // Footer tip
    ctx.fillStyle = theme.footerColor;
    ctx.font = '500 22px "Noto Sans Devanagari", "Inter", sans-serif';
    ctx.fillText("Google Drive सुरक्षित डाउनलोड • DriveLink PDF", CANVAS_WIDTH / 2, CANVAS_HEIGHT - 110);

    ctx.restore();

    // Map canvas coordinates to PDF point coordinates (origin at bottom-left in PDF).
    const toPdfX = (cx) => (cx / CANVAS_WIDTH) * PDF_WIDTH;
    const toPdfYFromTop = (cy) => PDF_HEIGHT - (cy / CANVAS_HEIGHT) * PDF_HEIGHT;

    const buttonRect = [
      toPdfX(btnX),
      toPdfYFromTop(btnY + btnH),
      toPdfX(btnX + btnW),
      toPdfYFromTop(btnY),
    ];

    const linkBoxTop = linkStartY - 22;
    const linkBoxBottom = Math.max(linkY - 6, linkStartY + 20);
    const linkRect = [
      toPdfX(pad + 60),
      toPdfYFromTop(linkBoxBottom),
      toPdfX(CANVAS_WIDTH - pad - 60),
      toPdfYFromTop(linkBoxTop),
    ];

    return { buttonRect, linkRect };
  }

  function getPdfLib() {
    const scope = typeof globalThis !== "undefined" ? globalThis : self;
    return scope.PDFLib || require("./vendor/pdf-lib.min.js");
  }

  function addUriLinkAnnotation(pdfDoc, page, rect, uri) {
    const { PDFName, PDFString } = getPdfLib();
    const linkAnnot = pdfDoc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: rect,
      Border: [0, 0, 0],
      A: {
        Type: "Action",
        S: "URI",
        URI: PDFString.of(uri),
      },
    });
    const linkRef = pdfDoc.context.register(linkAnnot);
    const annots = page.node.Annots();
    if (annots) {
      annots.push(linkRef);
    } else {
      page.node.set(PDFName.of("Annots"), pdfDoc.context.obj([linkRef]));
    }
  }

  /**
   * Build final PDF bytes using an offscreen PNG image (or provided pngBytes)
   * and attach clickable URI link annotations on Page 1.
   */
  async function buildPdfBytes(options) {
    const { PDFDocument } = getPdfLib();

    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle(options.title || "Digital Download");
    pdfDoc.setCreator("DriveLink PDF Generator");

    const page = pdfDoc.addPage([PDF_WIDTH, PDF_HEIGHT]);
    const pngImage = await pdfDoc.embedPng(options.pngBytes);
    page.drawImage(pngImage, {
      x: 0,
      y: 0,
      width: PDF_WIDTH,
      height: PDF_HEIGHT,
    });

    addUriLinkAnnotation(pdfDoc, page, options.buttonRect, options.finalUrl);
    addUriLinkAnnotation(pdfDoc, page, options.linkRect, options.finalUrl);

    // Optionally prepend Page 1 to an existing uploaded PDF.
    if (options.existingPdfBytes) {
      const existingDoc = await PDFDocument.load(options.existingPdfBytes);
      const copiedPages = await pdfDoc.copyPages(existingDoc, existingDoc.getPageIndices());
      for (const copied of copiedPages) {
        pdfDoc.addPage(copied);
      }
    }

    return pdfDoc.save({ useObjectStreams: false });
  }

  return {
    PDF_WIDTH,
    PDF_HEIGHT,
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    normalizeDriveUrl,
    renderCoverCanvas,
    addUriLinkAnnotation,
    buildPdfBytes,
  };
});
