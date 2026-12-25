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
  const COVER_MAX_LINKS = 10;
  const EXTRA_PAGE_MAX_LINKS = 20;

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

  function ellipsizeText(ctx, text, maxWidth) {
    const str = String(text || "");
    if (ctx.measureText(str).width <= maxWidth) return str;
    let out = str;
    while (out.length > 4 && ctx.measureText(out + "...").width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out + "...";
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

  function toPdfRect(x, y, w, h) {
    const toPdfX = (cx) => (cx / CANVAS_WIDTH) * PDF_WIDTH;
    const toPdfY = (cy) => PDF_HEIGHT - (cy / CANVAS_HEIGHT) * PDF_HEIGHT;
    return [toPdfX(x), toPdfY(y + h), toPdfX(x + w), toPdfY(y)];
  }

  function buildFooterText(config, pageNumber, totalPages) {
    const brandName = (config.brandName || "").trim();
    const base = brandName
      ? "© " + brandName + " • सुरक्षित डाउनलोड"
      : "Google Drive सुरक्षित डाउनलोड • DriveLink PDF";
    return totalPages > 1 ? base + " • पेज " + pageNumber + " / " + totalPages : base;
  }

  function drawOptionalBottomLinks(ctx, theme, config, footerY, linkAnnotations) {
    const items = [];
    const storeUrl = (config.storeUrl || "").trim();
    const telegramUrl = (config.telegramUrl || "").trim();
    if (storeUrl) {
      items.push({ label: "Visit Store / वेबसाइट देखें", url: storeUrl });
    }
    if (telegramUrl) {
      items.push({ label: "Join Telegram / टेलीग्राम जुड़ें", url: telegramUrl });
    }
    if (items.length === 0) return;

    const btnH = 42;
    const gap = 22;
    const btnW = items.length === 1 ? 460 : 420;
    const totalW = items.length * btnW + (items.length - 1) * gap;
    let x = (CANVAS_WIDTH - totalW) / 2;
    const y = footerY - 68;

    for (const item of items) {
      drawRoundedRect(ctx, x, y, btnW, btnH, 21);
      ctx.fillStyle = theme.badgeBg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = theme.border;
      ctx.stroke();

      ctx.fillStyle = theme.badgeText;
      ctx.font = '700 20px "Noto Sans Devanagari", "Inter", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(ellipsizeText(ctx, item.label, btnW - 32), x + btnW / 2, y + btnH / 2 + 1);

      linkAnnotations.push({ rect: toPdfRect(x, y, btnW, btnH), uri: item.url });
      x += btnW + gap;
    }
  }

  function resolveLinks(config) {
    if (Array.isArray(config.links) && config.links.length > 0) {
      return config.links.map((item, idx) => ({
        label:
          (item.label || "").trim() ||
          (config.links.length === 1
            ? "Download Now / डाउनलोड करें"
            : "Download Link " + (idx + 1)),
        url: (item.url || "").trim() || "https://drive.google.com/file/d/your-link",
      }));
    }
    return [
      {
        label: (config.buttonLabel || "").trim() || "Download Now / डाउनलोड करें",
        url: (config.finalUrl || "").trim() || "https://drive.google.com/file/d/your-link",
      },
    ];
  }

  /**
   * Render the cover page onto a 1240x1754 canvas (or scaled preview canvas)
   * and return exact PDF-point rectangles for every clickable link annotation.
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
    const links = resolveLinks(config);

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

    // Top accent ribbon inside card
    ctx.save();
    drawRoundedRect(ctx, pad, pad, cardW, 24, 12);
    ctx.clip();
    const topBarGrad = ctx.createLinearGradient(pad, pad, pad + cardW, pad);
    topBarGrad.addColorStop(0, theme.buttonStart);
    topBarGrad.addColorStop(1, theme.buttonEnd);
    ctx.fillStyle = topBarGrad;
    ctx.fillRect(pad, pad, cardW, 24);
    ctx.restore();

    // Top badge
    const badgeW = 340;
    const badgeH = 54;
    const badgeX = (CANVAS_WIDTH - badgeW) / 2;
    const badgeY = 116;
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
    ctx.font = '800 56px "Noto Sans Devanagari", "Inter", sans-serif';
    const titleLines = wrapLines(ctx, title, textMaxW).slice(0, 4);
    let cursorY = 228;
    for (const line of titleLines) {
      ctx.fillText(line, CANVAS_WIDTH / 2, cursorY);
      cursorY += 72;
    }

    // Optional subtitle
    if (subtitle) {
      cursorY += 8;
      ctx.fillStyle = theme.subtitleColor;
      ctx.font = '500 28px "Noto Sans Devanagari", "Inter", sans-serif';
      const subLines = wrapLines(ctx, subtitle, textMaxW).slice(0, 3);
      for (const line of subLines) {
        ctx.fillText(line, CANVAS_WIDTH / 2, cursorY);
        cursorY += 42;
      }
    }

    const footerY = CANVAS_HEIGHT - 104;
    const linkAnnotations = [];
    const count = links.length;

    // Compute layout height needed for the bottom download section
    let linksBlockHeight;
    let useTwoCols = false;
    if (count === 1) {
      linksBlockHeight = 350;
    } else if (count <= 3) {
      linksBlockHeight = count * 140 + 40;
    } else {
      useTwoCols = true;
      const rows = Math.ceil(Math.min(count, 10) / 2);
      linksBlockHeight = rows * 138 + 40;
    }

    const hasBottomLinks =
      Boolean((config.storeUrl || "").trim()) || Boolean((config.telegramUrl || "").trim());
    const bottomReserve = hasBottomLinks ? 86 : 40;
    const bottomBlockStartY = Math.max(cursorY + 36, footerY - bottomReserve - linksBlockHeight);

    // Optional Poster image centered between title block and download block
    if (config.posterImage) {
      const img = config.posterImage;
      const boxTop = Math.max(cursorY + 24, 390);
      const boxBottom = bottomBlockStartY - 36;
      const availH = boxBottom - boxTop;
      if (availH >= 140) {
        const imgW = img.naturalWidth || img.width;
        const imgH = img.naturalHeight || img.height;
        if (imgW > 0 && imgH > 0) {
          const availW = cardW - 160;
          const ratio = Math.min(availW / imgW, availH / imgH);
          const drawW = imgW * ratio;
          const drawH = imgH * ratio;
          const drawX = (CANVAS_WIDTH - drawW) / 2;
          const drawY = boxTop + (availH - drawH) / 2;

          ctx.save();
          ctx.shadowColor = "rgba(15, 23, 42, 0.22)";
          ctx.shadowBlur = 32;
          ctx.shadowOffsetY = 14;
          drawRoundedRect(ctx, drawX, drawY, drawW, drawH, 24);
          ctx.fillStyle = theme.cardBg;
          ctx.fill();
          ctx.restore();

          ctx.save();
          drawRoundedRect(ctx, drawX, drawY, drawW, drawH, 24);
          ctx.clip();
          ctx.drawImage(img, drawX, drawY, drawW, drawH);
          ctx.restore();

          drawRoundedRect(ctx, drawX, drawY, drawW, drawH, 24);
          ctx.lineWidth = 3;
          ctx.strokeStyle = theme.border;
          ctx.stroke();
        }
      }
    } else if (count <= 3) {
      const midY = Math.max(cursorY + 90, (cursorY + bottomBlockStartY) / 2 - 35);
      ctx.strokeStyle = theme.border;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(CANVAS_WIDTH / 2 - 140, midY);
      ctx.lineTo(CANVAS_WIDTH / 2 + 140, midY);
      ctx.stroke();

      ctx.fillStyle = theme.subtitleColor;
      ctx.font = '600 30px "Noto Sans Devanagari", "Inter", sans-serif';
      ctx.fillText("नीचे दिए गए लिंक पर क्लिक करके फ़ाइल डाउनलोड करें", CANVAS_WIDTH / 2, midY + 64);
    }

    if (count === 1) {
      const item = links[0];
      const btnW = 760;
      const btnH = 122;
      const btnX = (CANVAS_WIDTH - btnW) / 2;
      const btnY = bottomBlockStartY;

      const btnGrad = ctx.createLinearGradient(btnX, btnY, btnX + btnW, btnY + btnH);
      btnGrad.addColorStop(0, theme.buttonStart);
      btnGrad.addColorStop(1, theme.buttonEnd);
      drawRoundedRect(ctx, btnX, btnY, btnW, btnH, 24);
      ctx.fillStyle = btnGrad;
      ctx.fill();

      ctx.fillStyle = theme.buttonText;
      ctx.font = '800 36px "Noto Sans Devanagari", "Inter", sans-serif';
      ctx.fillText(ellipsizeText(ctx, item.label, btnW - 64), CANVAS_WIDTH / 2, btnY + btnH / 2 + 2);
      linkAnnotations.push({ rect: toPdfRect(btnX, btnY, btnW, btnH), uri: item.url });

      const urlLabelY = btnY + btnH + 58;
      ctx.fillStyle = theme.footerColor;
      ctx.font = '600 24px "Inter", "Noto Sans Devanagari", sans-serif';
      ctx.fillText("Direct Download Link (Tap to Open):", CANVAS_WIDTH / 2, urlLabelY);

      ctx.fillStyle = theme.linkColor;
      ctx.font = '600 24px "Inter", monospace';
      const urlLines = wrapLines(ctx, item.url, textMaxW).slice(0, 3);
      const linkStartY = urlLabelY + 42;
      let linkY = linkStartY;
      for (const line of urlLines) {
        ctx.fillText(line, CANVAS_WIDTH / 2, linkY);
        linkY += 34;
      }
      const linkBoxTop = linkStartY - 22;
      const linkBoxH = Math.max(linkY - linkBoxTop, 42);
      linkAnnotations.push({
        rect: toPdfRect(pad + 60, linkBoxTop, CANVAS_WIDTH - (pad + 60) * 2, linkBoxH),
        uri: item.url,
      });
    } else if (!useTwoCols) {
      // 2-3 links: stacked full-width buttons with visible clickable URL below each
      const btnW = 820;
      const btnH = 82;
      const btnX = (CANVAS_WIDTH - btnW) / 2;
      let y = bottomBlockStartY;

      for (const item of links) {
        const btnGrad = ctx.createLinearGradient(btnX, y, btnX + btnW, y + btnH);
        btnGrad.addColorStop(0, theme.buttonStart);
        btnGrad.addColorStop(1, theme.buttonEnd);
        drawRoundedRect(ctx, btnX, y, btnW, btnH, 20);
        ctx.fillStyle = btnGrad;
        ctx.fill();

        ctx.fillStyle = theme.buttonText;
        ctx.font = '700 30px "Noto Sans Devanagari", "Inter", sans-serif';
        ctx.fillText(ellipsizeText(ctx, item.label, btnW - 56), CANVAS_WIDTH / 2, y + btnH / 2 + 1);

        ctx.fillStyle = theme.linkColor;
        ctx.font = '600 21px "Inter", monospace';
        const shortUrl = ellipsizeText(ctx, item.url, textMaxW);
        ctx.fillText(shortUrl, CANVAS_WIDTH / 2, y + btnH + 28);

        linkAnnotations.push({ rect: toPdfRect(btnX, y, btnW, btnH + 44), uri: item.url });
        y += 140;
      }
    } else {
      // 4+ links: clean 2-column grid (up to 10 links fit comfortably on Page 1)
      const visibleLinks = links.slice(0, 10);
      const colGap = 28;
      const innerW = cardW - 112;
      const colW = (innerW - colGap) / 2;
      const startX = pad + 56;
      const btnH = 78;
      const rowStep = 134;

      visibleLinks.forEach((item, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const x = startX + col * (colW + colGap);
        const y = bottomBlockStartY + row * rowStep;

        const btnGrad = ctx.createLinearGradient(x, y, x + colW, y + btnH);
        btnGrad.addColorStop(0, theme.buttonStart);
        btnGrad.addColorStop(1, theme.buttonEnd);
        drawRoundedRect(ctx, x, y, colW, btnH, 18);
        ctx.fillStyle = btnGrad;
        ctx.fill();

        ctx.fillStyle = theme.buttonText;
        ctx.font = '700 25px "Noto Sans Devanagari", "Inter", sans-serif';
        ctx.fillText(ellipsizeText(ctx, item.label, colW - 36), x + colW / 2, y + btnH / 2 + 1);

        ctx.fillStyle = theme.linkColor;
        ctx.font = '600 18px "Inter", monospace';
        ctx.fillText(ellipsizeText(ctx, item.url, colW - 12), x + colW / 2, y + btnH + 24);

        linkAnnotations.push({ rect: toPdfRect(x, y, colW, btnH + 38), uri: item.url });
      });
    }

    // Optional bottom Store / Telegram buttons
    drawOptionalBottomLinks(ctx, theme, config, footerY, linkAnnotations);

    // Footer tip
    ctx.fillStyle = theme.footerColor;
    ctx.font = '500 22px "Noto Sans Devanagari", "Inter", sans-serif';
    const totalPages =
      count > COVER_MAX_LINKS
        ? 1 + Math.ceil((count - COVER_MAX_LINKS) / EXTRA_PAGE_MAX_LINKS)
        : 1;
    ctx.fillText(buildFooterText(config, 1, totalPages), CANVAS_WIDTH / 2, footerY);

    ctx.restore();

    return {
      linkAnnotations,
      buttonRect: linkAnnotations[0] ? linkAnnotations[0].rect : [0, 0, 0, 0],
      linkRect: linkAnnotations[1] ? linkAnnotations[1].rect : [0, 0, 0, 0],
    };
  }

  /**
   * Render a continuation A4 page for links beyond the first 10 on Page 1.
   * Fits up to EXTRA_PAGE_MAX_LINKS (20) readable 2-column buttons per page.
   */
  function renderExtraLinksCanvas(canvas, config, pageLinks, meta) {
    const ctx = canvas.getContext("2d");
    const scaleX = canvas.width / CANVAS_WIDTH;
    const scaleY = canvas.height / CANVAS_HEIGHT;

    ctx.save();
    ctx.scale(scaleX, scaleY);

    const theme = THEMES[config.theme] || THEMES.saffron;
    const title = (config.title || "").trim() || "आपका ई-बुक / फ़ाइल टाइटल";
    const startNum = meta.startIndex + 1;
    const endNum = meta.startIndex + pageLinks.length;
    const pageNumber = meta.pageNumber;
    const totalPages = meta.totalPages;
    const totalLinks = meta.totalLinks;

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

    // Top accent ribbon inside card
    ctx.save();
    drawRoundedRect(ctx, pad, pad, cardW, 24, 12);
    ctx.clip();
    const topBarGrad = ctx.createLinearGradient(pad, pad, pad + cardW, pad);
    topBarGrad.addColorStop(0, theme.buttonStart);
    topBarGrad.addColorStop(1, theme.buttonEnd);
    ctx.fillStyle = topBarGrad;
    ctx.fillRect(pad, pad, cardW, 24);
    ctx.restore();

    // Header badge showing link range
    const badgeW = 420;
    const badgeH = 48;
    const badgeX = (CANVAS_WIDTH - badgeW) / 2;
    const badgeY = 112;
    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 24);
    ctx.fillStyle = theme.badgeBg;
    ctx.fill();
    ctx.fillStyle = theme.badgeText;
    ctx.font = '700 22px "Noto Sans Devanagari", "Inter", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      "LINKS " + startNum + "–" + endNum + " OF " + totalLinks,
      CANVAS_WIDTH / 2,
      badgeY + badgeH / 2 + 1
    );

    // Compact title
    ctx.fillStyle = theme.titleColor;
    ctx.font = '800 34px "Noto Sans Devanagari", "Inter", sans-serif';
    ctx.fillText(ellipsizeText(ctx, title, cardW - 120), CANVAS_WIDTH / 2, 198);

    // 2-column grid (up to 20 links per continuation page)
    const linkAnnotations = [];
    const colGap = 28;
    const innerW = cardW - 112;
    const colW = (innerW - colGap) / 2;
    const startX = pad + 56;
    const startY = 250;
    const btnH = 78;
    const rowStep = 134;

    pageLinks.forEach((item, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = startX + col * (colW + colGap);
      const y = startY + row * rowStep;

      const btnGrad = ctx.createLinearGradient(x, y, x + colW, y + btnH);
      btnGrad.addColorStop(0, theme.buttonStart);
      btnGrad.addColorStop(1, theme.buttonEnd);
      drawRoundedRect(ctx, x, y, colW, btnH, 18);
      ctx.fillStyle = btnGrad;
      ctx.fill();

      ctx.fillStyle = theme.buttonText;
      ctx.font = '700 25px "Noto Sans Devanagari", "Inter", sans-serif';
      ctx.fillText(ellipsizeText(ctx, item.label, colW - 36), x + colW / 2, y + btnH / 2 + 1);

      ctx.fillStyle = theme.linkColor;
      ctx.font = '600 18px "Inter", monospace';
      ctx.fillText(ellipsizeText(ctx, item.url, colW - 12), x + colW / 2, y + btnH + 24);

      linkAnnotations.push({ rect: toPdfRect(x, y, colW, btnH + 38), uri: item.url });
    });

    // Optional bottom Store / Telegram buttons
    const footerY = CANVAS_HEIGHT - 104;
    drawOptionalBottomLinks(ctx, theme, config, footerY, linkAnnotations);

    // Footer tip
    ctx.fillStyle = theme.footerColor;
    ctx.font = '500 22px "Noto Sans Devanagari", "Inter", sans-serif';
    ctx.fillText(
      buildFooterText(config, pageNumber, totalPages),
      CANVAS_WIDTH / 2,
      footerY
    );

    ctx.restore();

    return { linkAnnotations };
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
   * Build final PDF bytes using an offscreen PNG image
   * and attach clickable URI link annotations on Page 1.
   */
  async function buildPdfBytes(options) {
    const { PDFDocument } = getPdfLib();

    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle(options.title || "Digital Download");
    pdfDoc.setCreator("DriveLink PDF Generator");

    const pagesToBuild =
      Array.isArray(options.pages) && options.pages.length > 0
        ? options.pages
        : [
            {
              pngBytes: options.pngBytes,
              linkAnnotations: options.linkAnnotations,
              finalUrl: options.finalUrl,
              buttonRect: options.buttonRect,
              linkRect: options.linkRect,
            },
          ];

    for (const pageSpec of pagesToBuild) {
      const page = pdfDoc.addPage([PDF_WIDTH, PDF_HEIGHT]);
      const pngImage = await pdfDoc.embedPng(pageSpec.pngBytes);
      page.drawImage(pngImage, {
        x: 0,
        y: 0,
        width: PDF_WIDTH,
        height: PDF_HEIGHT,
      });

      if (Array.isArray(pageSpec.linkAnnotations) && pageSpec.linkAnnotations.length > 0) {
        for (const annot of pageSpec.linkAnnotations) {
          addUriLinkAnnotation(pdfDoc, page, annot.rect, annot.uri);
        }
      } else if (pageSpec.finalUrl) {
        if (pageSpec.buttonRect) {
          addUriLinkAnnotation(pdfDoc, page, pageSpec.buttonRect, pageSpec.finalUrl);
        }
        if (pageSpec.linkRect) {
          addUriLinkAnnotation(pdfDoc, page, pageSpec.linkRect, pageSpec.finalUrl);
        }
      }
    }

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
    COVER_MAX_LINKS,
    EXTRA_PAGE_MAX_LINKS,
    normalizeDriveUrl,
    renderCoverCanvas,
    renderExtraLinksCanvas,
    addUriLinkAnnotation,
    buildPdfBytes,
  };
});
