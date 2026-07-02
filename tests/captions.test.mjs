// tests/captions.test.mjs — imported transcript captions (WebVTT) model:
// timestamp parsing, tolerant VTT parsing, [start, end) activation semantics,
// display text, and persistence across preset and template switches.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPDC } from "./_load.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PDC = loadPDC(root);
const C = PDC.captions;
const E = PDC.episode;

const SAMPLE_VTT = `WEBVTT

1
00:00:00.000 --> 00:00:03.000
Welcome to the show

2
00:00:04.000 --> 00:00:07.500
Today we talk about captions
`;

test("parseTimestamp accepts HH:MM:SS.mmm and MM:SS.mmm", () => {
  assert.equal(C.parseTimestamp("00:00:03.000"), 3);
  assert.equal(C.parseTimestamp("00:01:05.500"), 65.5);
  assert.equal(C.parseTimestamp("01:00:00.000"), 3600);
  assert.equal(C.parseTimestamp("00:04"), 4); // MM:SS, hours + millis optional
  assert.equal(C.parseTimestamp("1:02:03"), 3723);
  assert.equal(C.parseTimestamp("00:00:02,250"), 2.25); // comma decimal (SRT-ish) tolerated
});

test("parseTimestamp rejects non-timestamps", () => {
  for (const bad of ["", "abc", "3", "1:2:3:4", "99", null, undefined]) {
    assert.ok(Number.isNaN(C.parseTimestamp(bad)), `expected NaN for ${String(bad)}`);
  }
});

test("parseVtt parses a standard WebVTT document into ordered cues", () => {
  const r = C.parseVtt(SAMPLE_VTT);
  assert.equal(r.ok, true);
  assert.equal(r.error, "");
  assert.equal(r.cues.length, 2);
  assert.deepEqual(r.cues[0], { start: 0, end: 3, text: "Welcome to the show" });
  assert.deepEqual(r.cues[1], { start: 4, end: 7.5, text: "Today we talk about captions" });
});

test("parseVtt tolerates CRLF, a BOM, NOTE blocks, cue settings, and no identifiers", () => {
  const vtt =
    "﻿WEBVTT\r\n\r\nNOTE this is a comment\r\n\r\n" +
    "00:00:01.000 --> 00:00:02.000 line:90% align:center\r\nFirst\r\n\r\n" +
    "00:00:05.000 --> 00:00:06.000\r\nSecond line one\r\nSecond line two\r\n";
  const r = C.parseVtt(vtt);
  assert.equal(r.ok, true);
  assert.equal(r.cues.length, 2);
  assert.equal(r.cues[0].text, "First");
  assert.equal(r.cues[1].text, "Second line one\nSecond line two");
});

test("parseVtt reports a readable error for empty or cue-less input", () => {
  assert.equal(C.parseVtt("").ok, false);
  assert.match(C.parseVtt("").error, /empty/i);
  assert.equal(C.parseVtt("WEBVTT\n\nnot a cue\n").ok, false);
  assert.match(C.parseVtt("WEBVTT\n\nnot a cue\n").error, /cue/i);
});

test("parseVtt skips malformed cues but keeps valid ones", () => {
  const vtt =
    "WEBVTT\n\n" +
    "00:00:02.000 --> 00:00:01.000\nBackwards (end<=start)\n\n" + // dropped
    "bad --> 00:00:02.000\nBad start\n\n" + // dropped
    "00:00:03.000 --> 00:00:05.000\nGood\n";
  const r = C.parseVtt(vtt);
  assert.equal(r.cues.length, 1);
  assert.equal(r.cues[0].text, "Good");
});

test("loadVtt stores cues on the episode; a bad file leaves existing cues intact", () => {
  const ep = E.createEpisode({});
  const ok = C.loadVtt(ep, SAMPLE_VTT);
  assert.equal(ok.ok, true);
  assert.equal(ok.count, 2);
  assert.equal(C.hasCaptions(ep), true);
  assert.equal(C.listCaptions(ep).length, 2);

  const bad = C.loadVtt(ep, "not vtt at all");
  assert.equal(bad.ok, false);
  assert.equal(C.listCaptions(ep).length, 2, "a failed import must not wipe good captions");
});

