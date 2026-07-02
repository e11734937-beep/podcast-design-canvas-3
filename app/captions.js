// app/captions.js — imported transcript captions (WebVTT) scheduled over the
// composed preview. Pure, DOM-free model: captions live ON THE EPISODE (not on
// a preset or the preview), so switching Split/Stack/Spotlight or applying a
// saved template keeps every cue attached and rendered over the new layout. The
// preview draws the active cue straight onto the stage canvas each frame, and
// because export records that same canvas, the caption is burned into the
// exported video at the same times. The creator supplies the caption file
// (a real .vtt upload) — this step imports captions, it does not transcribe.
// Classic script — exposed on window.PDC.captions.
(function () {
  const PDC = (window.PDC = window.PDC || {});

  function ensureCaptions(episode) {
    if (!episode.captions) episode.captions = [];
    return episode.captions;
  }

  // Parse a WebVTT timestamp ("HH:MM:SS.mmm" or "MM:SS.mmm", millis optional)
  // into a finite non-negative number of seconds, or NaN when it is not a
  // WebVTT timestamp. Hours are optional per the WebVTT grammar.
  function parseTimestamp(raw) {
    const s = String(raw == null ? "" : raw).trim();
    const m = s.match(/^(?:(\d+):)?([0-5]?\d):([0-5]?\d)(?:[.,](\d{1,3}))?$/);
    if (!m) return NaN;
    const hours = m[1] ? Number(m[1]) : 0;
    const minutes = Number(m[2]);
    const seconds = Number(m[3]);
    const millis = m[4] ? Number((m[4] + "000").slice(0, 3)) : 0;
    return hours * 3600 + minutes * 60 + seconds + millis / 1000;
  }

  // Seconds -> "M:SS" (used by the caption count/status and any list readout).
  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ":" + String(s).padStart(2, "0");
  }

  // Parse a WebVTT document into an ordered list of cues. Tolerant of the
  // common shapes a real caption file takes: an optional "WEBVTT" header, cue
  // identifier lines, NOTE/STYLE/REGION blocks (ignored), CRLF or LF endings, a
  // BOM, and cue settings trailing the end timestamp (ignored). Returns
  // { ok, error, cues:[{ start, end, text }] } sorted by start time; ok is
  // false with a creator-readable error when no usable cue is found.
  function parseVtt(text) {
    const raw = String(text == null ? "" : text).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    if (!raw.trim()) return { ok: false, error: "The caption file is empty.", cues: [] };

    const lines = raw.split("\n");
    // Skip a leading WEBVTT header line if present (it may carry trailing text).
    let i = 0;
    if (/^WEBVTT(\s|$)/.test(lines[0] || "")) {
      i = 1;
      while (i < lines.length && lines[i].trim() !== "") i++; // rest of the header block
    }

    const cues = [];
    for (; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === "") continue;
      // Skip metadata blocks (NOTE comments, STYLE, REGION) to their blank line.
      if (/^(NOTE|STYLE|REGION)(\s|$)/.test(line)) {
        while (i < lines.length && lines[i].trim() !== "") i++;
        continue;
      }
      // A cue may open with an identifier line, then the timing line. Find the
      // timing line (the one carrying "-->") within this block.
      let timingLine = line;
      if (line.indexOf("-->") === -1) {
        const next = lines[i + 1];
        if (next && next.indexOf("-->") !== -1) {
          i++;
          timingLine = next;
        } else {
          // Not a cue block; skip to the next blank line.
          while (i < lines.length && lines[i].trim() !== "") i++;
          continue;
        }
      }
      const arrow = timingLine.split("-->");
      if (arrow.length < 2) {
        while (i < lines.length && lines[i].trim() !== "") i++;
        continue;
      }
      const start = parseTimestamp(arrow[0]);
      // The end side may be followed by cue settings ("... line:90% align:middle").
      const end = parseTimestamp(arrow[1].trim().split(/\s+/)[0]);

      const textLines = [];
      i++;
      for (; i < lines.length && lines[i].trim() !== ""; i++) textLines.push(lines[i]);
      const cueText = textLines.join("\n").trim();

      if (Number.isFinite(start) && Number.isFinite(end) && end > start && cueText) {
        cues.push({ start, end, text: cueText });
      }
    }

    if (!cues.length) {
      return { ok: false, error: "No caption cues were found in the file (expected WebVTT).", cues: [] };
    }
    cues.sort((a, b) => a.start - b.start || a.end - b.end);
    return { ok: true, error: "", cues };
  }

  // Replace the episode's caption track with a parsed cue list (copied so the
  // episode owns its own cues). Non-array input clears the track.
  function setCaptions(episode, cues) {
    const list = ensureCaptions(episode);
    list.length = 0;
    if (Array.isArray(cues)) {
      cues.forEach((c) => {
        const start = Number(c.start);
        const end = Number(c.end);
        const text = String(c.text == null ? "" : c.text).trim();
        if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) {
          list.push({ start, end, text });
        }
      });
    }
    list.sort((a, b) => a.start - b.start || a.end - b.end);
    return list.slice();
  }

  // Convenience: parse a WebVTT document and load it onto the episode in one
  // step. Returns { ok, error, count }. On failure the existing track is left
  // untouched so a bad upload never wipes good captions.
  function loadVtt(episode, text) {
    const parsed = parseVtt(text);
    if (!parsed.ok) return { ok: false, error: parsed.error, count: 0 };
    setCaptions(episode, parsed.cues);
    return { ok: true, error: "", count: parsed.cues.length };
  }

  function clearCaptions(episode) {
    ensureCaptions(episode).length = 0;
    return episode;
  }

  function hasCaptions(episode) {
    return ensureCaptions(episode).length > 0;
  }

  // Copy of the episode's cues, ordered by start time (stable for any readout).
  function listCaptions(episode) {
    return ensureCaptions(episode).slice().sort((a, b) => a.start - b.start || a.end - b.end);
  }

  // Cues scheduled over time t (seconds): start inclusive, end exclusive — a
  // 0:00–0:03 cue is visible at exactly 0.0 and gone at exactly 3.0.
  function activeCaptions(episode, tSeconds) {
    const t = Number(tSeconds);
    if (!Number.isFinite(t)) return [];
    return listCaptions(episode).filter((c) => t >= c.start && t < c.end);
  }

  // The caption text to display at time t: the active cues' text joined with a
  // newline (normally one cue), or "" when nothing is scheduled then.
  function captionAt(episode, tSeconds) {
    return activeCaptions(episode, tSeconds)
      .map((c) => c.text)
      .join("\n");
  }

  PDC.captions = {
    parseTimestamp,
    formatTime,
    parseVtt,
    setCaptions,
    loadVtt,
    clearCaptions,
    hasCaptions,
    listCaptions,
    activeCaptions,
    captionAt,
  };
})();
