// Workspace API: the cross-meeting roll-up for a board.
// Returns the headline counts, the decisions log across every
// meeting, the per-owner open and done totals, and the due watch
// (overdue and due this week), all computed by the store from the
// stored rows. Counts and joins are aggregated in SQL on the live
// path; the due watch is classified in code from the stored due
// strings, because the record keeps deadlines exactly as the notes
// stated them.

import { getStore } from "../../lib/store.mjs";
import { validateBoard } from "../../lib/validate.mjs";

function json(body, status = 200) {
  return Response.json(body, { status });
}

export default async (req) => {
  if (req.method !== "GET") {
    return json({ error: "Method not allowed." }, 405);
  }
  try {
    const url = new URL(req.url);
    const board = url.searchParams.get("board");
    const boardError = validateBoard(board);
    if (boardError) return json({ error: boardError }, 400);
    const store = await getStore();
    const workspace = await store.getWorkspace(board);
    return json({ workspace, store: store.name });
  } catch (error) {
    console.error("workspace function failed:", error);
    return json(
      { error: "Something went wrong on our side. Please try again." },
      500,
    );
  }
};

export const config = { path: "/api/workspace" };
