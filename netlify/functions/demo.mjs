// Demo seeding: loads the built-in demo workspace (three linked
// meetings forming one project arc) into the shared demo board (id
// "demo") the first time it is asked for, then returns the board
// summaries and the workspace roll-up, so one click shows the whole
// system: board, decisions log, owners and due watch.

import { getStore, seedDemo } from "../../lib/store.mjs";
import { DEMO_BOARD } from "../../lib/demo-data.mjs";

export default async (req) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed." }, { status: 405 });
  }
  try {
    const store = await getStore();
    const { meetings, workspace } = await seedDemo(store);
    return Response.json({
      board: DEMO_BOARD,
      meetings,
      workspace,
      store: store.name,
    });
  } catch (error) {
    console.error("demo function failed:", error);
    return Response.json(
      { error: "The demo workspace could not be loaded. Please try again." },
      { status: 500 },
    );
  }
};

export const config = { path: "/api/demo" };
