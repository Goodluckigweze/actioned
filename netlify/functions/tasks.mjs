// Tasks API: add an action to a meeting, tick one done or not
// done, or remove one. Every change is written to Netlify Database
// straight away, so the board a visitor comes back to is the board
// they left.

import { getStore } from "../../lib/store.mjs";
import {
  validateBoard,
  validateId,
  validateTaskInput,
  validateTaskPatch,
} from "../../lib/validate.mjs";

function json(body, status = 200) {
  return Response.json(body, { status });
}

export default async (req) => {
  const url = new URL(req.url);
  try {
    const store = await getStore();

    if (req.method === "POST") {
      const input = await req.json().catch(() => null);
      const { value, error } = validateTaskInput(input);
      if (error) return json({ error }, 400);
      const task = await store.addTask(value);
      if (!task) return json({ error: "That meeting was not found." }, 404);
      return json({ task }, 201);
    }

    if (req.method === "PATCH") {
      const input = await req.json().catch(() => null);
      const { value, error } = validateTaskPatch(input);
      if (error) return json({ error }, 400);
      const task = await store.setTaskDone(value.board, value.id, value.done);
      if (!task) return json({ error: "That action was not found." }, 404);
      return json({ task });
    }

    if (req.method === "DELETE") {
      const board = url.searchParams.get("board");
      const boardError = validateBoard(board);
      if (boardError) return json({ error: boardError }, 400);
      const id = validateId(url.searchParams.get("id"));
      if (id.error) return json({ error: id.error }, 400);
      const deleted = await store.deleteTask(board, id.value);
      if (!deleted) return json({ error: "That action was not found." }, 404);
      return json({ deleted: true });
    }

    return json({ error: "Method not allowed." }, 405);
  } catch (error) {
    console.error("tasks function failed:", error);
    return json(
      { error: "Something went wrong on our side. Please try again." },
      500,
    );
  }
};

export const config = { path: "/api/tasks" };
