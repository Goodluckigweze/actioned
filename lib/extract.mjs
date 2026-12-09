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
// are really field labels, so they must never become an owner.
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
  "decisions",
  "actions",
  "attendees",
  "apologies",
]);

function stubTitle(lines) {
  const first = lines[0] || "";
  if (first.length > 0 && first.length <= 90 && !findDate(first)) {
    return first;
  }
  return "Untitled meeting";
}

function stubDecisions(lines) {
  const decisions = [];
  let inDecisions = false;
  for (const rawLine of lines) {
    const line = stripBullet(rawLine);
    if (/^decisions:?$/i.test(line)) {
      inDecisions = true;
      continue;
    }
    if (/^actions:?$/i.test(line)) {
      inDecisions = false;
      continue;
    }
    const keyword = /\b(?:we|the team|it was)\s+(?:decided|agreed)\b/i.test(line);
    if ((keyword || inDecisions) && !decisions.includes(line)) {
      decisions.push(line);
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

function stubTasks(lines) {
  const tasks = [];
  let inActions = false;
  for (const rawLine of lines) {
    const line = stripBullet(rawLine);
    if (/^actions:?$/i.test(line)) {
      inActions = true;
      continue;
    }
    if (/^decisions:?$/i.test(line)) {
      inActions = false;
      continue;
    }
    let owner = "Unassigned";
    let body = null;

    const named = line.match(
      /^([A-Z][A-Za-z'-]{1,30})\s+(?:to|will|should|needs to)\s+(.+)$/,
    );
    const actionLine = line.match(/^Action:\s*(.+)$/i);
    const labelled = line.match(/^([A-Z][A-Za-z'-]{1,30}):\s+(.+)$/);

    if (named && !NOT_OWNERS.has(named[1].toLowerCase())) {
      owner = named[1];
      body = named[2];
    } else if (actionLine) {
      body = actionLine[1];
    } else if (labelled && !NOT_OWNERS.has(labelled[1].toLowerCase())) {
      owner = labelled[1];
      body = labelled[2];
    } else if (inActions) {
      // A line inside an Actions section is an action even when the
      // notes name no owner for it.
      body = line;
    }
    if (!body) continue;

    const { text, due } = stubDue(body);
    if (text.length === 0) continue;
    // The text is kept exactly as captured, never reworded or even
    // recapitalised, so it stays a verbatim substring of the notes.
    tasks.push({ text, owner, due });
  }
  return tasks;
}

function stubQuestions(lines) {
  const questions = [];
  let inQuestions = false;
  for (const rawLine of lines) {
    const line = stripBullet(rawLine);
    if (/^(open\s+)?questions:?$/i.test(line)) {
      inQuestions = true;
      continue;
    }
    if (/^(decisions|actions):?$/i.test(line)) {
      inQuestions = false;
      continue;
    }
    const open =
      inQuestions ||
      line.endsWith("?") ||
      /\b(to be confirmed|tbc|not yet decided|still to decide|undecided|open question)\b/i.test(
        line,
      );
    if (open && !questions.includes(line)) {
      questions.push(line);
    }
  }
  return questions;
}

export function extractWithStub(notes) {
  const lines = noteLines(notes);
  return normaliseExtraction(
    {
      title: stubTitle(lines),
      dateLabel: findDate(notes) || "No date given",
      decisions: stubDecisions(lines),
      questions: stubQuestions(lines),
      tasks: stubTasks(lines),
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
