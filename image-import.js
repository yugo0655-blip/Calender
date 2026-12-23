(() => {
  const dialog = document.getElementById("imageImportDialog");
  const importButton = document.getElementById("importImageButton");
  const closeButton = document.getElementById("closeImageImport");
  const cancelButton = document.getElementById("cancelImageImport");
  const fileInput = document.getElementById("scheduleImageInput");
  const chooseImageButton = document.getElementById("chooseScheduleImage");
  const replaceImageButton = document.getElementById("replaceScheduleImage");
  const dropZone = document.getElementById("imageDropZone");
  const previewArea = document.getElementById("imagePreviewArea");
  const imagePreview = document.getElementById("scheduleImagePreview");
  const rankInput = document.getElementById("scheduleRank");
  const rankFilterGroup = document.getElementById("rankFilterGroup");
  const progressArea = document.getElementById("ocrProgressArea");
  const status = document.getElementById("ocrStatus");
  const progress = document.getElementById("ocrProgress");
  const results = document.getElementById("importResults");
  const summary = document.getElementById("candidateSummary");
  const candidateList = document.getElementById("candidateList");
  const toggleAllButton = document.getElementById("toggleAllCandidates");
  const confirmButton = document.getElementById("confirmImageImport");
  const rawTextDetails = document.getElementById("ocrTextDetails");
  const rawText = document.getElementById("ocrRawText");

  const scriptUrl = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const slotTimes = {
    1: ["08:30", "10:30"],
    2: ["10:30", "12:30"],
    3: ["12:30", "14:30"],
    4: ["14:30", "16:30"]
  };
  let ocrLibraryPromise = null;
  let imageUrl = null;
  let recognizedCells = [];
  let recognizedEvents = [];
  let candidates = [];
  let rankFiltering = false;
  let candidateMode = "cells";
  let removedCandidates = new Set();
  let isProcessing = false;

  importButton.addEventListener("click", () => dialog.showModal());
  closeButton.addEventListener("click", () => dialog.close());
  cancelButton.addEventListener("click", () => dialog.close());
  chooseImageButton.addEventListener("click", () => fileInput.click());
  replaceImageButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    if (file) processImage(file);
  });
  rankInput.addEventListener("change", renderCandidates);
  toggleAllButton.addEventListener("click", () => {
    const shouldSelect = [...candidateList.querySelectorAll(".candidate-checkbox input")]
      .some((checkbox) => !checkbox.checked);
    candidateList.querySelectorAll(".candidate-checkbox input").forEach((checkbox) => {
      checkbox.checked = shouldSelect;
      checkbox.dispatchEvent(new Event("change"));
    });
    updateCandidateSummary();
  });
  confirmButton.addEventListener("click", addSelectedCandidates);

  dropZone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropZone.classList.add("dragover");
  });
  dropZone.addEventListener("dragleave", (event) => {
    if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove("dragover");
  });
  dropZone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropZone.classList.remove("dragover");
    const [file] = event.dataTransfer.files;
    if (file) processImage(file);
  });

  function normalizeDigits(value) {
    return value
      .replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
      .replace(/[／]/g, "/")
      .replace(/[：]/g, ":")
      .replace(/[－−–—〜～]/g, "-");
  }

  function dateMatches(value) {
    const expression = /(?:(20\d{2})\s*[年/.-]\s*)?(\d{1,2})\s*(?:\/|月|[.-]|[a-z])\s*(\d{1,2})\s*日?/gi;
    return [...normalizeDigits(value).matchAll(expression)]
      .map((match) => ({
        year: match[1] ? Number(match[1]) : null,
        month: Number(match[2]),
        day: Number(match[3])
      }))
      .filter((date) => date.month >= 1 && date.month <= 12 && date.day >= 1 && date.day <= 31);
  }

  function unionBox(items) {
    return {
      x0: Math.min(...items.map((item) => item.bbox.x0)),
      y0: Math.min(...items.map((item) => item.bbox.y0)),
      x1: Math.max(...items.map((item) => item.bbox.x1)),
      y1: Math.max(...items.map((item) => item.bbox.y1))
    };
  }

  function mergeWordsIntoLines(words) {
    const sorted = [...words].sort((a, b) => (a.bbox.y0 + a.bbox.y1) - (b.bbox.y0 + b.bbox.y1));
    const averageHeight = sorted.reduce((sum, word) => sum + word.bbox.y1 - word.bbox.y0, 0) / Math.max(sorted.length, 1);
    const tolerance = Math.max(8, averageHeight * 0.75);
    const groups = [];

    sorted.forEach((word) => {
      const centerY = (word.bbox.y0 + word.bbox.y1) / 2;
      let group = groups[groups.length - 1];
      if (!group || Math.abs(centerY - group.centerY) > tolerance) {
        group = { centerY, words: [] };
        groups.push(group);
      }
      group.words.push(word);
      group.centerY = group.words.reduce((sum, item) => sum + (item.bbox.y0 + item.bbox.y1) / 2, 0) / group.words.length;
    });

    return groups.map((group) => {
      const lineWords = group.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
      return {
        text: lineWords.map((word) => word.text).join(" "),
        words: lineWords,
        bbox: unionBox(lineWords)
      };
    });
  }

  function getOcrLines(data) {
    if (Array.isArray(data.lines) && data.lines.length > 0) {
      const words = Array.isArray(data.words) ? data.words : [];
      return data.lines.map((line) => {
        const lineWords = Array.isArray(line.words) && line.words.length > 0
          ? line.words
          : words.filter((word) =>
            word.bbox.y1 >= line.bbox.y0 && word.bbox.y0 <= line.bbox.y1
          );
        const sortedWords = [...lineWords].sort((a, b) => a.bbox.x0 - b.bbox.x0);
        return {
          text: line.text || sortedWords.map((word) => word.text).join(" "),
          words: sortedWords,
          bbox: line.bbox || unionBox(sortedWords)
        };
      });
    }
    return Array.isArray(data.words) ? mergeWordsIntoLines(data.words) : [];
  }

  function extractDatesAndText(lines) {
    const anchors = [];
    const bodyLines = [];

    lines.forEach((line) => {
      const words = line.words || [];
      const used = new Set();
      let foundAnchor = false;

      for (let index = 0; index < words.length; index++) {
        if (used.has(index)) continue;
        for (let length = Math.min(5, words.length - index); length >= 1; length--) {
          const segment = words.slice(index, index + length);
          const matches = dateMatches(segment.map((word) => word.text).join(""));
          if (matches.length !== 1) continue;
          anchors.push({ ...matches[0], bbox: unionBox(segment) });
          segment.forEach((_, offset) => used.add(index + offset));
          index += length - 1;
          foundAnchor = true;
          break;
        }
      }

      if (!foundAnchor) {
        const matches = dateMatches(line.text);
        if (matches.length === 1) {
          anchors.push({ ...matches[0], bbox: line.bbox });
          const remainingText = normalizeDigits(line.text)
            .replace(/(?:(?:20\d{2}\s*[年/.-]\s*)?\d{1,2}\s*(?:\/|月|[.-]|[a-z])\s*\d{1,2}\s*日?)/i, "")
            .trim();
          if (remainingText) bodyLines.push({ text: remainingText, bbox: line.bbox });
          return;
        }
      }

      const remainingWords = words.filter((_, index) => !used.has(index));
      if (remainingWords.length > 0) {
        remainingWords.forEach((word) => {
          bodyLines.push({ text: word.text, bbox: word.bbox });
        });
      } else if (!foundAnchor && words.length === 0 && line.text.trim()) {
        bodyLines.push({ text: line.text.trim(), bbox: line.bbox });
      }
    });

    return { anchors, bodyLines };
  }

  function timeMatches(value) {
    const normalized = normalizeDigits(value).replace(/(\d{1,2})[.．](\d{2})/g, "$1:$2");
    const expression = /(?<!\d)(\d{1,2}:\d{2})\s*(?:-|~|v)\s*(\d{1,2}:\d{2})(?!\d)/gi;
    return [...normalized.matchAll(expression)]
      .map((match) => ({
        startTime: normalizeClock(match[1]),
        endTime: normalizeClock(match[2]),
        index: match.index,
        length: match[0].length
      }))
      .filter((range) => range.startTime && range.endTime && range.endTime > range.startTime);
  }

  function normalizeClock(value) {
    const [hour, minute] = value.split(":").map(Number);
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) return "";
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }

  function extractTimeAnchors(lines) {
    const anchors = [];
    lines.forEach((line) => {
      const words = line.words || [];
      const used = new Set();
      let foundOnLine = false;

      for (let index = 0; index < words.length; index++) {
        if (used.has(index)) continue;
        for (let length = Math.min(5, words.length - index); length >= 1; length--) {
          const segment = words.slice(index, index + length);
          const matches = timeMatches(segment.map((word) => word.text).join(""));
          if (matches.length !== 1) continue;
          anchors.push({ ...matches[0], bbox: unionBox(segment) });
          segment.forEach((_, offset) => used.add(index + offset));
          index += length - 1;
          foundOnLine = true;
          break;
        }
      }

      if (foundOnLine) return;
      const matches = timeMatches(line.text);
      matches.forEach((match) => {
        const width = line.bbox.x1 - line.bbox.x0;
        const textLength = Math.max(line.text.length, 1);
        anchors.push({
          ...match,
          bbox: {
            x0: line.bbox.x0 + width * match.index / textLength,
            y0: line.bbox.y0,
            x1: line.bbox.x0 + width * (match.index + match.length) / textLength,
            y1: line.bbox.y1
          }
        });
      });
    });
    return anchors;
  }

  function assignDatesByOrder(anchors) {
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;
    anchors.forEach((anchor) => {
      let year = anchor.year || currentYear;
      if (!anchor.year && anchor.month < currentMonth - 6) year++;
      if (!anchor.year && anchor.month > currentMonth + 6) year--;
      anchor.date = `${year}-${String(anchor.month).padStart(2, "0")}-${String(anchor.day).padStart(2, "0")}`;
    });
  }

  function typicalGap(centers, fallback) {
    const gaps = centers.slice(1).map((center, index) => center - centers[index]).filter((gap) => gap > 0);
    if (gaps.length === 0) return fallback;
    gaps.sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)];
  }

  function hasRankIndicators(text) {
    return /[αβγ]/i.test(text) || /\babc\s*(?:a|b|g|y|v)\b/i.test(text);
  }

  function normalizeTitle(text) {
    return text.trim()
      .replace(/\s+/g, " ")
      .replace(/([ぁ-んァ-ヶ一-龯々ー])\s+([ぁ-んァ-ヶ一-龯々ー])/g, "$1$2");
  }

  function titleTextForLine(line) {
    const text = normalizeDigits(line.text)
      .replace(/(?:(?:20\d{2}\s*[年/.-]\s*)?\d{1,2}\s*(?:\/|月|[.-]|[a-z])\s*\d{1,2}\s*日?)/gi, "")
      .replace(/(\d{1,2}:\d{2})\s*(?:-|~|v)\s*(\d{1,2}:\d{2})/gi, "")
      .replace(/[®©●○◯◎◉|()[\]{}]/g, "")
      .trim();
    if (!/[ぁ-んァ-ヶ一-龯々ーA-Za-z]/.test(text) || /^[A-Za-z]$/.test(text)) return "";
    return normalizeTitle(text);
  }

  function buildExplicitCandidates(lines, imageWidth, imageHeight) {
    const { anchors } = extractDatesAndText(lines);
    const timeAnchors = extractTimeAnchors(lines);
    if (anchors.length === 0 || timeAnchors.length < anchors.length) return [];

    const orderedDates = [...anchors].sort((a, b) =>
      ((a.bbox.y0 + a.bbox.y1) - (b.bbox.y0 + b.bbox.y1)) ||
      a.bbox.x0 - b.bbox.x0
    );
    assignDatesByOrder(orderedDates);

    const dateColumns = clusterCoordinates(
      anchors.map((anchor) => (anchor.bbox.x0 + anchor.bbox.x1) / 2),
      Math.max(12, imageWidth * 0.015)
    );
    const timeColumns = clusterCoordinates(
      timeAnchors.map((anchor) => (anchor.bbox.x0 + anchor.bbox.x1) / 2),
      Math.max(16, imageWidth * 0.015)
    );
    const dateRows = clusterCoordinates(
      anchors.map((anchor) => (anchor.bbox.y0 + anchor.bbox.y1) / 2),
      Math.max(18, imageHeight * 0.018)
    );
    const horizontalScale = typicalGap(
      dateColumns,
      typicalGap(timeColumns, imageWidth * 0.2)
    );
    const verticalScale = typicalGap(dateRows, imageHeight * 0.15);
    const score = (a, b) =>
      Math.abs((a.bbox.x0 + a.bbox.x1 - b.bbox.x0 - b.bbox.x1) / 2) / horizontalScale +
      Math.abs((a.bbox.y0 + a.bbox.y1 - b.bbox.y0 - b.bbox.y1) / 2) / verticalScale;

    const events = timeAnchors.map((timeAnchor) => {
      const dateAnchor = anchors.reduce((best, anchor) =>
        score(timeAnchor, anchor) < score(timeAnchor, best) ? anchor : best
      , anchors[0]);
      return {
        date: dateAnchor.date,
        startTime: timeAnchor.startTime,
        endTime: timeAnchor.endTime,
        title: "",
        rankText: "",
        snippet: "",
        bbox: timeAnchor.bbox
      };
    });

    lines.forEach((line) => {
      const title = titleTextForLine(line);
      if (!title) return;
      const titleBox = line.bbox;
      const nearest = events.reduce((best, candidate) =>
        score({ bbox: titleBox }, candidate) < score({ bbox: titleBox }, best) ? candidate : best
      , events[0]);
      const verticalDistance = Math.abs(
        (titleBox.y0 + titleBox.y1 - nearest.bbox.y0 - nearest.bbox.y1) / 2
      );
      if (verticalDistance > verticalScale * 0.55 || score({ bbox: titleBox }, nearest) > 1.25) return;
      nearest.title = [nearest.title, title].filter(Boolean).join(" ");
      nearest.snippet = [nearest.snippet, title].filter(Boolean).join(" / ");
      nearest.rankText = `${nearest.rankText} ${title}`;
    });

    return events.map((event) => ({
      ...event,
      title: normalizeTitle(event.title) || "予定",
      snippet: event.snippet || `${event.startTime}–${event.endTime}`
    }));
  }

  function clusterCoordinates(values, tolerance) {
    const clusters = [];
    [...values].sort((a, b) => a - b).forEach((value) => {
      const cluster = clusters[clusters.length - 1];
      if (!cluster || value - cluster.values[cluster.values.length - 1] > tolerance) {
        clusters.push({ values: [value] });
      } else {
        cluster.values.push(value);
      }
    });
    return clusters.map((cluster) =>
      cluster.values.reduce((sum, value) => sum + value, 0) / cluster.values.length
    );
  }

  function nearestIndex(value, centers) {
    return centers.reduce((best, center, index) =>
      Math.abs(center - value) < Math.abs(centers[best] - value) ? index : best
    , 0);
  }

  function columnForText(value, columnStarts, tolerance) {
    let column = 0;
    columnStarts.forEach((start, index) => {
      if (start <= value + tolerance) column = index;
    });
    return column;
  }

  function buildCells(lines, imageWidth, imageHeight) {
    const { anchors, bodyLines } = extractDatesAndText(lines);
    if (anchors.length === 0) return [];

    const columnCenters = clusterCoordinates(
      anchors.map((anchor) => anchor.bbox.x0),
      Math.max(10, imageWidth * 0.035)
    );
    while (columnCenters.length > 7) {
      let closest = 0;
      for (let index = 1; index < columnCenters.length - 1; index++) {
        if (columnCenters[index + 1] - columnCenters[index] < columnCenters[closest + 1] - columnCenters[closest]) {
          closest = index;
        }
      }
      const merged = (columnCenters[closest] + columnCenters[closest + 1]) / 2;
      columnCenters.splice(closest, 2, merged);
    }
    const rowCenters = clusterCoordinates(
      anchors.map((anchor) => anchor.bbox.y0),
      Math.max(12, imageHeight * 0.025)
    );

    anchors.forEach((anchor) => {
      anchor.column = nearestIndex(anchor.bbox.x0, columnCenters);
      anchor.row = nearestIndex(anchor.bbox.y0, rowCenters);
    });

    const orderedAnchors = [...anchors].sort((a, b) => a.row - b.row || a.column - b.column);
    assignDatesByOrder(orderedAnchors);

    const cells = new Map();
    orderedAnchors.forEach((anchor) => {
      const key = `${anchor.row}:${anchor.column}`;
      if (!cells.has(key)) cells.set(key, { ...anchor, lines: [] });
    });

    bodyLines.forEach((line) => {
      const centerY = (line.bbox.y0 + line.bbox.y1) / 2;
      let row = -1;
      rowCenters.forEach((center, index) => {
        if (center <= centerY + 3) row = index;
      });
      if (row < 0) return;
      const column = columnForText(line.bbox.x0, columnCenters, Math.max(6, imageWidth * 0.01));
      const cell = cells.get(`${row}:${column}`);
      if (cell) cell.lines.push(line);
    });

    return [...cells.values()].sort((a, b) => a.row - b.row || a.column - b.column);
  }

  function timeRangesForCell(lines) {
    const text = normalizeDigits(lines.map((line) => line.text).join(" "));
    const explicitRanges = [...text.matchAll(/(\d{1,2}:\d{2})\s*[-~]\s*(\d{1,2}:\d{2})/g)]
      .map((match) => ({ startTime: match[1], endTime: match[2] }));
    if (explicitRanges.length > 0) return explicitRanges;

    const circled = [...text.matchAll(/[①②③④]/g)].map((match) => Number(match[0].codePointAt(0) - "①".codePointAt(0) + 1));
    let slotNumbers = circled;
    if (slotNumbers.length === 0) {
      const orderedLines = [...lines].sort((a, b) => a.bbox.y0 - b.bbox.y0);
      for (const line of orderedLines) {
        const normalizedLine = normalizeDigits(line.text).trim().toLowerCase();
        const digits = normalizedLine.replace(/[^\d]/g, "");
        if (/^[1-4]{1,4}$/.test(digits)) {
          slotNumbers.push(...digits.split("").map(Number));
          continue;
        }
        if (/^(?:i|l|け)$/.test(normalizedLine)) {
          slotNumbers.push(4);
          continue;
        }
        if (slotNumbers.length > 0) break;
      }
    }

    const ranges = [...new Set(slotNumbers)]
      .filter((number) => slotTimes[number])
      .map((number) => ({ startTime: slotTimes[number][0], endTime: slotTimes[number][1] }))
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    return ranges.reduce((merged, range) => {
      const previous = merged[merged.length - 1];
      if (previous && previous.endTime === range.startTime) {
        previous.endTime = range.endTime;
      } else {
        merged.push({ ...range });
      }
      return merged;
    }, []);
  }

  function matchesRank(text, rank) {
    const normalized = normalizeDigits(text).toLowerCase();
    if (normalized.includes(rank.toLowerCase())) return true;
    const compact = normalized.replace(/\s/g, "");
    if (rank === "α") return /abc.*(?:a|α)/i.test(compact);
    if (rank === "β") return /abc.*(?:b|β|8)/i.test(compact);
    return /abc.*(?:y|v|γ)/i.test(compact);
  }

  function eventTitle(text, rank) {
    const compact = text.replace(/\s/g, "");
    if (/予備日|備日/.test(compact)) return `部内戦予備日（${rank}）`;
    if (/部内戦/.test(compact)) return `部内戦（${rank}）`;
    if (/試/.test(compact)) return `部活 ${rank}（試合会場）`;
    return `部活 ${rank}`;
  }

  function buildCandidates(cells, rank, filterByRank) {
    return cells.flatMap((cell) => {
      const text = cell.lines
        .sort((a, b) => a.bbox.y0 - b.bbox.y0)
        .map((line) => line.text)
        .join(" ");
      const ranges = timeRangesForCell(cell.lines);
      if (!cell.date || ranges.length === 0) return [];
      const isRankMatch = !filterByRank || matchesRank(text, rank);
      const title = eventTitle(text, rank);
      const snippet = text.trim().replace(/\s+/g, " ").slice(0, 100);
      return ranges.map((range) => ({
        ...range,
        date: cell.date,
        title,
        isRankMatch,
        snippet,
        rankText: text
      }));
    });
  }

  async function refineAmbiguousTimeMarkers(cells, worker, imageCanvas) {
    const markers = cells.flatMap((cell) =>
      cell.lines.filter((line) => normalizeDigits(line.text).trim() === "1")
        .map((line) => line)
    );
    if (markers.length === 0) return;

    await worker.setParameters({
      tessedit_pageseg_mode: "10",
      tessedit_char_whitelist: "1234"
    });

    for (const marker of markers) {
      const left = Math.max(0, marker.bbox.x0 - 15);
      const top = Math.max(0, marker.bbox.y0 - 18);
      const width = Math.min(35, imageCanvas.width - left);
      const height = Math.min(42, imageCanvas.height - top);
      const crop = document.createElement("canvas");
      crop.width = width * 6;
      crop.height = height * 6;
      crop.getContext("2d").drawImage(
        imageCanvas,
        left,
        top,
        width,
        height,
        0,
        0,
        crop.width,
        crop.height
      );
      const result = await worker.recognize(crop);
      if (result.data.text.trim() === "4") marker.text = "4";
    }
  }

  function loadTesseract() {
    if (window.Tesseract?.createWorker) return Promise.resolve(window.Tesseract);
    if (!ocrLibraryPromise) {
      ocrLibraryPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = scriptUrl;
        script.async = true;
        script.onload = () => {
          if (window.Tesseract?.createWorker) {
            resolve(window.Tesseract);
          } else {
            reject(new Error("OCRエンジンを初期化できませんでした。"));
          }
        };
        script.onerror = () => {
          script.remove();
          ocrLibraryPromise = null;
          reject(new Error("OCRエンジンを読み込めません。インターネット接続を確認して、もう一度お試しください。"));
        };
        document.head.appendChild(script);
      });
    }
    return ocrLibraryPromise;
  }

  function setStatus(message, percent = 0) {
    status.textContent = message;
    progress.value = percent;
  }

  function prepareFullOcrImage(image) {
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth * scale;
    canvas.height = image.naturalHeight * scale;
    const context = canvas.getContext("2d");
    context.filter = "grayscale(1) contrast(1.2)";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function prepareRightCropOcrImage(image) {
    const cropX = Math.floor(image.naturalWidth * 0.47);
    const cropWidth = image.naturalWidth - cropX;
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = cropWidth * scale;
    canvas.height = image.naturalHeight * scale;
    const context = canvas.getContext("2d");
    context.filter = "grayscale(1) contrast(1.35)";
    context.drawImage(
      image,
      cropX,
      0,
      cropWidth,
      image.naturalHeight,
      0,
      0,
      canvas.width,
      canvas.height
    );
    return canvas;
  }

  async function processImage(file) {
    if (!file.type.startsWith("image/")) {
      setStatus("画像ファイルを選択してください。");
      progressArea.hidden = false;
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setStatus("画像は20MB以下のファイルを選択してください。");
      progressArea.hidden = false;
      return;
    }
    if (isProcessing) return;

    isProcessing = true;
    confirmButton.disabled = true;
    recognizedCells = [];
    recognizedEvents = [];
    candidates = [];
    candidateMode = "cells";
    rankFiltering = false;
    removedCandidates.clear();
    candidateList.replaceChildren();
    results.hidden = true;
    rawTextDetails.hidden = true;
    rawText.textContent = "";
    progressArea.hidden = false;
    progress.value = 0;
    previewArea.hidden = false;
    dropZone.hidden = true;

    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = URL.createObjectURL(file);
    imagePreview.src = imageUrl;
    try {
      await imagePreview.decode();
    } catch {
      setStatus("この画像を開けません。JPG・PNG・WebP形式でお試しください。", 0);
      isProcessing = false;
      updateCandidateSummary();
      return;
    }

    let worker;
    try {
      const Tesseract = await loadTesseract();
      setStatus("OCRエンジンを準備しています…", 0);
      worker = await Tesseract.createWorker("jpn+eng", 1, {
        logger: (message) => {
          const percent = Math.round((message.progress || 0) * 100);
          if (message.status) setStatus(`読み取り中: ${message.status}`, percent);
        }
      });
      const fullImage = prepareFullOcrImage(imagePreview);
      await worker.setParameters({ tessedit_pageseg_mode: "11" });
      let result = await worker.recognize(fullImage);
      let lines = getOcrLines(result.data);
      rawText.textContent = result.data.text || lines.map((line) => line.text).join("\n");
      const fullImageLines = lines;
      const fullImageText = rawText.textContent;
      rankFiltering = hasRankIndicators(rawText.textContent);
      rankFilterGroup.hidden = !rankFiltering;
      previewArea.classList.toggle("no-rank-filter", !rankFiltering);
      recognizedEvents = buildExplicitCandidates(lines, fullImage.width, fullImage.height);
      candidateMode = recognizedEvents.length > 0 ? "explicit" : "cells";

      const fullImageCells = buildCells(
        lines,
        imagePreview.naturalWidth || 1000,
        imagePreview.naturalHeight || 700
      );
      const fullImageCandidates = buildCandidates(fullImageCells, rankInput.value, rankFiltering);
      if (candidateMode === "cells") {
        recognizedCells = fullImageCells;
        candidates = buildCandidates(recognizedCells, rankInput.value, rankFiltering);
        const hasUsefulFullCandidates = rankFiltering
          ? candidates.some((candidate) => candidate.isRankMatch)
          : candidates.length > 0;

        if (rankFiltering || !hasUsefulFullCandidates) {
          setStatus("表の範囲を変えて、もう一度読み取っています…", 0);
          const croppedImage = prepareRightCropOcrImage(imagePreview);
          await worker.setParameters({ tessedit_pageseg_mode: "6" });
          result = await worker.recognize(croppedImage);
          lines = getOcrLines(result.data);
          rawText.textContent = result.data.text || lines.map((line) => line.text).join("\n") || rawText.textContent;
          const croppedRankFiltering = rankFiltering || hasRankIndicators(rawText.textContent);
          const croppedCells = buildCells(
            lines,
            imagePreview.naturalWidth || 1000,
            imagePreview.naturalHeight || 700
          );
          const croppedCandidates = buildCandidates(croppedCells, rankInput.value, croppedRankFiltering);
          if (croppedCandidates.length > 0) {
            recognizedCells = croppedCells;
            candidates = croppedCandidates;
            rankFiltering = croppedRankFiltering;
            rankFilterGroup.hidden = !rankFiltering;
            previewArea.classList.toggle("no-rank-filter", !rankFiltering);
            if (rankFiltering) {
              await refineAmbiguousTimeMarkers(recognizedCells, worker, croppedImage);
              candidates = buildCandidates(recognizedCells, rankInput.value, true);
            }
          } else if (fullImageCandidates.length > 0) {
            rawText.textContent = fullImageText;
            recognizedCells = buildCells(fullImageLines, imagePreview.naturalWidth || 1000, imagePreview.naturalHeight || 700);
            candidates = buildCandidates(recognizedCells, rankInput.value, rankFiltering);
          }
        }
      }

      if (candidateMode === "explicit") {
        candidates = recognizedEvents.map((event) => ({
          ...event,
          isRankMatch: !rankFiltering || matchesRank(event.rankText, rankInput.value)
        }));
      }
      rawTextDetails.hidden = !rawText.textContent;
      renderCandidates();
      if (candidates.length === 0) {
        setStatus("時間枠のある予定候補を見つけられませんでした。読み取り結果を確認してください。", 100);
        rawTextDetails.hidden = !rawText.textContent;
      } else {
        setStatus(`${candidates.length}件の候補を読み取りました。内容を確認してください。`, 100);
      }
    } catch (error) {
      console.error(error);
      setStatus(error instanceof Error ? error.message : "画像を読み取れませんでした。", 0);
      results.hidden = true;
    } finally {
      if (worker) await worker.terminate();
      isProcessing = false;
      updateCandidateSummary();
    }
  }

  function renderCandidates() {
    const sourceCandidates = candidateMode === "explicit"
      ? recognizedEvents.map((event) => ({
        ...event,
        isRankMatch: !rankFiltering || matchesRank(event.rankText, rankInput.value)
      }))
      : buildCandidates(recognizedCells, rankInput.value, rankFiltering);
    candidates = sourceCandidates.filter((candidate) => !removedCandidates.has(candidateKey(candidate)));
    candidateList.replaceChildren();
    results.hidden = false;

    candidates.forEach((candidate, index) => {
      const row = document.createElement("div");
      row.className = `import-candidate${candidate.isRankMatch ? " included" : ""}`;
      row.dataset.index = String(index);

      const checkboxLabel = document.createElement("label");
      checkboxLabel.className = "candidate-checkbox";
      checkboxLabel.setAttribute("aria-label", "この予定を追加");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = candidate.isRankMatch;
      checkbox.addEventListener("change", () => {
        row.classList.toggle("included", checkbox.checked);
        updateCandidateSummary();
      });
      checkboxLabel.appendChild(checkbox);
      row.appendChild(checkboxLabel);

      const dateField = createCandidateField("日付", "date", candidate.date, "candidate-date");
      const titleField = createCandidateField("タイトル", "text", candidate.title, "candidate-title");
      const startField = createCandidateField("開始", "time", candidate.startTime, "candidate-start");
      const endField = createCandidateField("終了", "time", candidate.endTime, "candidate-end");
      row.append(dateField, titleField, startField, endField);

      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "remove-candidate";
      removeButton.textContent = "×";
      removeButton.setAttribute("aria-label", "この候補を削除");
      removeButton.addEventListener("click", () => {
        removedCandidates.add(candidateKey(candidate));
        renderCandidates();
      });
      row.appendChild(removeButton);

      const rankStatus = document.createElement("span");
      rankStatus.className = "candidate-rank-status";
      rankStatus.textContent = rankFiltering
        ? `${candidate.isRankMatch ? `${rankInput.value}ランクを検出` : `${rankInput.value}ランク未検出（必要なら選択できます）`} ・ 読取: ${candidate.snippet || "文字を読み取れませんでした"}`
        : `読取: ${candidate.snippet || "文字を読み取れませんでした"}`;
      row.appendChild(rankStatus);
      candidateList.appendChild(row);
    });

    updateCandidateSummary();
  }

  function createCandidateField(labelText, type, value, className) {
    const label = document.createElement("label");
    label.className = `candidate-field ${className}`;
    label.append(document.createTextNode(labelText));
    const input = document.createElement("input");
    input.type = type;
    input.value = value || "";
    input.required = true;
    label.appendChild(input);
    return label;
  }

  function candidateKey(candidate) {
    return `${candidate.date}|${candidate.startTime}|${candidate.endTime}|${candidate.snippet}`;
  }

  function updateCandidateSummary() {
    const checkboxes = [...candidateList.querySelectorAll(".candidate-checkbox input")];
    const selectedCount = checkboxes.filter((checkbox) => checkbox.checked).length;
    summary.textContent = candidates.length === 0
      ? "予定候補がありません。"
      : `${candidates.length}件中${selectedCount}件を追加予定です。${rankFiltering ? "ランク判定が違う場合はチェックを調整してください。" : "追加する予定にチェックを入れてください。"}`;
    toggleAllButton.textContent = selectedCount === checkboxes.length && checkboxes.length > 0
      ? "選択をすべて解除"
      : "すべて選択";
    confirmButton.disabled = isProcessing || selectedCount === 0;
  }

  function addSelectedCandidates() {
    const selectedRows = [...candidateList.querySelectorAll(".import-candidate")]
      .filter((row) => row.querySelector(".candidate-checkbox input").checked);
    const selected = [];

    for (const row of selectedRows) {
      const date = row.querySelector(".candidate-date input");
      const title = row.querySelector(".candidate-title input");
      const startTime = row.querySelector(".candidate-start input");
      const endTime = row.querySelector(".candidate-end input");
      if (!date.value || !title.value.trim() || !startTime.value || !endTime.value) {
        window.alert("選択した予定の日付・タイトル・開始時刻・終了時刻を入力してください。");
        return;
      }
      if (endTime.value <= startTime.value) {
        endTime.setCustomValidity("終了時刻は開始時刻より後にしてください");
        endTime.reportValidity();
        endTime.setCustomValidity("");
        return;
      }
      selected.push({
        date: date.value,
        title: title.value.trim(),
        startTime: startTime.value,
        endTime: endTime.value
      });
    }

    if (selected.length === 0) return;
    window.dispatchEvent(new CustomEvent("calendar:import-events", { detail: selected }));
    dialog.close();
  }

  rankInput.addEventListener("change", () => {
    if (recognizedCells.length > 0 || recognizedEvents.length > 0) {
      status.textContent = `${rankInput.value}ランクとして予定候補を再判定しました。`;
    }
  });
})();