test("setCaptions replaces the track and drops invalid cues", () => {
  const ep = E.createEpisode({});
  C.setCaptions(ep, [
    { start: 5, end: 8, text: "later" },
    { start: 0, end: 2, text: "  first  " },
    { start: 3, end: 3, text: "zero-length dropped" },
    { start: 1, end: 2, text: "" },
  ]);
  const list = C.listCaptions(ep);
  assert.deepEqual(list.map((c) => c.text), ["first", "later"], "sorted, trimmed, invalid dropped");
});

test("activeCaptions is start-inclusive and end-exclusive", () => {
  const ep = E.createEpisode({});
  C.loadVtt(ep, SAMPLE_VTT);
  const at = (t) => C.activeCaptions(ep, t).map((c) => c.text);
  assert.deepEqual(at(0), ["Welcome to the show"], "start boundary inclusive");
  assert.deepEqual(at(2.999), ["Welcome to the show"]);
  assert.deepEqual(at(3), [], "end boundary exclusive");
  assert.deepEqual(at(3.5), [], "gap between cues shows nothing");
  assert.deepEqual(at(4), ["Today we talk about captions"]);
  assert.deepEqual(at(7.5), [], "second cue gone at its end");
  assert.deepEqual(at(-1), []);
  assert.deepEqual(at(NaN), []);
});

test("captionAt returns the display text (joined) or empty string", () => {
  const ep = E.createEpisode({});
  C.loadVtt(ep, SAMPLE_VTT);
  assert.equal(C.captionAt(ep, 1), "Welcome to the show");
  assert.equal(C.captionAt(ep, 3.5), "");
  assert.equal(C.captionAt(ep, 5), "Today we talk about captions");
});

test("captions live on the episode and survive preset and template switches", () => {
  const ep = E.createEpisode({});
  C.loadVtt(ep, SAMPLE_VTT);
  const before = JSON.stringify(C.listCaptions(ep));
  for (const preset of ["stack", "spotlight", "split"]) {
    E.setPreset(ep, preset);
    assert.equal(ep.presetId, preset);
    assert.equal(JSON.stringify(C.listCaptions(ep)), before, `captions unchanged on ${preset}`);
    assert.equal(C.captionAt(ep, 1), "Welcome to the show");
  }
  const tpl = PDC.templates.saveTemplate("Custom", { host: { x: 0, y: 0, w: 50, h: 100 } });
  E.setPreset(ep, tpl.id);
  assert.equal(JSON.stringify(C.listCaptions(ep)), before, "captions unchanged on a custom template");
});

test("clearCaptions empties the track", () => {
  const ep = E.createEpisode({});
  C.loadVtt(ep, SAMPLE_VTT);
  assert.equal(C.hasCaptions(ep), true);
  C.clearCaptions(ep);
  assert.equal(C.hasCaptions(ep), false);
  assert.deepEqual(C.listCaptions(ep), []);
});

test("resetEpisode (start new episode) clears captions", () => {
  const ep = E.createEpisode({});
  C.loadVtt(ep, SAMPLE_VTT);
  E.resetEpisode(ep, { title: "Episode 2" });
  assert.equal(C.hasCaptions(ep), false, "a fresh episode must not carry the old captions");
});

test("episodes created before the captions feature still work (lazy list)", () => {
  const ep = E.createEpisode({});
  delete ep.captions; // simulate a pre-feature episode object
  assert.deepEqual(C.listCaptions(ep), []);
  assert.deepEqual(C.activeCaptions(ep, 1), []);
  assert.equal(C.loadVtt(ep, SAMPLE_VTT).count, 2);
  assert.equal(C.listCaptions(ep).length, 2);
});
