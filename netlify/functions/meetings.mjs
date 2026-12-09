// Meetings API: list a board's meetings, fetch one in full, or
// delete one (its tasks go with it). A "board" is one visitor's set
// of meetings, identified by an id the browser generates and keeps
// in local storage. There are no accounts.

import { getStore } from "../../lib/store.mjs";
import { validateBoard, validateId } from "../../lib/validate.mjs";
import { withProgress } from "../../lib/progress.mjs";

function json(body, status = 200) {
  return Response.json(body, { status });
}

export default async (req) => {
  const url = new URL(req.url);
  try {
    const store = await getStore();

    if (req.method === "GET") {
      const board = url.searchParams.get("board");
      const boardError = validateBoard(board);
      if (boardError) return json({ error: boardError }, 400);

      const idParam = url.searchParams.get("id");
      if (idParam !== null) {
        const id = validateId(idParam);
        if (id.error) return json({ error: id.error }, 400);
        const meeting = await store.getMeeting(board, id.value);
        if (!meeting) return json({ error: "That meeting was not found." }, 404);
        return json({ meeting: withProgress(meeting), store: store.name });
      }

      // List view: summaries only. Counts and progress are aggregated
      // by the store (in SQL on the live path), so the board loads
      // without shipping every task to the browser.
      const meetings = await store.listMeetings(board);
      return json({ meetings, store: store.name });
    }

    if (req.method === "DELETE") {
      const board = url.searchParams.get("board");
      const boardError = validateBoard(board);
      if (boardError) return json({ error: boardError }, 400);
      const id = validateId(url.searchParams.get("id"));
      if (id.error) return json({ error: id.error }, 400);
      const deleted = await store.deleteMeeting(board, id.value);
      if (!deleted) return json({ error: "That meeting was not found." }, 404);
      return json({ deleted: true });
    }

    return json({ error: "Method not allowed." }, 405);
  } catch (error) {
    console.error("meetings function failed:", error);
    return json(
      { error: "Something went wrong on our side. Please try again." },
      500,
    );
  }
};

export const config = { path: "/api/meetings" };
