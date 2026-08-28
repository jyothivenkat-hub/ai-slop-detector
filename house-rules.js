// House Rules eval. Layers Jyothi's writing-system gates on top of the generic
// slop detector, so a draft is judged against her actual rules, not only the
// common AI-slop patterns. Same shape as script.js: pattern arrays with a
// weight and a note, grouped into the four gates from her content-eval skill.
//
// Runs in Node (CLI: `node house-rules.js <file> [--linkedin|--substack]`) and
// in the browser (exposes window.houseRules). It does NOT replace the slop
// score. It sits beside it and returns a ship / fix / rework verdict plus the
// exact lines to change, the way her content-eval gate does by hand.
//
// What it can and cannot judge:
//  - Voice and Format hygiene are fully mechanical, so they are scored.
//  - Structure is partly mechanical (closing question, lazy CTA) and partly
//    manual (the stop-X-start-Y frame), so the manual half is surfaced as a
//    checklist item, never silently passed.
//  - The Core test (every claim is her experience or a named source, and only
//    she could have written it) cannot be settled by regex. The pack flags the
//    sentences that look unsourced so a human can rule on them, and it always
//    prints the manual gate. A clean automated pass is reported as
//    "ship pending manual gates", never a bare ship.

// ----- Gate 2: Voice -------------------------------------------------------

