// Storage layer for Actioned.
//
// Two backends behind one interface:
//
// 1. Netlify Database (the live path). Uses the official
//    @netlify/database client, whose presence in package.json is what
//    makes Netlify provision the database. The schema also ships as a
//    migration in netlify/database/migrations, which Netlify applies
//    on deploy; the CREATE TABLE IF NOT EXISTS below is a safety net.
//    The schema is relational: meetings, decisions, questions and
//    tasks are separate tables joined by meeting_id, and the board
//    summaries and workspace roll-ups (counts, per-owner totals, the
//    decisions log) are aggregated in SQL, not in the browser.
//
// 2. Local JSON file (the local path). Used when LOCAL_STORE=1, or
//    automatically when no database connection exists, so the whole
//    app can be run and tested on a laptop with no Netlify account.
//    Data lives in .local-data/store.json and never leaves the machine.
//    It mirrors the same relational shape in memory and produces
//    identical results.
//
// Selection: LOCAL_STORE=1 forces the local backend. Otherwise the
// database backend is tried first and the local backend is the
// fallback if no connection is available.
//
// A "board" is one visitor's set of meetings, identified by an id the
// browser generates and keeps in local storage. There are no accounts.

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO_BOARD, DEMO_MEETINGS } from "./demo-data.mjs";
import { progressFromCounts } from "./progress.mjs";
import { buildDueWatch } from "./due.mjs";

const projectRoot = path.dirname(
  fileURLToPath(new URL("../package.json", import.meta.url)),
);
const localFile =
  process.env.LOCAL_STORE_PATH ||
  path.join(projectRoot, ".local-data", "store.json");

function iso(value) {
  return value instanceof Date ? value.toISOString() : String(value);
}

function normaliseTask(row) {
  return {
    id: Number(row.id),
    board: row.board,
    meetingId: Number(row.meeting_id ?? row.meetingId),
    text: row.text,
    owner: row.owner,
    due: row.due,
    done: Boolean(row.done),
    position: Number(row.position || 0),
    created_at: iso(row.created_at),
  };
}

function summaryFromCounts(row) {
  const tasksTotal = Number(row.tasks_total ?? row.tasksTotal ?? 0);
  const tasksDone = Number(row.tasks_done ?? row.tasksDone ?? 0);
  return {
    id: Number(row.id),
    board: row.board,
    title: row.title,
    dateLabel: row.date_label ?? row.dateLabel,
    source: row.source,
    created_at: iso(row.created_at),
    decisionsCount: Number(row.decisions_count ?? row.decisionsCount ?? 0),
    questionsCount: Number(row.questions_count ?? row.questionsCount ?? 0),
    progress: progressFromCounts(tasksTotal, tasksDone),
  };
}

function fullMeeting(row, decisions, questions, tasks) {
  return {
    id: Number(row.id),
    board: row.board,
    title: row.title,
    dateLabel: row.date_label ?? row.dateLabel,
    notes: row.notes,
    source: row.source,
    created_at: iso(row.created_at),
    decisions,
    questions,
    tasks,
  };
}

// ---------------------------------------------------------------------------
// Netlify Database backend
// ---------------------------------------------------------------------------

let dbClientPromise = null;

