// Extraction for Actioned: meeting notes in, structured record out.
//
// Live path: Netlify AI Gateway. Netlify injects OPENAI_API_KEY and
// OPENAI_BASE_URL into the function runtime, so the official OpenAI
// SDK is constructed with a short timeout and no retries, and Netlify
// authenticates the call upstream. No provider key is ever stored in
// this project.
// The gateway activates after the site's first production deploy.
// The model is instructed to copy owners and dates exactly as the
// notes state them, and to use the fixed fallbacks ("Unassigned",
// "No date given") rather than inventing either.
//
// Local path: a deterministic rule-based extractor, selected when
// AI_STUB=1 or when no gateway variables are present. It only ever
// quotes text that is physically present in the notes: the title,
// the date, every decision and every owner and due hint are substrings
// of the input, captured by the patterns below. Anything it cannot
// find stays at the honest fallback. The result carries a "source"
// field and the page labels stub output as demonstration mode, so the
// two paths are never confused.

const MODEL = process.env.AI_MODEL || "gpt-4o-mini";

export class ExtractionError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.name = "ExtractionError";
    this.status = status;
  }
}

function gatewayAvailable() {
  return Boolean(process.env.OPENAI_BASE_URL) && process.env.AI_STUB !== "1";
}

// ---------------------------------------------------------------------------
// Shared normalisation
// ---------------------------------------------------------------------------

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function normaliseExtraction(parsed, source) {
  const title = cleanText(parsed.title, 120) || "Untitled meeting";
  const dateLabel = cleanText(parsed.dateLabel, 80) || "No date given";

  const decisions = Array.isArray(parsed.decisions)
    ? parsed.decisions
        .map((d) => cleanText(d, 400))
        .filter((d) => d.length > 0)
        .slice(0, 20)
    : [];

  const questions = Array.isArray(parsed.questions)
    ? parsed.questions
        .map((q) => cleanText(q, 400))
        .filter((q) => q.length > 0)
        .slice(0, 20)
    : [];

  const tasks = Array.isArray(parsed.tasks)
    ? parsed.tasks
        .filter((t) => t && typeof t === "object")
        .map((t) => ({
          text: cleanText(t.text, 400),
          owner: cleanText(t.owner, 60) || "Unassigned",
          due: cleanText(t.due, 80) || "No date given",
        }))
        .filter((t) => t.text.length > 0)
        .slice(0, 30)
    : [];

  if (decisions.length === 0 && tasks.length === 0) {
    throw new ExtractionError(
      "No decisions or actions could be found in those notes. Try fuller notes, with one action per line.",
    );
  }
  return { title, dateLabel, decisions, questions, tasks, source };
}

// ---------------------------------------------------------------------------
// Live path: Netlify AI Gateway
// ---------------------------------------------------------------------------

async function extractWithGateway(notes) {
  const { default: OpenAI } = await import("openai");
  const client = new OpenAI({ timeout: 7000, maxRetries: 0 });

  const system = [
    "You extract structured records from meeting notes for an app called Actioned.",
    "Return a single JSON object with these keys:",
    "title: a short title for the meeting, a few words, drawn from the notes.",
    "dateLabel: the meeting date exactly as the notes state it (for example \"Wednesday 9 December 2026\"). If the notes state no date, use \"No date given\".",
    "decisions: an array of strings, one per decision the notes record, in the order they appear.",
    "questions: an array of strings, one per open question the notes raise but do not settle (a question asked with no answer recorded, a point marked to be confirmed, an undecided choice). Only include a question the notes genuinely leave open. If the notes settle everything, return an empty array.",
    "tasks: an array of objects, one per action item, each with:",
    "  text: what has to be done, as a short imperative phrase.",
    "  owner: the person the notes name as responsible, copied exactly as written. If the notes name nobody, use \"Unassigned\".",
    "  due: the deadline exactly as the notes state it (for example \"by Friday 12 December\" or \"18 December\"). If the notes state no deadline, use \"No date given\".",
    "Never invent an owner, a date or a decision. If it is not in the notes, use the fallback wording above.",
    "Write in British English. Do not use em dashes.",
  ].join("\n");

  const completion = await client.chat.completions.create({
    model: MODEL,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      { role: "user", content: notes },
    ],
  });

  const raw = completion.choices?.[0]?.message?.content;
  if (!raw) throw new Error("The model returned an empty response.");
  return normaliseExtraction(JSON.parse(raw), "ai-gateway");
}

// ---------------------------------------------------------------------------
// Local path: deterministic stub extractor
//
// Every string this returns is either a fixed fallback or a substring
// of the notes. The patterns below capture; they never compose.
// ---------------------------------------------------------------------------

const MONTH_NAMES =
  "January|February|March|April|May|June|July|August|September|October|November|December";
const WEEKDAY_NAMES =
  "Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday";