// Phrases she never wants. These are exact tics from her anti-slop doc, so any
// hit is a must-fix, not a maybe. Weighted high because they are the specific
// things she calls out by name.
const BANNED_PHRASES = [
  { pattern: /\bpersonalization engine\b/gi, note: "Banned phrase. Say the concrete thing it does." },
  { pattern: /\bproduction[- ]grade insights?\b/gi, note: "Banned phrase. Name the insight and its source." },
  { pattern: /\bi(?:'ve| have)\s+sat\s+in\s+(?:both\s+)?(?:rooms|the\s+room|\w+\s+rooms)\b/gi, note: "Credibility theater she bans. Show the room through a specific, do not claim it." },
  { pattern: /\bthat(?:'s| is)\s+the\s+tell\b/gi, note: "Banned tic. Make the point instead of naming it as a reveal." },
  { pattern: /\bhaving\s+been\s+in\s+the\s+trenches\b/gi, note: "Credibility theater. Drop it or replace with one concrete detail." },
  { pattern: /\bas\s+someone\s+who\s+has\b/gi, note: "Credibility theater. Cut the preamble and state the point." },
  { pattern: /\bthe\s+hard\s+truth\s+is\b/gi, note: "Announcement instead of a claim. Just make the claim." },
  { pattern: /\bat\s+the\s+end\s+of\s+the\s+day\b/gi, note: "Filler close. Cut it." }
];

// Hype adjectives she rejects as verdicts. In her rules these are not allowed to
// stand in for evidence.
const HYPE_ADJECTIVES = [
  { pattern: /\b(?:compelling|powerful|game[- ]changing|vivid|evocative|robust|seamless)\b/gi, note: "Hype adjective used as a verdict. Replace with the evidence that would earn it." }
];

// Unsourced appeals. Her core test says a claim is her experience or a named
// source. "studies show" with no name fails that.
const WEASEL_ATTRIBUTION = [
  { pattern: /\b(?:studies|research)\s+(?:show|shows|suggest|suggests|indicate|indicates|have shown)\b/gi, note: "Unsourced. Name the study or drop the claim (core test)." },
  { pattern: /\bexperts?\s+(?:agree|say|suggest|note)\b/gi, note: "Unsourced appeal. Name who, or cut it (core test)." },
  { pattern: /\bit(?:'s| is)\s+(?:widely\s+)?(?:known|believed|accepted)\b/gi, note: "Unattributed. Say who established it (core test)." }
];

// Hedging and throat-clearing. Her doc bans throat-clearing, especially in the
// first three lines.
const HEDGING = [
  { pattern: /\b(?:here's the thing|let me be clear|let's be honest|let's be real|make no mistake|truth be told)\b/gi, note: "Throat-clearing. Delete and make the point." },
  // "i think" only when it introduces a claim ("I think that...", "I think it's"),
  // not the verb in a list like "I think, I write, I rewrite".
  { pattern: /\bi think\b(?=\s+(?:that|it|this|we|you|the|maybe|perhaps|i'|i\s))/gi, note: "Hedge. Her rule is direct statements, no hedging." },
  { pattern: /\b(?:i believe|in my opinion|it seems like|sort of|kind of|i guess|probably|perhaps)\b/gi, note: "Hedge. Her rule is direct statements, no hedging." }
];

// Em dash. Hard rule: none, ever. Any hit blocks ship.
const EM_DASH = { pattern: /—/g, note: "Em dash. Hard rule: none, ever. Use a period or a comma." };

// Emoji. Not allowed in a LinkedIn body (fine, light, in Substack).
const EMOJI = { pattern: /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu, note: "Emoji in the body. Not allowed in a LinkedIn post (ok light in Substack)." };

// ----- Gate 3: Structure ---------------------------------------------------

// Lazy closers she bans. She must end on a specific, answerable question.
const LAZY_CLOSER = [
  { pattern: /\b(?:thoughts\?|what do you think\?|let me know(?: your thoughts)?\.?|agree\?|am i wrong\?|do you agree\?)/gi, note: "Lazy CTA. End on a specific, answerable question instead." }
];

// ----- Gate 4: Format hygiene (LinkedIn body only) -------------------------

const LINKEDIN_LINK = { pattern: /\bhttps?:\/\/\S+/gi, note: "External link in the LinkedIn body. Move it to the first comment." };
// Inline hashtags mid-body (a trailing hashtag block at the very end is fine).
const INLINE_HASHTAG = { pattern: /(^|\s)#[A-Za-z][\w]+/g, note: "Hashtag in the body. Keep 3-5 at the very end only." };

// ----- Helpers -------------------------------------------------------------

function getLines(text) {
  return text.split(/\r?\n/);
}

// Strip the Sources/footer block and any trailing hashtag line so the closing
// and hygiene checks look at the real end of the piece, not the citations.
function stripFooter(text) {
  return text
    .replace(/\n-{3,}\n[\s\S]*$/g, "\n")            // markdown --- divider and everything after
    .replace(/\n?Sources?( and further reading)?:[\s\S]*$/gi, "\n")
    .trim();
}

function findHits(text, rules) {
  const list = Array.isArray(rules) ? rules : [rules];
  const hits = [];
  for (const rule of list) {
    rule.pattern.lastIndex = 0;
    let m = rule.pattern.exec(text);
    while (m) {
      hits.push({ index: m.index, quote: m[0].replace(/\s+/g, " ").trim(), note: rule.note });
      if (m.index === rule.pattern.lastIndex) rule.pattern.lastIndex += 1; // guard zero-width
      m = rule.pattern.exec(text);
    }
  }
  return hits;
}

// Map a character index back to a 1-based line number and the line text.
function lineFor(text, index) {
  const upto = text.slice(0, index);
  const line = upto.split(/\r?\n/).length;
  const lineText = text.split(/\r?\n/)[line - 1] || "";
  return { line, lineText: lineText.trim() };
}

function attach(text, hits) {
  return hits.map((h) => ({ ...h, ...lineFor(text, h.index) }));
}

// First three non-empty lines, for the "no throat-clearing up top" check.
function firstLines(text, n = 3) {
  return getLines(text).map((l) => l.trim()).filter(Boolean).slice(0, n);
}

// Drop trailing boilerplate so the closing check looks at the real last line of
// the argument: a hashtag block, blank lines, and a follow CTA all legitimately
// sit AFTER the closing question in a LinkedIn post.
function trimTrailingBoilerplate(text) {
  const lines = getLines(text);
  const isBoiler = (l) => {
    const t = l.trim();
    if (!t) return true;
    if (/^#[\w#\s]+$/.test(t)) return true;                        // hashtag block
    if (/\b(?:i write about|follow (?:me|for|along))\b/i.test(t)) return true; // follow CTA
    return false;
  };
  let end = lines.length - 1;
  while (end >= 0 && isBoiler(lines[end])) end -= 1;
  return lines.slice(0, end + 1).join("\n");
}

// Does the piece end on a question? Checked against the last real line of the
// argument, after trailing CTA and hashtags are set aside.
function endsOnQuestion(bodyText) {
  const lines = getLines(trimTrailingBoilerplate(bodyText)).map((l) => l.trim()).filter(Boolean);
  const tail = lines.slice(-3).join(" ");
  return /\?\s*$/.test(lines[lines.length - 1] || "") || /\?[^?]{0,80}$/.test(tail);
}

// Weak heuristic for the stop-X-start-Y frame. Presence of an explicit
// stop/instead-of paired with a start/do signal. Never a hard pass or fail, it
// only decides whether to remind the writer to confirm the frame by hand.
function looksLikeStopStart(text) {
  const t = text.toLowerCase();
  const stop = /\b(stop|instead of|do not just|don't just|not just|the mistake|most people)\b/.test(t);
  const start = /\b(start|instead,|do this|use it to|the fix|here is|here's how|three ways|two ways)\b/.test(t);
  return stop && start;
}

// Sentences that assert a general claim with no number, name, or first-person
// grounding. These are the lines a human should rule on for the core test.
function findUngroundedClaims(bodyText) {
  const sentences = (bodyText.match(/[^.!?\n]+[.!?]/g) || []).map((s) => s.trim());
  const flagged = [];
  for (const s of sentences) {
    const words = s.split(/\s+/).length;
    if (words < 7) continue; // short lines are usually fine
    const hasNumber = /\d/.test(s);
    const hasProperNoun = /\b[A-Z][a-z]{2,}\b/.test(s.replace(/^[A-Z]/, "x")); // ignore sentence-initial cap
    const firstPerson = /\b(i|my|me|we|our)\b/i.test(s);
    const sweeping = /\b(everyone|everybody|nobody|no one|most people|people|we all|always|never|the industry|companies|teams)\b/i.test(s);
    // A sweeping generalization with no number, no name, no lived-experience anchor.
    if (sweeping && !hasNumber && !hasProperNoun && !firstPerson) {
      flagged.push(s.length > 120 ? s.slice(0, 117) + "..." : s);
    }
  }
  return flagged;
}

// ----- The gate ------------------------------------------------------------

function evaluate(rawText, options = {}) {
  const mode = options.mode === "linkedin" ? "linkedin" : "substack";
  const full = rawText.replace(/\r\n/g, "\n");
  const body = stripFooter(full);

  // Gate 2: Voice
  const voice = {
    banned: attach(full, findHits(full, BANNED_PHRASES)),
    hype: attach(full, findHits(full, HYPE_ADJECTIVES)),
    weasel: attach(full, findHits(full, WEASEL_ATTRIBUTION)),
    hedging: attach(full, findHits(full, HEDGING)),
    emDash: attach(full, findHits(full, EM_DASH)),
    emoji: mode === "linkedin" ? attach(full, findHits(full, EMOJI)) : []
  };
  const openerHedge = firstLines(full).some((l) => {
    const t = l.trim();
    return /\b(?:here's the thing|let me be clear|let's be honest|let's be real|in my opinion)\b/i.test(t)
      || /\bi think\s+(?:that|it|this|we|you|the)\b/i.test(t)  // not "I think, I write"
      || /^(?:so|well|honestly),/i.test(t);
  });

  // Gate 3: Structure
  const structure = {
    lazyCloser: attach(body, findHits(body, LAZY_CLOSER)),
    endsOnQuestion: endsOnQuestion(body),
    frameLooksPresent: looksLikeStopStart(body)
  };

  // Gate 4: Format hygiene (LinkedIn body only)
  const format = { links: [], inlineHashtags: [] };
  if (mode === "linkedin") {
    // Allow a single trailing hashtag block: drop the last line from the body
    // before scanning for inline hashtags.
    const bodyLines = getLines(body);
    let lastContent = bodyLines.length - 1;
    while (lastContent >= 0 && !bodyLines[lastContent].trim()) lastContent -= 1;
    const trailingIsHashtags = /^\s*#[\w#\s]+$/.test(bodyLines[lastContent] || "");
    const scanBody = trailingIsHashtags
      ? bodyLines.slice(0, lastContent).join("\n")
      : body;
    format.links = attach(scanBody, findHits(scanBody, LINKEDIN_LINK));
    format.inlineHashtags = attach(scanBody, findHits(scanBody, INLINE_HASHTAG));
  }

  // Gate 1: Core test (flags only, human rules on them)
  const core = { ungrounded: findUngroundedClaims(body) };

  // ----- Verdict ----------------------------------------------------------
  // Mechanical failures that block a clean ship. rework vs fix: rework is
  // reserved for the frame / core test, which are human calls, so the
  // automated verdict tops out at "fix" or "ship pending manual gates".
  const mustFix =
    voice.banned.length +
    voice.emDash.length +
    voice.hype.length +
    voice.weasel.length +
    voice.emoji.length +
    structure.lazyCloser.length +
    format.links.length +
    format.inlineHashtags.length +
    (structure.endsOnQuestion ? 0 : 1) +
    (openerHedge ? 1 : 0);

  const softFix = voice.hedging.length;

  let verdict;
  let verdictNote;
  if (mustFix > 0) {
    verdict = "fix";
    verdictNote = "Line-level rule violations. Fix the flagged lines, then re-run.";
  } else if (softFix > 0) {
    verdict = "fix";
    verdictNote = "Only hedging to tighten. Cut the hedges and it clears the mechanical gate.";
  } else {
    verdict = "ship pending manual gates";
    verdictNote = "No mechanical violations. Still confirm the two manual gates below before shipping.";
  }

  return {
    mode,
    verdict,
    verdictNote,
    gates: { core, voice, structure, format, openerHedge },
    manualGates: [
      "Core test: is every claim your experience or a named source? Rule on the flagged lines below.",
      "Only you could write this: if any writer could have, it is too generic.",
      "Frame: is there a clear stop-doing-X, start-doing-Y takeaway? " +
        (structure.frameLooksPresent ? "(signals present, confirm it lands)" : "(no clear signal found, check this)")
    ]
  };
}

// ----- CLI report ----------------------------------------------------------

function formatReport(result, sourceLabel) {
  const L = [];
  L.push(`House Rules eval  |  mode: ${result.mode}  |  ${sourceLabel}`);
  L.push("=".repeat(60));
  L.push(`VERDICT: ${result.verdict.toUpperCase()}`);
  L.push(result.verdictNote);
  L.push("");

  const g = result.gates;
  const section = (title, rows) => {
    L.push(title);
    if (!rows.length) {
      L.push("  clean");
    } else {
      for (const r of rows) L.push(`  L${r.line}: "${r.quote}"  -> ${r.note}`);
    }
    L.push("");
  };

  L.push("GATE 2: VOICE");
  section("  banned phrases:", g.voice.banned);
  section("  hype-as-verdict:", g.voice.hype);
  section("  unsourced claims:", g.voice.weasel);
  section("  em dashes:", g.voice.emDash);
  if (result.mode === "linkedin") section("  emoji in body:", g.voice.emoji);
  section("  hedging (soft):", g.voice.hedging);
  L.push(`  opener throat-clearing (first 3 lines): ${g.openerHedge ? "FAIL" : "clean"}`);
  L.push("");

  L.push("GATE 3: STRUCTURE");
  L.push(`  ends on a question: ${g.structure.endsOnQuestion ? "yes" : "NO - add a specific closing question"}`);
  section("  lazy CTA:", g.structure.lazyCloser);

  if (result.mode === "linkedin") {
    L.push("GATE 4: FORMAT HYGIENE (LinkedIn body)");
    section("  external links in body:", g.format.links);
    section("  inline hashtags:", g.format.inlineHashtags);
  }

  L.push("GATE 1: CORE TEST (manual - flags to rule on)");
  if (!g.core.ungrounded.length) {
    L.push("  no sweeping unsourced generalizations detected");
  } else {
    for (const s of g.core.ungrounded) L.push(`  check: "${s}"`);
  }
  L.push("");

  L.push("MANUAL GATES (regex cannot settle these):");
  for (const m of result.manualGates) L.push(`  - ${m}`);
  return L.join("\n");
}

// ----- Exports / CLI -------------------------------------------------------

if (typeof module !== "undefined" && module.exports) {
  module.exports = { evaluate, formatReport };
}
if (typeof window !== "undefined") {
  window.houseRules = { evaluate, formatReport };
}

// Node CLI
if (typeof require !== "undefined" && require.main === module) {
  const fs = require("fs");
  const args = process.argv.slice(2);
  const mode = args.includes("--linkedin") ? "linkedin" : "substack";
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) {
    console.error("usage: node house-rules.js <file> [--linkedin|--substack]");
    process.exit(1);
  }
  const text = fs.readFileSync(file, "utf8");
  const result = evaluate(text, { mode });
  console.log(formatReport(result, file));
}