async function getDb() {
  if (!dbClientPromise) {
    dbClientPromise = (async () => {
      const { getDatabase } = await import("@netlify/database");
      const db = getDatabase();
      await db.sql`
        CREATE TABLE IF NOT EXISTS meetings (
          id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          board TEXT NOT NULL,
          title TEXT NOT NULL,
          date_label TEXT NOT NULL DEFAULT 'No date given',
          notes TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'ai-gateway',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await db.sql`
        CREATE TABLE IF NOT EXISTS decisions (
          id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          board TEXT NOT NULL,
          meeting_id BIGINT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
          text TEXT NOT NULL,
          position INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await db.sql`
        CREATE TABLE IF NOT EXISTS questions (
          id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          board TEXT NOT NULL,
          meeting_id BIGINT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
          text TEXT NOT NULL,
          position INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await db.sql`
        CREATE TABLE IF NOT EXISTS tasks (
          id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          board TEXT NOT NULL,
          meeting_id BIGINT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
          text TEXT NOT NULL,
          owner TEXT NOT NULL DEFAULT 'Unassigned',
          due TEXT NOT NULL DEFAULT 'No date given',
          done BOOLEAN NOT NULL DEFAULT false,
          position INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await db.sql`
        CREATE INDEX IF NOT EXISTS meetings_board_idx ON meetings (board, id)
      `;
      await db.sql`
        CREATE INDEX IF NOT EXISTS decisions_meeting_idx ON decisions (meeting_id, position, id)
      `;
      await db.sql`
        CREATE INDEX IF NOT EXISTS questions_meeting_idx ON questions (meeting_id, position, id)
      `;
      await db.sql`
        CREATE INDEX IF NOT EXISTS tasks_meeting_idx ON tasks (meeting_id, position, id)
      `;
      await db.sql`
        CREATE INDEX IF NOT EXISTS tasks_board_idx ON tasks (board, id)
      `;
      return db;
    })();
  }
  return dbClientPromise;
}

// Table names cannot be passed as query parameters, so each child
// table gets its own literal query.
const CHILD_QUERIES = {
  decisions: (db, meetingId) => db.sql`
    SELECT text FROM decisions WHERE meeting_id = ${meetingId} ORDER BY position, id
  `,
  questions: (db, meetingId) => db.sql`
    SELECT text FROM questions WHERE meeting_id = ${meetingId} ORDER BY position, id
  `,
};

async function dbChildren(db, table, meetingId) {
  const rows = await CHILD_QUERIES[table](db, meetingId);
  return rows.map((r) => r.text);
}

const databaseStore = {
  name: "netlify-database",
  async createMeeting({ board, title, dateLabel, notes, decisions, questions, tasks, source }) {
    const db = await getDb();
    const rows = await db.sql`
      INSERT INTO meetings (board, title, date_label, notes, source)
      VALUES (${board}, ${title}, ${dateLabel}, ${notes}, ${source})
      RETURNING id, board, title, date_label, notes, source, created_at
    `;
    const meetingRow = rows[0];
    for (const [index, text] of (decisions || []).entries()) {
      await db.sql`
        INSERT INTO decisions (board, meeting_id, text, position)
        VALUES (${board}, ${meetingRow.id}, ${text}, ${index})
      `;
    }
    for (const [index, text] of (questions || []).entries()) {
      await db.sql`
        INSERT INTO questions (board, meeting_id, text, position)
        VALUES (${board}, ${meetingRow.id}, ${text}, ${index})
      `;
    }
    const createdTasks = [];
    for (const [index, task] of (tasks || []).entries()) {
      const taskRows = await db.sql`
        INSERT INTO tasks (board, meeting_id, text, owner, due, done, position)
        VALUES (${board}, ${meetingRow.id}, ${task.text}, ${task.owner || "Unassigned"}, ${task.due || "No date given"}, ${Boolean(task.done)}, ${index})
        RETURNING id, board, meeting_id, text, owner, due, done, position, created_at
      `;
      createdTasks.push(normaliseTask(taskRows[0]));
    }
    return fullMeeting(
      meetingRow,
      decisions || [],
      questions || [],
      createdTasks,
    );
  },
  async listMeetings(board) {
    const db = await getDb();
    const rows = await db.sql`
      SELECT m.id, m.board, m.title, m.date_label, m.source, m.created_at,
        (SELECT COUNT(*) FROM decisions d WHERE d.meeting_id = m.id) AS decisions_count,
        (SELECT COUNT(*) FROM questions q WHERE q.meeting_id = m.id) AS questions_count,
        COUNT(t.id) AS tasks_total,
        COUNT(t.id) FILTER (WHERE t.done) AS tasks_done
      FROM meetings m
      LEFT JOIN tasks t ON t.meeting_id = m.id
      WHERE m.board = ${board}
      GROUP BY m.id
      ORDER BY m.id DESC
    `;
    return rows.map(summaryFromCounts);
  },
  async getMeeting(board, id) {
    const db = await getDb();
    const rows = await db.sql`
      SELECT id, board, title, date_label, notes, source, created_at
      FROM meetings WHERE board = ${board} AND id = ${id}
    `;
    if (rows.length === 0) return null;
    const taskRows = await db.sql`
      SELECT id, board, meeting_id, text, owner, due, done, position, created_at
      FROM tasks WHERE meeting_id = ${rows[0].id} ORDER BY position, id
    `;
    return fullMeeting(
      rows[0],
      await dbChildren(db, "decisions", rows[0].id),
      await dbChildren(db, "questions", rows[0].id),
      taskRows.map(normaliseTask),
    );
  },
  async deleteMeeting(board, id) {
    const db = await getDb();
    const rows = await db.sql`
      DELETE FROM meetings WHERE board = ${board} AND id = ${id} RETURNING id
    `;
    return rows.length > 0;
  },
  async addTask({ board, meetingId, text, owner, due }) {
    const db = await getDb();
    const meeting = await this.getMeeting(board, meetingId);
    if (!meeting) return null;
    const position =
      meeting.tasks.length === 0
        ? 0
        : Math.max(...meeting.tasks.map((t) => t.position)) + 1;
    const rows = await db.sql`
      INSERT INTO tasks (board, meeting_id, text, owner, due, done, position)
      VALUES (${board}, ${meetingId}, ${text}, ${owner}, ${due}, false, ${position})
      RETURNING id, board, meeting_id, text, owner, due, done, position, created_at
    `;
    return normaliseTask(rows[0]);
  },
  async setTaskDone(board, id, done) {
    const db = await getDb();
    const rows = await db.sql`
      UPDATE tasks SET done = ${done}
      WHERE board = ${board} AND id = ${id}
      RETURNING id, board, meeting_id, text, owner, due, done, position, created_at
    `;
    return rows.length === 0 ? null : normaliseTask(rows[0]);
  },
  async deleteTask(board, id) {
    const db = await getDb();
    const rows = await db.sql`
      DELETE FROM tasks WHERE board = ${board} AND id = ${id} RETURNING id
    `;
    return rows.length > 0;
  },
  async getWorkspace(board) {
    const db = await getDb();
    const summaryRows = await db.sql`
      SELECT
        (SELECT COUNT(*) FROM meetings WHERE board = ${board}) AS meetings,
        (SELECT COUNT(*) FROM decisions WHERE board = ${board}) AS decisions,
        (SELECT COUNT(*) FROM questions WHERE board = ${board}) AS questions,
        (SELECT COUNT(*) FROM tasks WHERE board = ${board}) AS actions_total,
        (SELECT COUNT(*) FROM tasks WHERE board = ${board} AND done) AS actions_done
    `;
    const s = summaryRows[0];
    const actionsTotal = Number(s.actions_total || 0);
    const actionsDone = Number(s.actions_done || 0);

    const decisionRows = await db.sql`
      SELECT d.id, d.text, d.meeting_id, m.title AS meeting_title, m.date_label
      FROM decisions d
      JOIN meetings m ON m.id = d.meeting_id
      WHERE d.board = ${board}
      ORDER BY m.id DESC, d.position ASC
    `;
    const ownerRows = await db.sql`
      SELECT owner,
        COUNT(*) FILTER (WHERE NOT done) AS open,
        COUNT(*) FILTER (WHERE done) AS done,
        COUNT(*) AS total
      FROM tasks WHERE board = ${board}
      GROUP BY owner
      ORDER BY open DESC, owner ASC
    `;
    const openRows = await db.sql`
      SELECT t.id, t.board, t.text, t.owner, t.due, t.done, t.meeting_id, m.title AS meeting_title
      FROM tasks t
      JOIN meetings m ON m.id = t.meeting_id
      WHERE t.board = ${board} AND t.done = false
      ORDER BY t.id
    `;
    return {
      summary: {
        meetings: Number(s.meetings || 0),
        decisions: Number(s.decisions || 0),
        questions: Number(s.questions || 0),
        actionsTotal,
        actionsDone,
        actionsOpen: actionsTotal - actionsDone,
        progress: progressFromCounts(actionsTotal, actionsDone),
      },
      decisionsLog: decisionRows.map((r) => ({
        id: Number(r.id),
        text: r.text,
        meetingId: Number(r.meeting_id),
        meetingTitle: r.meeting_title,
        dateLabel: r.date_label,
      })),
      owners: ownerRows.map((r) => ({
        owner: r.owner,
        open: Number(r.open || 0),
        done: Number(r.done || 0),
        total: Number(r.total || 0),
      })),
      dueWatch: buildDueWatch(
        openRows.map((r) => ({
          id: Number(r.id),
          board: r.board,
          text: r.text,
          owner: r.owner,
          due: r.due,
          done: false,
          meetingId: Number(r.meeting_id),
          meetingTitle: r.meeting_title,
        })),
      ),
    };
  },
};

// ---------------------------------------------------------------------------
// Local JSON file backend
// ---------------------------------------------------------------------------

async function readLocalData() {
  try {
    const raw = await fs.readFile(localFile, "utf8");
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed.meetings) &&
      Array.isArray(parsed.decisions) &&
      Array.isArray(parsed.questions) &&
      Array.isArray(parsed.tasks)
    ) {
      return parsed;
    }
  } catch {
    // Missing or unreadable file: start empty.
  }
  return {
    meetings: [],
    decisions: [],
    questions: [],
    tasks: [],
    nextMeetingId: 1,
    nextDecisionId: 1,
    nextQuestionId: 1,
    nextTaskId: 1,
  };
}