const DATE_PATTERNS = [
  new RegExp(
    `\\b(?:${WEEKDAY_NAMES}),?\\s+\\d{1,2}\\s+(?:${MONTH_NAMES})(?:\\s+\\d{4})?\\b`,
  ),
  new RegExp(`\\b\\d{1,2}\\s+(?:${MONTH_NAMES})(?:\\s+\\d{4})?\\b`),
  new RegExp(`\\b(?:${MONTH_NAMES})\\s+\\d{1,2}(?:,?\\s+\\d{4})?\\b`),
  /\b\d{4}-\d{2}-\d{2}\b/,
];

function findDate(text) {
  for (const pattern of DATE_PATTERNS) {
    const match = text.match(pattern);
    if (match) return match[0];
  }
  return null;
}

function noteLines(notes) {
  return notes
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function stripBullet(line) {
  return line.replace(/^[-*•]\s+/, "").trim();
}

// Words that look like a name at the start of a "Name: rest" line but
// are really field labels, so they must never become an owner. The
// bucket labels and the pronoun subjects of decision sentences are
// included for the same reason: "Decision:" opens a decision, it is
// not a person, and "We will" records a decision, not an owner.
const NOT_OWNERS = new Set([
  "present",
  "date",
  "time",
  "location",
  "subject",
  "from",
  "agenda",
  "note",
  "notes",
  "decision",
  "decisions",
  "action",
  "actions",
  "question",
  "questions",
  "task",
  "tasks",
  "todo",
  "agreed",
  "attendees",
  "apologies",
  "we",
  "it",
]);

function stubTitle(lines) {
  const first = lines[0] || "";
  if (first.length > 0 && first.length <= 90 && !findDate(first)) {
    return first;
  }
  return "Untitled meeting";
}

// The stub used to work a line at a time, so a note written as one
// paragraph of prose came back as one blob: the whole note quoted as
// a single decision, the question riding along inside it, and the
// action buried in the middle missed altogether. Segments fix that:
// each line is split into its sentences, and the collectors below
// classify segment by segment. Every segment is still a verbatim
// substring of the notes; splitting never rewrites wording.
function noteSegments(notes) {
  const segments = [];
  for (const rawLine of noteLines(notes)) {
    const line = stripBullet(rawLine);
    const parts = line.match(/[^.!?]+(?:[.!?]+|$)/g) || [];
    for (const part of parts) {
      const text = part.trim();
      if (text.length > 0) segments.push(text);
    }
  }
  return segments;
}

// A segment can carry an explicit field label ("Decision:",
// "Action:", "TODO:" and friends). The label steers the bucket; the
// wording after the label is what gets quoted, never the label
// itself, so a label word can never leak into the output as an owner
// or as part of a decision.
const LABEL_PATTERN =
  /^(decisions?|agreed|actions?|tasks?|todo|to do|questions?|open question)\s*:\s*(.+)$/i;

function splitLabel(segment) {
  const match = segment.match(LABEL_PATTERN);
  if (!match) return null;
  const word = match[1].toLowerCase().replace(/\s+/g, " ");
  const kind =
    word === "decision" || word === "decisions" || word === "agreed"
      ? "decision"
      : word === "question" ||
          word === "questions" ||
          word === "open question"
        ? "question"
        : "action";
  return { kind, rest: match[2].trim() };
}

// A segment that is only a section word ("Decisions", "Actions:"
// and friends) opens that section for the segments that follow it.
const HEADER_PATTERN =
  /^(decisions?|actions?|questions?|open questions?)\s*:?$/i;

function headerKind(segment) {
  if (!HEADER_PATTERN.test(segment)) return null;
  const word = segment.toLowerCase().replace(/:$/, "").trim();
  if (word.startsWith("decision")) return "decisions";
  if (word.startsWith("action")) return "actions";
  return "questions";
}

// Walks the segments once, tracking which section the note is in and
// skipping the header segments themselves. Each collector walks
// independently, as the line based collectors did before.
function* walkSegments(segments) {
  let section = null;
  for (const segment of segments) {
    const header = headerKind(segment);
    if (header) {
      section = header;
      continue;
    }
    yield { segment, section };
  }
}

// A decision sentence names who settled something and how: a subject
// ("we", "the team", "it was" and friends) against a settling verb.
// The adjacency matters. "Nothing agreed" settles nothing, and "to
// be confirmed" is a question wearing a decision's verb, so neither
// counts here.
const DECISION_PATTERN =
  /\b(?:we|the team|it was|the board|the group|the committee)\s+(?:decided|agreed|confirmed|approved|resolved)\b/i;

function isDecisionSegment(segment) {
  return DECISION_PATTERN.test(segment) || /^we\s+will\b/i.test(segment);
}

function stubDecisions(segments) {
  const decisions = [];
  for (const { segment, section } of walkSegments(segments)) {
    const label = splitLabel(segment);
    if (label) {
      if (label.kind === "decision" && !decisions.includes(label.rest)) {
        decisions.push(label.rest);
      }
      continue;
    }
    if (
      (section === "decisions" || isDecisionSegment(segment)) &&
      !decisions.includes(segment)
    ) {
      decisions.push(segment);
    }
  }
  return decisions;
}

function stubDue(body) {
  // "by Friday 12 December" at the end of the action: the tail is the
  // due hint, quoted exactly, and the text keeps the rest.
  const byMatch = body.match(/^(.*?)\s+by\s+(.+?)\.?\s*$/);
  if (byMatch && (/\d/.test(byMatch[2]) || findDate(byMatch[2]))) {
    return { text: byMatch[1].trim(), due: byMatch[2].trim() };
  }
  // A date stated anywhere else in the action is the due hint; the
  // action text keeps its full wording.
  const date = findDate(body);
  if (date) return { text: body.replace(/\.\s*$/, "").trim(), due: date };
  return { text: body.replace(/\.\s*$/, "").trim(), due: "No date given" };
}

// Splits a segment into its owner and its wording, where the notes
// give one: "Name to ...", "Name will ...", "Name should ..." and
// "Name needs to ...", or the "Name: ..." form. The owner word is
// checked against NOT_OWNERS so a field label is never a person.
function parseTaskBody(segment) {
  const named = segment.match(
    /^([A-Z][A-Za-z'-]{1,30})\s+(?:to|will|should|needs to)\s+(.+)$/,
  );
  if (named && !NOT_OWNERS.has(named[1].toLowerCase())) {
    return { owner: named[1], body: named[2] };
  }
  const colon = segment.match(/^([A-Z][A-Za-z'-]{1,30}):\s+(.+)$/);
  if (colon && !NOT_OWNERS.has(colon[1].toLowerCase())) {
    return { owner: colon[1], body: colon[2] };
  }
  return null;
}

function stubTasks(segments) {
  const tasks = [];
  for (const { segment, section } of walkSegments(segments)) {
    let parsed = null;
    const label = splitLabel(segment);
    if (label) {
      if (label.kind !== "action") continue;
      parsed = parseTaskBody(label.rest) || {
        owner: "Unassigned",
        body: label.rest,
      };
    } else {
      parsed = parseTaskBody(segment);
      if (!parsed && section === "actions") {
        // A segment inside an Actions section is an action even when
        // the notes name no owner for it.
        parsed = { owner: "Unassigned", body: segment };
      }
    }
    if (!parsed) continue;

    const { text, due } = stubDue(parsed.body);
    if (text.length === 0) continue;
    // The text is kept exactly as captured, never reworded or even
    // recapitalised, so it stays a verbatim substring of the notes.
    tasks.push({ text, owner: parsed.owner, due });
  }
  return tasks;
}

const QUESTION_MARKERS =
  /\b(to be confirmed|tbc|not yet decided|still to decide|undecided|open question)\b/i;
const QUESTION_START = /^(should|can|could|when|who|what)\b/i;

function questionIsSettled(segment, decisions) {
  // A question counts as settled only when a decision in the same
  // note repeats its core phrase almost word for word: "Should we
  // move the client review to January?" is settled by "We decided to
  // move the client review to January." and by nothing looser.
  // Anything weaker would close questions the notes leave open
  // merely because a decision happens to share a word with them, so
  // the check stays strict on purpose.
  let core = segment.replace(/[?.!\s]+$/, "").toLowerCase();
  core = core
    .replace(
      /^(?:should|can|could|shall|do|does|did|will|would)\s+(?:we|you|the team|it|they)\s+/,
      "",
    )
    .replace(/^(?:when|who|what|why|how)\s+/, "")
    .trim();
  if (core.length < 10) return false;
  return decisions.some((decision) =>
    decision.toLowerCase().includes(core),
  );
}

function stubQuestions(segments, decisions) {
  const questions = [];
  for (const { segment, section } of walkSegments(segments)) {
    const label = splitLabel(segment);
    if (label) {
      if (label.kind === "question" && !questions.includes(label.rest)) {
        questions.push(label.rest);
      }
      continue;
    }
    let isQuestion =
      section === "questions" ||
      segment.endsWith("?") ||
      QUESTION_MARKERS.test(segment);
    if (
      !isQuestion &&
      QUESTION_START.test(segment) &&
      !isDecisionSegment(segment) &&
      !parseTaskBody(segment)
    ) {
      // A sentence that opens like a question but never got its
      // question mark still reads as one, provided nothing else in
      // the note claims the sentence as a decision or an action.
      isQuestion = true;
    }
    if (
      isQuestion &&
      !questionIsSettled(segment, decisions) &&
      !questions.includes(segment)
    ) {
      questions.push(segment);
    }
  }
  return questions;
}

export function extractWithStub(notes) {
  const lines = noteLines(notes);
  const segments = noteSegments(notes);
  const decisions = stubDecisions(segments);
  return normaliseExtraction(
    {
      title: stubTitle(lines),
      dateLabel: findDate(notes) || "No date given",
      decisions,
      questions: stubQuestions(segments, decisions),
      tasks: stubTasks(segments),
    },
    "local-stub",
  );
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function extractMeeting(notes) {
  if (gatewayAvailable()) {
    try {
      return await extractWithGateway(notes);
    } catch (error) {
      console.error(
        "AI Gateway extraction failed; using the local stub instead:",
        error,
      );
      return extractWithStub(notes);
    }
  }
  return extractWithStub(notes);
}
