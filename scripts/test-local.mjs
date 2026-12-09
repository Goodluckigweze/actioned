// End-to-end local test for Actioned.
//
// Starts the real local server (real function handlers, local JSON
// store, stub extraction) on a test port with a throwaway store
// file, then exercises the whole product over HTTP:
//   page load, demo workspace seeding (three linked meetings) and
//   its idempotency, extraction shape including open questions,
//   stub honesty (owners, dates, decisions and questions are only
//   ever quoted from the notes), validation rejections, task add,
//   toggle and delete persistence, meeting deletion with cascade,
//   progress figures cross-checked against an independent
//   recomputation from the stored rows, the workspace roll-up
//   (summary, decisions log, owners) cross-checked the same way,
//   and the due watch classified against dates computed from the
//   test's own clock.
//
// Usage: npm test

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO_MEETINGS } from "../lib/demo-data.mjs";
import { NOTES_MAX_LENGTH } from "../lib/validate.mjs";

const projectRoot = path.dirname(
  fileURLToPath(new URL("../package.json", import.meta.url)),
);
const PORT = 8978;
const BASE = `http://localhost:${PORT}`;
const BOARD = "test-board";
const DUE_BOARD = "due-board";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL  ${name}${detail ? ` :: ${detail}` : ""}`);
  }
}

async function call(method, route, body) {
  const response = await fetch(`${BASE}${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Non-JSON response (the HTML page).
  }
  return { status: response.status, data, text };
}