async function writeLocalData(data) {
  await fs.mkdir(path.dirname(localFile), { recursive: true });
  await fs.writeFile(localFile, JSON.stringify(data, null, 2), "utf8");
}

function localChildren(data, table, meetingId) {
  return data[table]
    .filter((r) => r.meetingId === meetingId)
    .sort((a, b) => a.position - b.position || a.id - b.id)
    .map((r) => r.text);
}

function localTasks(data, meetingId) {
  return data.tasks
    .filter((t) => t.meetingId === meetingId)
    .sort((a, b) => a.position - b.position || a.id - b.id)
    .map(normaliseTask);
}

function localSummary(data, meeting) {
  const tasks = data.tasks.filter((t) => t.meetingId === meeting.id);
  return summaryFromCounts({
    ...meeting,
    decisionsCount: data.decisions.filter((d) => d.meetingId === meeting.id)
      .length,
    questionsCount: data.questions.filter((q) => q.meetingId === meeting.id)
      .length,
    tasksTotal: tasks.length,
    tasksDone: tasks.filter((t) => t.done).length,
  });
}

const localStore = {
  name: "local-json",
  async createMeeting({ board, title, dateLabel, notes, decisions, questions, tasks, source }) {
    const data = await readLocalData();
    const meeting = {
      id: data.nextMeetingId,
      board,
      title,
      dateLabel,
      notes,
      source,
      created_at: new Date().toISOString(),
    };
    data.nextMeetingId += 1;
    data.meetings.push(meeting);
    for (const [index, text] of (decisions || []).entries()) {
      data.decisions.push({
        id: data.nextDecisionId,
        board,
        meetingId: meeting.id,
        text,
        position: index,
        created_at: new Date().toISOString(),
      });
      data.nextDecisionId += 1;
    }
    for (const [index, text] of (questions || []).entries()) {
      data.questions.push({
        id: data.nextQuestionId,
        board,
        meetingId: meeting.id,
        text,
        position: index,
        created_at: new Date().toISOString(),
      });
      data.nextQuestionId += 1;
    }
    const createdTasks = [];
    for (const [index, task] of (tasks || []).entries()) {
      const row = {
        id: data.nextTaskId,
        board,
        meetingId: meeting.id,
        text: task.text,
        owner: task.owner || "Unassigned",
        due: task.due || "No date given",
        done: Boolean(task.done),
        position: index,
        created_at: new Date().toISOString(),
      };
      data.nextTaskId += 1;
      data.tasks.push(row);
      createdTasks.push(normaliseTask(row));
    }
    await writeLocalData(data);
    return fullMeeting(
      meeting,
      decisions || [],
      questions || [],
      createdTasks,
    );
  },
  async listMeetings(board) {
    const data = await readLocalData();
    return data.meetings
      .filter((m) => m.board === board)
      .sort((a, b) => b.id - a.id)
      .map((m) => localSummary(data, m));
  },
  async getMeeting(board, id) {
    const data = await readLocalData();
    const row = data.meetings.find(
      (m) => m.board === board && m.id === Number(id),
    );
    if (!row) return null;
    return fullMeeting(
      row,
      localChildren(data, "decisions", row.id),
      localChildren(data, "questions", row.id),
      localTasks(data, row.id),
    );
  },
  async deleteMeeting(board, id) {
    const data = await readLocalData();
    const before = data.meetings.length;
    data.meetings = data.meetings.filter(
      (m) => !(m.board === board && m.id === Number(id)),
    );
    if (data.meetings.length === before) return false;
    data.decisions = data.decisions.filter((d) => d.meetingId !== Number(id));
    data.questions = data.questions.filter((q) => q.meetingId !== Number(id));
    data.tasks = data.tasks.filter((t) => t.meetingId !== Number(id));
    await writeLocalData(data);
    return true;
  },
  async addTask({ board, meetingId, text, owner, due }) {
    const data = await readLocalData();
    const meeting = data.meetings.find(
      (m) => m.board === board && m.id === Number(meetingId),
    );
    if (!meeting) return null;
    const siblings = data.tasks.filter((t) => t.meetingId === meeting.id);
    const row = {
      id: data.nextTaskId,
      board,
      meetingId: meeting.id,
      text,
      owner,
      due,
      done: false,
      position:
        siblings.length === 0
          ? 0
          : Math.max(...siblings.map((t) => t.position)) + 1,
      created_at: new Date().toISOString(),
    };
    data.nextTaskId += 1;
    data.tasks.push(row);
    await writeLocalData(data);
    return normaliseTask(row);
  },
  async setTaskDone(board, id, done) {
    const data = await readLocalData();
    const row = data.tasks.find(
      (t) => t.board === board && t.id === Number(id),
    );
    if (!row) return null;
    row.done = done;
    await writeLocalData(data);
    return normaliseTask(row);
  },
  async deleteTask(board, id) {
    const data = await readLocalData();
    const before = data.tasks.length;
    data.tasks = data.tasks.filter(
      (t) => !(t.board === board && t.id === Number(id)),
    );
    if (data.tasks.length === before) return false;
    await writeLocalData(data);
    return true;
  },
  async getWorkspace(board) {
    const data = await readLocalData();
    const meetings = data.meetings.filter((m) => m.board === board);
    const decisions = data.decisions.filter((d) => d.board === board);
    const questions = data.questions.filter((q) => q.board === board);
    const tasks = data.tasks.filter((t) => t.board === board);
    const actionsDone = tasks.filter((t) => t.done).length;
    const meetingById = new Map(meetings.map((m) => [m.id, m]));

    const decisionsLog = decisions
      .slice()
      .sort((a, b) => b.meetingId - a.meetingId || a.position - b.position)
      .map((d) => ({
        id: d.id,
        text: d.text,
        meetingId: d.meetingId,
        meetingTitle: meetingById.get(d.meetingId)?.title || "",
        dateLabel: meetingById.get(d.meetingId)?.dateLabel || "",
      }));

    const ownerMap = new Map();
    for (const task of tasks) {
      const entry = ownerMap.get(task.owner) || {
        owner: task.owner,
        open: 0,
        done: 0,
        total: 0,
      };
      entry.total += 1;
      if (task.done) entry.done += 1;
      else entry.open += 1;
      ownerMap.set(task.owner, entry);
    }
    const owners = [...ownerMap.values()].sort(
      (a, b) => b.open - a.open || a.owner.localeCompare(b.owner),
    );

    const openTasks = tasks
      .filter((t) => !t.done)
      .map((t) => ({
        ...normaliseTask(t),
        meetingTitle: meetingById.get(t.meetingId)?.title || "",
      }));

    return {
      summary: {
        meetings: meetings.length,
        decisions: decisions.length,
        questions: questions.length,
        actionsTotal: tasks.length,
        actionsDone,
        actionsOpen: tasks.length - actionsDone,
        progress: progressFromCounts(tasks.length, actionsDone),
      },
      decisionsLog,
      owners,
      dueWatch: buildDueWatch(openTasks),
    };
  },
};

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

let selectedPromise = null;

export async function getStore() {
  if (!selectedPromise) {
    selectedPromise = (async () => {
      if (process.env.LOCAL_STORE === "1") return localStore;
      try {
        // Probe the database backend with the cheapest possible call.
        await databaseStore.listMeetings("__probe__");
        return databaseStore;
      } catch (error) {
        console.warn(
          `Netlify Database unavailable (${error.name || "error"}); using local store.`,
        );
        dbClientPromise = null;
        return localStore;
      }
    })();
  }
  return selectedPromise;
}

export async function seedDemo(store) {
  const existing = await store.listMeetings(DEMO_BOARD);
  if (existing.length === 0) {
    for (const meeting of DEMO_MEETINGS) {
      await store.createMeeting({ board: DEMO_BOARD, ...meeting });
    }
  }
  const meetings = await store.listMeetings(DEMO_BOARD);
  const workspace = await store.getWorkspace(DEMO_BOARD);
  return { meetings, workspace };
}
