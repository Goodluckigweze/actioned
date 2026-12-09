// Extraction API: takes raw meeting notes, runs them through the
// extractor (Netlify AI Gateway live, the deterministic local stub
// otherwise), stores the resulting meeting with its decisions and
// tasks in Netlify Database, and returns the stored record.

import { getStore } from "../../lib/store.mjs";
import { validateNotesInput } from "../../lib/validate.mjs";
import { extractMeeting, ExtractionError } from "../../lib/extract.mjs";
import { withProgress } from "../../lib/progress.mjs";

function json(body, status = 200) {
  return Response.json(body, { status });
}

export default async (req) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }
  try {
    const input = await req.json().catch(() => null);
    const { value, error } = validateNotesInput(input);
    if (error) return json({ error }, 400);

    const extracted = await extractMeeting(value.notes);
    const store = await getStore();
    const meeting = await store.createMeeting({
      board: value.board,
      title: extracted.title,
      dateLabel: extracted.dateLabel,
      notes: value.notes,
      decisions: extracted.decisions,
      questions: extracted.questions,
      tasks: extracted.tasks,
      source: extracted.source,
    });
    return json({ meeting: withProgress(meeting), store: store.name }, 201);
  } catch (error) {
    if (error instanceof ExtractionError) {
      return json({ error: error.message }, error.status);
    }
    console.error("extract function failed:", error);
    return json(
      {
        error:
          "The extraction could not be completed. Please try again in a moment.",
      },
      500,
    );
  }
};

export const config = { path: "/api/extract" };