async function waitForServer(child) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early with code ${child.exitCode}`);
    }
    try {
      const response = await fetch(`${BASE}/`);
      if (response.ok) return;
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Server did not start in time.");
}

function normalise(text) {
  return text.replace(/\s+/g, " ").trim();
}

// Independent recomputation of progress, written separately from
// lib/progress.mjs on purpose, so the two can disagree and be caught.
function recomputeProgress(tasks) {
  const total = tasks.length;
  const done = tasks.filter((t) => t.done === true).length;
  return {
    total,
    done,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
    label: `${done} of ${total} ${total === 1 ? "action" : "actions"} done`,
  };
}

function progressMatches(actual, tasks) {
  const expected = recomputeProgress(tasks);
  return (
    actual.total === expected.total &&
    actual.done === expected.done &&
    actual.percent === expected.percent &&
    actual.label === expected.label
  );
}

// The stub honesty contract: every owner, due hint, decision and
// question in a stub extraction must be a verbatim substring of the
// notes, or the fixed fallback wording.
function checkStubHonesty(name, notes, meeting) {
  const haystack = normalise(notes);
  let honest = true;
  for (const task of meeting.tasks) {
    if (task.owner !== "Unassigned" && !haystack.includes(task.owner)) {
      honest = false;
    }
    if (task.due !== "No date given" && !haystack.includes(task.due)) {
      honest = false;
    }
    if (!haystack.includes(normalise(task.text))) {
      honest = false;
    }
  }
  for (const decision of meeting.decisions) {
    if (!haystack.includes(normalise(decision))) honest = false;
  }
  for (const question of meeting.questions) {
    if (!haystack.includes(normalise(question))) honest = false;
  }
  if (
    meeting.dateLabel !== "No date given" &&
    !haystack.includes(meeting.dateLabel)
  ) {
    honest = false;
  }
  check(name, honest, JSON.stringify(meeting, null, 2));
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function dayMonth(date) {
  return `${date.getUTCDate()} ${MONTH_NAMES[date.getUTCMonth()]}`;
}

function daysFromNow(days) {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return dayMonth(date);
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "actioned-test-"));
const storePath = path.join(tmpDir, "store.json");

const child = spawn("node", ["scripts/local-server.mjs"], {
  cwd: projectRoot,
  env: {
    ...process.env,
    PORT: String(PORT),
    LOCAL_STORE: "1",
    AI_STUB: "1",
    LOCAL_STORE_PATH: storePath,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
child.stderr.on("data", (chunk) => process.stderr.write(chunk));

try {
  await waitForServer(child);

  // Page and assets
  const page = await call("GET", "/");
  check("page loads", page.status === 200 && page.text.includes("Actioned"));
  const css = await call("GET", "/styles.css");
  check("stylesheet loads", css.status === 200);
  const js = await call("GET", "/app.js");
  check("app script loads", js.status === 200);

  // Board switching contract. The harness speaks HTTP only and
  // cannot click through the page, so these checks pin the halves
  // of the contract a browser relies on: the demo banner starts
  // hidden in the markup, the stylesheet keeps the hidden
  // attribute authoritative over the banner's flex display rule
  // (the flex rule on its own kept the banner on screen after
  // returning to the visitor's own board, which is the bug these
  // checks guard), the script drives the banner from the viewed
  // board in one place, and the extract action refuses to create
  // a meeting while the demo workspace is on screen.
  check(
    "demo banner starts hidden in the page",
    page.text.includes('id="demoBanner" class="demo-banner" hidden'),
  );
  check(
    "stylesheet keeps the hidden attribute authoritative",
    css.status === 200 &&
      /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/.test(css.text),
  );
  check(
    "app script drives the banner from the viewed board in one place",
    js.status === 200 &&
      js.text.includes("demoBanner.hidden = board !== DEMO_BOARD"),
  );
  check(
    "app script blocks meeting creation in the demo workspace",
    js.text.includes(
      "You are viewing the demo workspace, which is read only.",
    ),
  );

  // ------------------------------------------------------------------
  // Demo workspace: three linked meetings
  // ------------------------------------------------------------------
  const demo1 = await call("POST", "/api/demo");
  check("demo seeding returns 200", demo1.status === 200);
  check(
    "demo workspace holds three meetings",
    demo1.data.meetings.length === 3,
    `count=${demo1.data.meetings.length}`,
  );
  const demoTitles = demo1.data.meetings.map((m) => m.title).sort();
  check(
    "demo meetings are the launch arc",
    JSON.stringify(demoTitles) ===
      JSON.stringify(DEMO_MEETINGS.map((m) => m.title).sort()),
    JSON.stringify(demoTitles),
  );
  const demoWs = demo1.data.workspace;
  check(
    "demo workspace summary counts the whole arc",
    demoWs.summary.meetings === 3 &&
      demoWs.summary.decisions === 8 &&
      demoWs.summary.questions === 4 &&
      demoWs.summary.actionsTotal === 13 &&
      demoWs.summary.actionsDone === 5 &&
      demoWs.summary.actionsOpen === 8,
    JSON.stringify(demoWs.summary),
  );
  check(
    "demo decisions log spans all three meetings",
    demoWs.decisionsLog.length === 8 &&
      new Set(demoWs.decisionsLog.map((d) => d.meetingTitle)).size === 3,
    `entries=${demoWs.decisionsLog.length}`,
  );
  const amara = demoWs.owners.find((o) => o.owner === "Amara");
  const tom = demoWs.owners.find((o) => o.owner === "Tom");
  check(
    "demo owner roll-up is right for Amara and Tom",
    amara.open === 2 && amara.done === 2 && amara.total === 4 &&
      tom.open === 3 && tom.done === 0 && tom.total === 3,
    JSON.stringify(demoWs.owners),
  );
  const nowMs = Date.now();
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  check(
    "demo due watch items are open and correctly bucketed",
    demoWs.dueWatch.overdue.every(
      (t) => !t.done && new Date(t.dueWhen).getTime() < nowMs,
    ) &&
      demoWs.dueWatch.dueThisWeek.every(
        (t) =>
          !t.done &&
          new Date(t.dueWhen).getTime() >= nowMs - 24 * 60 * 60 * 1000 &&
          new Date(t.dueWhen).getTime() <= nowMs + weekMs,
      ),
    JSON.stringify(demoWs.dueWatch, null, 2),
  );

  const demo2 = await call("POST", "/api/demo");
  check(
    "demo seeding is idempotent",
    JSON.stringify(demo2.data.meetings.map((m) => m.id)) ===
      JSON.stringify(demo1.data.meetings.map((m) => m.id)),
  );
  const demoBoard = await call("GET", "/api/meetings?board=demo");
  check(
    "demo board still holds exactly three meetings",
    demoBoard.data.meetings.length === 3,
  );

  // ------------------------------------------------------------------
  // Extraction of fresh notes, including open questions
  // ------------------------------------------------------------------
  const notes = [
    "Supplier call with Northwind",
    "Thursday 11 December 2026, by phone",
    "",
    "We agreed to renew the contract for one more year.",
    "We decided that invoices move to monthly billing.",
    "",
    "Do we stay with the current supplier for the support contract?",
    "The renewal price is to be confirmed.",
    "",
    "Actions",
    "Sofia to send the signed contract by Monday 15 December.",
    "Liam will chase the outstanding payment.",
    "Book the follow up call.",
  ].join("\n");
  const extracted = await call("POST", "/api/extract", {
    board: BOARD,
    notes,
  });
  check("extraction returns 201", extracted.status === 201, JSON.stringify(extracted.data));
  const meeting = extracted.data.meeting;
  check("extraction source is the local stub", meeting.source === "local-stub");
  check(
    "extraction title comes from the first line",
    meeting.title === "Supplier call with Northwind",
    meeting.title,
  );
  check(
    "extraction date is quoted from the notes",
    meeting.dateLabel === "Thursday 11 December 2026",
    meeting.dateLabel,
  );
  check(
    "extraction found both decisions",
    meeting.decisions.length === 2,
    JSON.stringify(meeting.decisions),
  );
  check(
    "extraction found both open questions",
    meeting.questions.length === 2,
    JSON.stringify(meeting.questions),
  );
  check(
    "extraction found three actions",
    meeting.tasks.length === 3,
    JSON.stringify(meeting.tasks),
  );
  const sofia = meeting.tasks.find((t) => t.owner === "Sofia");
  check(
    "named owner and by-date are captured",
    Boolean(sofia) && sofia.due === "Monday 15 December",
    JSON.stringify(sofia),
  );
  const liam = meeting.tasks.find((t) => t.owner === "Liam");
  check(
    "action without a date gets the honest fallback",
    Boolean(liam) && liam.due === "No date given",
  );
  checkStubHonesty("stub output only quotes the notes", notes, meeting);
  check(
    "extracted progress matches recomputation",
    progressMatches(meeting.progress, meeting.tasks),
  );

  const refetched = await call(
    "GET",
    `/api/meetings?board=${BOARD}&id=${meeting.id}`,
  );
  check(
    "questions persist on refetch",
    refetched.data.meeting.questions.length === 2 &&
      refetched.data.meeting.decisions.length === 2,
  );

  // Notes with no owners and no dates at all
  const bareNotes = [
    "Quick catch up",
    "",
    "We decided to pause the migration until January.",
    "",
    "Actions",
    "Update the runbook.",
    "Check the backup schedule.",
  ].join("\n");
  const bare = await call("POST", "/api/extract", {
    board: BOARD,
    notes: bareNotes,
  });
  check("bare extraction returns 201", bare.status === 201);
  check(
    "bare extraction found both ownerless actions",
    bare.data.meeting.tasks.length === 2,
    JSON.stringify(bare.data.meeting.tasks),
  );
  check(
    "owners default to Unassigned, never invented",
    bare.data.meeting.tasks.every((t) => t.owner === "Unassigned"),
    JSON.stringify(bare.data.meeting.tasks),
  );
  check(
    "no questions are invented for settled notes",
    bare.data.meeting.questions.length === 0,
    JSON.stringify(bare.data.meeting.questions),
  );
  check(
    "missing meeting date stays No date given",
    bare.data.meeting.dateLabel === "No date given",
  );
  checkStubHonesty("bare stub output only quotes the notes", bareNotes, bare.data.meeting);

  // Ordinary prose notes: one paragraph, no labels, no section
  // headers. The stub must still split the note into its sentences
  // and find the decision, the owned action and the open question,
  // instead of quoting the whole paragraph as one decision.
  const proseNotes =
    "We decided to move the weekly meeting to Tuesday mornings. " +
    "Jon to share the updated project plan by Friday 11 December. " +
    "Should we move the client review to January?";
  const prose = await call("POST", "/api/extract", {
    board: "prose-board",
    notes: proseNotes,
  });
  check("prose extraction returns 201", prose.status === 201, JSON.stringify(prose.data));
  const proseMeeting = prose.data.meeting;
  check(
    "prose decision is the Tuesday sentence alone",
    proseMeeting.decisions.length === 1 &&
      proseMeeting.decisions[0].includes(
        "move the weekly meeting to Tuesday mornings",
      ),
    JSON.stringify(proseMeeting.decisions),
  );
  check(
    "prose action carries owner Jon and the Friday date",
    proseMeeting.tasks.length === 1 &&
      proseMeeting.tasks[0].owner === "Jon" &&
      proseMeeting.tasks[0].due === "Friday 11 December" &&
      proseMeeting.tasks[0].text.includes("share the updated project plan"),
    JSON.stringify(proseMeeting.tasks),
  );
  check(
    "prose question stays open",
    proseMeeting.questions.length === 1 &&
      proseMeeting.questions[0].includes("client review to January"),
    JSON.stringify(proseMeeting.questions),
  );
  checkStubHonesty("prose stub output only quotes the notes", proseNotes, proseMeeting);

  // The same content with explicit labels. The labels steer the
  // buckets, and a label word must never leak into the output as an
  // owner (the old stub returned an action owned by "Decision").
  const labelledNotes =
    "Decision: We decided to move the weekly meeting to Tuesday mornings. " +
    "Action: Jon to share the updated project plan by Friday 11 December. " +
    "Question: Should we move the client review to January?";
  const labelled = await call("POST", "/api/extract", {
    board: "prose-board",
    notes: labelledNotes,
  });
  check("labelled extraction returns 201", labelled.status === 201, JSON.stringify(labelled.data));
  const labelledMeeting = labelled.data.meeting;
  check(
    "labelled decision is the Tuesday sentence alone",
    labelledMeeting.decisions.length === 1 &&
      labelledMeeting.decisions[0].includes(
        "move the weekly meeting to Tuesday mornings",
      ),
    JSON.stringify(labelledMeeting.decisions),
  );
  check(
    "labelled action keeps owner Jon, not the label",
    labelledMeeting.tasks.length === 1 &&
      labelledMeeting.tasks[0].owner === "Jon" &&
      labelledMeeting.tasks[0].due === "Friday 11 December",
    JSON.stringify(labelledMeeting.tasks),
  );
  check(
    "labelled question stays open",
    labelledMeeting.questions.length === 1 &&
      labelledMeeting.questions[0].includes("client review to January"),
    JSON.stringify(labelledMeeting.questions),
  );
  checkStubHonesty("labelled stub output only quotes the notes", labelledNotes, labelledMeeting);

  // Validation rejections
  const emptyNotes = await call("POST", "/api/extract", {
    board: BOARD,
    notes: "   ",
  });
  check("empty notes rejected with 400", emptyNotes.status === 400);
  const missingNotes = await call("POST", "/api/extract", { board: BOARD });
  check("missing notes rejected with 400", missingNotes.status === 400);
  const oversized = await call("POST", "/api/extract", {
    board: BOARD,
    notes: "x".repeat(NOTES_MAX_LENGTH + 1),
  });
  check("oversized notes rejected with 400", oversized.status === 400);
  const badBoard = await call("POST", "/api/extract", {
    board: "not a board!",
    notes,
  });
  check("bad board id rejected with 400", badBoard.status === 400);
  const badWorkspace = await call("GET", "/api/workspace?board=not a board!");
  check("bad workspace board rejected with 400", badWorkspace.status === 400);
  const noContent = await call("POST", "/api/extract", {
    board: BOARD,
    notes: "Just a chat about the weather and the weekend, nothing agreed.",
  });
  check(
    "notes with nothing extractable rejected with 422",
    noContent.status === 422,
    `status=${noContent.status}`,
  );

  // ------------------------------------------------------------------
  // Task add, toggle, delete: persistence through the API
  // ------------------------------------------------------------------
  const added = await call("POST", "/api/tasks", {
    board: BOARD,
    meetingId: meeting.id,
    text: "Email the summary to the whole team",
    owner: "",
    due: "",
  });
  check("task add returns 201", added.status === 201, JSON.stringify(added.data));
  check(
    "blank owner and due fall back honestly",
    added.data.task.owner === "Unassigned" &&
      added.data.task.due === "No date given",
  );

  const afterAdd = await call(
    "GET",
    `/api/meetings?board=${BOARD}&id=${meeting.id}`,
  );
  check(
    "added task persists on refetch",
    afterAdd.data.meeting.tasks.some((t) => t.id === added.data.task.id),
  );
  check(
    "progress after add matches recomputation",
    progressMatches(afterAdd.data.meeting.progress, afterAdd.data.meeting.tasks),
  );

  const toggled = await call("PATCH", "/api/tasks", {
    board: BOARD,
    id: added.data.task.id,
    done: true,
  });
  check(
    "task toggle returns the updated task",
    toggled.status === 200 && toggled.data.task.done === true,
  );
  const afterToggle = await call(
    "GET",
    `/api/meetings?board=${BOARD}&id=${meeting.id}`,
  );
  check(
    "toggle persists on refetch",
    afterToggle.data.meeting.tasks.find((t) => t.id === added.data.task.id)
      .done === true,
  );
  check(
    "progress after toggle matches recomputation",
    progressMatches(
      afterToggle.data.meeting.progress,
      afterToggle.data.meeting.tasks,
    ),
  );

  const wsAfterToggle = await call("GET", `/api/workspace?board=${BOARD}`);
  const unassigned = wsAfterToggle.data.workspace.owners.find(
    (o) => o.owner === "Unassigned",
  );
  check(
    "workspace owner roll-up reflects the toggle",
    unassigned && unassigned.done === 1 && unassigned.open === 3,
    JSON.stringify(wsAfterToggle.data.workspace.owners),
  );
  check(
    "workspace summary counts both meetings and their contents",
    wsAfterToggle.data.workspace.summary.meetings === 2 &&
      wsAfterToggle.data.workspace.summary.decisions === 3 &&
      wsAfterToggle.data.workspace.summary.questions === 2 &&
      wsAfterToggle.data.workspace.summary.actionsTotal === 6 &&
      wsAfterToggle.data.workspace.summary.actionsDone === 1,
    JSON.stringify(wsAfterToggle.data.workspace.summary),
  );
  check(
    "workspace decisions log carries meeting titles",
    wsAfterToggle.data.workspace.decisionsLog.some(
      (d) =>
        d.meetingTitle === "Supplier call with Northwind" &&
        d.text.includes("renew the contract"),
    ),
    JSON.stringify(wsAfterToggle.data.workspace.decisionsLog),
  );

  const badToggle = await call("PATCH", "/api/tasks", {
    board: BOARD,
    id: added.data.task.id,
    done: "yes",
  });
  check("non-boolean toggle rejected with 400", badToggle.status === 400);
  const shortTask = await call("POST", "/api/tasks", {
    board: BOARD,
    meetingId: meeting.id,
    text: "no",
  });
  check("too-short task text rejected with 400", shortTask.status === 400);
  const orphanTask = await call("POST", "/api/tasks", {
    board: BOARD,
    meetingId: 999999,
    text: "A perfectly reasonable action",
  });
  check("task for a missing meeting returns 404", orphanTask.status === 404);

  const removedTask = await call(
    "DELETE",
    `/api/tasks?board=${BOARD}&id=${added.data.task.id}`,
  );
  check("task delete returns 200", removedTask.status === 200);
  const afterRemove = await call(
    "GET",
    `/api/meetings?board=${BOARD}&id=${meeting.id}`,
  );
  check(
    "deleted task is gone on refetch",
    !afterRemove.data.meeting.tasks.some((t) => t.id === added.data.task.id),
  );
  check(
    "progress after delete matches recomputation",
    progressMatches(
      afterRemove.data.meeting.progress,
      afterRemove.data.meeting.tasks,
    ),
  );

  // ------------------------------------------------------------------
  // Due watch, classified against the test's own clock
  // ------------------------------------------------------------------
  const dueNotes = [
    "Due watch test meeting",
    dayMonth(new Date()),
    "",
    "We decided to test the due watch properly.",
    "",
    "Actions",
    `Alex to submit the form by ${daysFromNow(-1)}.`,
    `Alex to book the room by ${daysFromNow(3)}.`,
    `Alex to plan the roadmap by ${daysFromNow(30)}.`,
    `Alex to file the receipts by ${daysFromNow(-1)}.`,
  ].join("\n");
  const dueExtract = await call("POST", "/api/extract", {
    board: DUE_BOARD,
    notes: dueNotes,
  });
  check("due watch extraction returns 201", dueExtract.status === 201);
  checkStubHonesty("due stub output only quotes the notes", dueNotes, dueExtract.data.meeting);

  const dueWs1 = await call("GET", `/api/workspace?board=${DUE_BOARD}`);
  const overdueTexts = dueWs1.data.workspace.dueWatch.overdue.map((t) => t.text);
  const weekTexts = dueWs1.data.workspace.dueWatch.dueThisWeek.map((t) => t.text);
  check(
    "yesterday's actions are overdue",
    overdueTexts.some((t) => t.includes("submit the form")) &&
      overdueTexts.some((t) => t.includes("file the receipts")),
    JSON.stringify(overdueTexts),
  );
  check(
    "the action due in three days is due this week",
    weekTexts.some((t) => t.includes("book the room")),
    JSON.stringify(weekTexts),
  );
  check(
    "the action due in thirty days is in neither bucket",
    !overdueTexts.some((t) => t.includes("roadmap")) &&
      !weekTexts.some((t) => t.includes("roadmap")),
  );

  const receipts = dueExtract.data.meeting.tasks.find((t) =>
    t.text.includes("file the receipts"),
  );
  await call("PATCH", "/api/tasks", {
    board: DUE_BOARD,
    id: receipts.id,
    done: true,
  });
  const dueWs2 = await call("GET", `/api/workspace?board=${DUE_BOARD}`);
  check(
    "a completed action leaves the overdue list",
    !dueWs2.data.workspace.dueWatch.overdue.some((t) =>
      t.text.includes("file the receipts"),
    ) &&
      dueWs2.data.workspace.dueWatch.overdue.some((t) =>
        t.text.includes("submit the form"),
      ),
    JSON.stringify(dueWs2.data.workspace.dueWatch.overdue),
  );

  // ------------------------------------------------------------------
  // Board listing: summary progress cross-checked against details
  // ------------------------------------------------------------------
  const boardList = await call("GET", `/api/meetings?board=${BOARD}`);
  check(
    "board lists both extracted meetings",
    boardList.data.meetings.length === 2,
    `count=${boardList.data.meetings.length}`,
  );
  for (const summary of boardList.data.meetings) {
    const detail = await call(
      "GET",
      `/api/meetings?board=${BOARD}&id=${summary.id}`,
    );
    check(
      `summary progress matches the stored rows (${summary.title})`,
      progressMatches(summary.progress, detail.data.meeting.tasks) &&
        progressMatches(detail.data.meeting.progress, detail.data.meeting.tasks),
    );
    check(
      `summary counts match the detail (${summary.title})`,
      summary.decisionsCount === detail.data.meeting.decisions.length &&
        summary.questionsCount === detail.data.meeting.questions.length,
    );
  }

  // ------------------------------------------------------------------
  // Meeting deletion cascades to decisions, questions and tasks
  // ------------------------------------------------------------------
  const deletedMeeting = await call(
    "DELETE",
    `/api/meetings?board=${BOARD}&id=${meeting.id}`,
  );
  check("meeting delete returns 200", deletedMeeting.status === 200);
  const goneMeeting = await call(
    "GET",
    `/api/meetings?board=${BOARD}&id=${meeting.id}`,
  );
  check("deleted meeting returns 404", goneMeeting.status === 404);
  const orphanToggle = await call("PATCH", "/api/tasks", {
    board: BOARD,
    id: sofia.id,
    done: true,
  });
  check(
    "tasks of a deleted meeting are gone too",
    orphanToggle.status === 404,
    `status=${orphanToggle.status}`,
  );
  const wsAfterDelete = await call("GET", `/api/workspace?board=${BOARD}`);
  check(
    "decisions of a deleted meeting leave the log",
    !wsAfterDelete.data.workspace.decisionsLog.some((d) =>
      d.text.includes("renew the contract"),
    ) && wsAfterDelete.data.workspace.summary.meetings === 1,
    JSON.stringify(wsAfterDelete.data.workspace.summary),
  );
  const boardAfterDelete = await call("GET", `/api/meetings?board=${BOARD}`);
  check(
    "board holds one meeting after deletion",
    boardAfterDelete.data.meetings.length === 1,
  );

  // Method handling
  const wrongMethod = await call("PUT", "/api/meetings", {});
  check("unsupported method returns 405", wrongMethod.status === 405);

  // A gateway failure falls back to the local stub. The gateway is
  // marked available here, but its endpoint is unreachable.
  process.env.OPENAI_BASE_URL = "http://127.0.0.1:8999/v1";
  process.env.OPENAI_API_KEY = "test-key";
  delete process.env.AI_STUB;
  const { extractMeeting } = await import("../lib/extract.mjs");
  const gatewayFallback = await extractMeeting(notes);
  check(
    "forced gateway failure returns a local stub extraction",
    gatewayFallback.source === "local-stub",
    JSON.stringify(gatewayFallback),
  );
  check(
    "forced gateway failure returns a complete extraction",
    gatewayFallback.title === "Supplier call with Northwind" &&
      gatewayFallback.decisions.length === 2 &&
      gatewayFallback.questions.length === 2 &&
      gatewayFallback.tasks.length === 3,
    JSON.stringify(gatewayFallback),
  );
} finally {
  child.kill("SIGTERM");
  await fs.rm(tmpDir, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
