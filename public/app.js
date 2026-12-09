// Actioned front end.
// Talks to the API functions and renders three things: the board
// (meeting summaries), the workspace roll-up (decisions log, owners,
// due watch), and the meeting detail. State is held in memory and
// patched in place: ticking an action updates the row, the progress
// bar and the workspace figures from the returned record, with no
// full reload and no refetch of the meeting. All rendering is built
// with DOM calls and textContent, so note text is never interpreted
// as markup.

const BOARD_KEY = "actioned-board-id";
const NOTES_LIMIT = 12000;
const DEMO_BOARD = "demo";

function getBoardId() {
  let id = localStorage.getItem(BOARD_KEY);
  if (!id) {
    id =
      "b-" +
      Math.random().toString(36).slice(2, 10) +
      Date.now().toString(36);
    localStorage.setItem(BOARD_KEY, id);
  }
  return id;
}

const ownBoard = getBoardId();
let viewBoard = ownBoard;

// The one place the viewed board changes. The demo banner follows
// the board from here, so the banner on screen and the board under
// it can never disagree.
function setViewBoard(board) {
  viewBoard = board;
  demoBanner.hidden = board !== DEMO_BOARD;
}

const messageEl = document.getElementById("message");
const demoBanner = document.getElementById("demoBanner");
const exitDemoBtn = document.getElementById("exitDemoBtn");
const boardView = document.getElementById("boardView");
const meetingView = document.getElementById("meetingView");
const workspaceSection = document.getElementById("workspaceSection");
const wsStats = document.getElementById("wsStats");
const dueWatchEl = document.getElementById("dueWatch");
const decisionsLogEl = document.getElementById("decisionsLog");
const ownersListEl = document.getElementById("ownersList");
const boardHeading = document.getElementById("boardHeading");
const meetingListEl = document.getElementById("meetingList");
const boardEmptyEl = document.getElementById("boardEmpty");
const meetingDetailEl = document.getElementById("meetingDetail");
const notesInput = document.getElementById("notesInput");
const charCountEl = document.getElementById("charCount");
const extractBtn = document.getElementById("extractBtn");
const demoBtn = document.getElementById("demoBtn");
const backBtn = document.getElementById("backBtn");

let meetingsCache = [];
let workspaceCache = null;
let currentMeeting = null;
let detailRefs = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showMessage(text) {
  messageEl.textContent = text;
  messageEl.hidden = false;
  messageEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function clearMessage() {
  messageEl.hidden = true;
  messageEl.textContent = "";
}

async function api(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      (data && data.error) || "Something went wrong. Please try again.",
    );
  }
  return data;
}

// Client-side mirror of the server progress figures, used to repaint
// instantly after a change. The server remains the source of truth;
// its figures replace these on the next fetch.
function progressOf(tasks) {
  const total = tasks.length;
  const done = tasks.filter((t) => t.done).length;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return {
    total,
    done,
    percent,
    label: `${done} of ${total} ${total === 1 ? "action" : "actions"} done`,
  };
}

// ---------------------------------------------------------------------------
// Progress painting
// ---------------------------------------------------------------------------

function paintProgress(host, progress) {
  host.replaceChildren();
  const row = el("div", "progress-row");
  row.append(
    el("span", "progress-label", progress.label),
    el("span", "progress-percent", `${progress.percent}%`),
  );
  const track = el("div", "progress-track");
  const fill = el(
    "div",
    "progress-fill" + (progress.percent === 100 ? " complete" : ""),
  );
  fill.style.width = `${progress.percent}%`;
  track.append(fill);
  host.append(row, track);
}

function progressBlock(progress) {
  const host = el("div", "progress");
  paintProgress(host, progress);
  return host;
}

function sourceBadge(meeting) {
  if (meeting.source === "demo") return el("span", "badge", "Demo meeting");
  if (meeting.source === "local-stub")
    return el("span", "badge", "Demonstration mode");
  return null;
}

// ---------------------------------------------------------------------------
// Workspace
// ---------------------------------------------------------------------------

function statBlock(value, label) {
  const stat = el("div", "stat");
  stat.append(el("div", "stat-value", String(value)));
  stat.append(el("div", "stat-label", label));
  return stat;
}

function dueItem(item) {
  const button = el("button", "due-item");
  button.type = "button";
  button.append(el("span", "due-item-text", item.text));
  const meta = el("span", "due-item-meta");
  meta.append(document.createTextNode(`${item.owner} · due `));
  meta.append(el("span", "due-when", item.due));
  meta.append(document.createTextNode(` · ${item.meetingTitle}`));
  button.append(meta);
  button.addEventListener("click", () =>
    openMeeting(item.board || viewBoard, item.meetingId),
  );
  return button;
}

function dueGroup(title, className, items) {
  const frag = document.createDocumentFragment();
  frag.append(el("p", `due-group-title ${className}`, title));
  const list = el("ul", "due-list");
  for (const item of items) {
    const li = document.createElement("li");
    li.append(dueItem(item));
    list.append(li);
  }
  frag.append(list);
  return frag;
}

function renderWorkspace(ws) {
  workspaceCache = ws;
  const hasContent = ws.summary.meetings > 0;
  workspaceSection.hidden = !hasContent;
  if (!hasContent) return;

  wsStats.replaceChildren(
    statBlock(ws.summary.meetings, ws.summary.meetings === 1 ? "Meeting" : "Meetings"),
    statBlock(ws.summary.decisions, "Decisions recorded"),
    statBlock(ws.summary.actionsOpen, "Actions still open"),
    statBlock(`${ws.summary.progress.percent}%`, "Actions done overall"),
  );

  dueWatchEl.replaceChildren();
  const { overdue, dueThisWeek } = ws.dueWatch;
  if (overdue.length === 0 && dueThisWeek.length === 0) {
    dueWatchEl.append(
      el(
        "p",
        "ws-empty",
        "Nothing overdue, and nothing due in the next seven days.",
      ),
    );
  } else {
    if (overdue.length > 0) {
      dueWatchEl.append(dueGroup("Overdue", "overdue", overdue));
    }
    if (dueThisWeek.length > 0) {
      dueWatchEl.append(dueGroup("Due this week", "week", dueThisWeek));
    }
  }

  decisionsLogEl.replaceChildren();
  if (ws.decisionsLog.length === 0) {
    decisionsLogEl.append(
      el("p", "ws-empty", "No decisions recorded yet."),
    );
  } else {
    const list = el("ul", "log-list");
    for (const entry of ws.decisionsLog) {
      const li = document.createElement("li");
      const button = el("button", "log-item");
      button.type = "button";
      button.append(el("span", "log-item-text", entry.text));
      button.append(
        el(
          "span",
          "log-item-meta",
          `${entry.meetingTitle} · ${entry.dateLabel}`,
        ),
      );
      button.addEventListener("click", () =>
        openMeeting(viewBoard, entry.meetingId),
      );
      li.append(button);
      list.append(li);
    }
    decisionsLogEl.append(list);
  }

  ownersListEl.replaceChildren();
  if (ws.owners.length === 0) {
    ownersListEl.append(el("p", "ws-empty", "No actions yet."));
  } else {
    const list = el("ul", "owner-list");
    for (const owner of ws.owners) {
      const li = el("li", "owner-row");
      const top = el("div", "owner-row-top");
      top.append(el("span", "owner-name", owner.owner));
      top.append(
        el(
          "span",
          "owner-counts",
          `${owner.open} open · ${owner.done} done`,
        ),
      );
      li.append(top);
      const track = el("div", "owner-track");
      const fill = el("div", "owner-fill");
      fill.style.width = `${owner.total === 0 ? 0 : Math.round((owner.done / owner.total) * 100)}%`;
      track.append(fill);
      li.append(track);
      list.append(li);
    }
    ownersListEl.append(list);
  }
}

async function refreshWorkspace() {
  const data = await api(
    "GET",
    `/api/workspace?board=${encodeURIComponent(viewBoard)}`,
  );
  renderWorkspace(data.workspace);
}

// A change in the meeting view affects the workspace figures. Refresh
// them quietly in the background so the board is current the moment
// the visitor goes back, without disturbing what they are looking at.
function refreshWorkspaceQuiet() {
  refreshWorkspace().catch(() => {});
  refreshBoardList().catch(() => {});
}

// ---------------------------------------------------------------------------
// Board view
// ---------------------------------------------------------------------------

function renderBoard(meetings) {
  meetingsCache = meetings;
  boardHeading.textContent =
    viewBoard === DEMO_BOARD ? "Demo board" : "Your board";
  meetingListEl.replaceChildren();
  boardEmptyEl.hidden = meetings.length > 0;
  for (const meeting of meetings) {
    const card = el("article", "meeting-card");
    const top = el("div", "meeting-card-top");
    const title = el("h3", null, meeting.title);
    const badge = sourceBadge(meeting);
    if (badge) title.append(badge);
    top.append(title, el("span", "meeting-date", meeting.dateLabel));
    card.append(top);

    card.append(progressBlock(meeting.progress));
    card.append(
      el(
        "p",
        "meeting-meta",
        `${meeting.decisionsCount} ${meeting.decisionsCount === 1 ? "decision" : "decisions"} · ${meeting.questionsCount} open ${meeting.questionsCount === 1 ? "question" : "questions"}`,
      ),
    );

    const actions = el("div", "card-actions");
    const openBtn = el("button", "btn btn-primary btn-small", "Open");
    openBtn.type = "button";
    openBtn.addEventListener("click", () =>
      openMeeting(meeting.board, meeting.id),
    );
    const deleteBtn = el("button", "btn btn-danger btn-small", "Delete");
    deleteBtn.type = "button";
    deleteBtn.addEventListener("click", () =>
      deleteMeeting(meeting.board, meeting.id, meeting.title),
    );
    actions.append(openBtn, deleteBtn);
    card.append(actions);
    meetingListEl.append(card);
  }
}

async function refreshBoardList() {
  const data = await api(
    "GET",
    `/api/meetings?board=${encodeURIComponent(viewBoard)}`,
  );
  renderBoard(data.meetings);
}

async function refreshView() {
  await Promise.all([refreshBoardList(), refreshWorkspace()]);
}

async function deleteMeeting(board, id, title) {
  if (!window.confirm(`Delete "${title}" and all its actions?`)) return;
  try {
    await api(
      "DELETE",
      `/api/meetings?board=${encodeURIComponent(board)}&id=${id}`,
    );
    if (currentMeeting && currentMeeting.id === id) {
      showBoard();
    } else {
      await refreshView();
    }
  } catch (error) {
    showMessage(error.message);
  }
}

// ---------------------------------------------------------------------------
// Meeting view
// ---------------------------------------------------------------------------

function showBoard() {
  currentMeeting = null;
  detailRefs = null;
  meetingView.hidden = true;
  boardView.hidden = false;
  refreshView().catch((error) => showMessage(error.message));
}

async function openMeeting(board, id) {
  try {
    const data = await api(
      "GET",
      `/api/meetings?board=${encodeURIComponent(board)}&id=${id}`,
    );
    renderMeeting(data.meeting);
  } catch (error) {
    showMessage(error.message);
  }
}

function renderMeeting(meeting) {
  currentMeeting = meeting;
  boardView.hidden = true;
  meetingView.hidden = false;
  meetingDetailEl.replaceChildren();

  const detail = el("article", "meeting-detail");
  const title = el("h2", null, meeting.title);
  const badge = sourceBadge(meeting);
  if (badge) title.append(badge);
  detail.append(title);
  detail.append(el("p", "detail-date", meeting.dateLabel));

  if (meeting.source === "local-stub") {
    detail.append(
      el(
        "p",
        "demo-note",
        "Demonstration mode: this record was extracted by the built-in local extractor because Netlify AI Gateway is not connected here. Owners, dates and questions are still copied only from the notes.",
      ),
    );
  }

  const progressHost = el("div", "progress");
  paintProgress(progressHost, progressOf(meeting.tasks));
  detail.append(progressHost);

  const detailActions = el("div", "detail-actions");
  const shareBtn = el("button", "btn btn-secondary btn-small", "Copy the meeting summary");
  shareBtn.type = "button";
  shareBtn.addEventListener("click", () => copySummary(meeting, shareBtn));
  const printBtn = el("button", "btn btn-secondary btn-small", "Print this meeting");
  printBtn.type = "button";
  printBtn.addEventListener("click", () => window.print());
  detailActions.append(shareBtn, printBtn);
  detail.append(detailActions);

  // Decisions
  const decisionsSection = el("section", "detail-section");
  decisionsSection.append(el("h3", null, "Decisions"));
  if (meeting.decisions.length === 0) {
    decisionsSection.append(
      el("p", "none-note", "No decisions were recorded in these notes."),
    );
  } else {
    const list = el("ul", "decision-list");
    for (const decision of meeting.decisions) {
      list.append(el("li", null, decision));
    }
    decisionsSection.append(list);
  }
  detail.append(decisionsSection);

  // Open questions
  const questionsSection = el("section", "detail-section");
  questionsSection.append(el("h3", null, "Still open"));
  if (meeting.questions.length === 0) {
    questionsSection.append(
      el("p", "none-note", "The notes settle everything they raise."),
    );
  } else {
    const list = el("ul", "question-list");
    for (const question of meeting.questions) {
      list.append(el("li", null, question));
    }
    questionsSection.append(list);
  }
  detail.append(questionsSection);

  // Tasks
  const tasksSection = el("section", "detail-section");
  tasksSection.append(el("h3", null, "Actions"));
  const taskHost = el("div");
  tasksSection.append(taskHost);
  tasksSection.append(addTaskForm(meeting));
  detail.append(tasksSection);

  // Original notes
  const notesBox = el("details", "notes-box");
  notesBox.append(el("summary", null, "The original notes"));
  notesBox.append(el("pre", null, meeting.notes));
  detail.append(notesBox);

  // Footer
  const footer = el("div", "detail-footer");
  const deleteBtn = el("button", "btn btn-danger", "Delete this meeting");
  deleteBtn.type = "button";
  deleteBtn.addEventListener("click", () =>
    deleteMeeting(meeting.board, meeting.id, meeting.title),
  );
  footer.append(deleteBtn);
  detail.append(footer);

  meetingDetailEl.append(detail);
  detailRefs = { progressHost, taskHost };
  paintTasks();
  window.scrollTo({ top: 0 });
}

// Repaint only the task list and the progress bar, from the state in
// memory. Used after every task change, so the page never reloads
// and never refetches the meeting.
function paintTasks() {
  if (!currentMeeting || !detailRefs) return;
  const meeting = currentMeeting;
  detailRefs.taskHost.replaceChildren();
  if (meeting.tasks.length === 0) {
    detailRefs.taskHost.append(
      el(
        "p",
        "none-note",
        "No actions were extracted from these notes. Add the first one below.",
      ),
    );
  } else {
    const list = el("ul", "task-list");
    for (const task of meeting.tasks) {
      list.append(taskRow(meeting, task));
    }
    detailRefs.taskHost.append(list);
  }
  paintProgress(detailRefs.progressHost, progressOf(meeting.tasks));
}

function taskRow(meeting, task) {
  const row = el("li", "task-row" + (task.done ? " done" : ""));

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = task.done;
  checkbox.setAttribute(
    "aria-label",
    `Mark "${task.text}" as ${task.done ? "not done" : "done"}`,
  );
  checkbox.addEventListener("change", async () => {
    checkbox.disabled = true;
    try {
      const data = await api("PATCH", "/api/tasks", {
        board: meeting.board,
        id: task.id,
        done: checkbox.checked,
      });
      Object.assign(task, data.task);
      row.classList.toggle("done", task.done);
      checkbox.setAttribute(
        "aria-label",
        `Mark "${task.text}" as ${task.done ? "not done" : "done"}`,
      );
      paintProgress(detailRefs.progressHost, progressOf(meeting.tasks));
      refreshWorkspaceQuiet();
    } catch (error) {
      checkbox.checked = !checkbox.checked;
      showMessage(error.message);
    } finally {
      checkbox.disabled = false;
    }
  });

  const main = el("div", "task-main");
  main.append(el("div", "task-text", task.text));
  const chips = el("div", "task-chips");
  chips.append(el("span", "chip owner", task.owner));
  chips.append(el("span", "chip", task.due));
  main.append(chips);

  const removeBtn = el("button", "btn btn-ghost btn-small task-remove", "Remove");
  removeBtn.type = "button";
  removeBtn.addEventListener("click", async () => {
    removeBtn.disabled = true;
    try {
      await api(
        "DELETE",
        `/api/tasks?board=${encodeURIComponent(meeting.board)}&id=${task.id}`,
      );
      meeting.tasks = meeting.tasks.filter((t) => t.id !== task.id);
      paintTasks();
      refreshWorkspaceQuiet();
    } catch (error) {
      removeBtn.disabled = false;
      showMessage(error.message);
    }
  });

  row.append(checkbox, main, removeBtn);
  return row;
}

function addTaskForm(meeting) {
  const wrap = el("form", "add-task");
  const grid = el("div", "add-task-grid");

  const textField = el("div");
  const textLabel = el("label", null, "Add an action");
  textLabel.htmlFor = "newTaskText";
  const textInput = document.createElement("input");
  textInput.type = "text";
  textInput.id = "newTaskText";
  textInput.maxLength = 300;
  textInput.placeholder = "What has to happen?";
  textField.append(textLabel, textInput);

  const ownerField = el("div");
  const ownerLabel = el("label", null, "Owner");
  ownerLabel.htmlFor = "newTaskOwner";
  const ownerInput = document.createElement("input");
  ownerInput.type = "text";
  ownerInput.id = "newTaskOwner";
  ownerInput.maxLength = 60;
  ownerInput.placeholder = "Unassigned";
  ownerField.append(ownerLabel, ownerInput);

  const dueField = el("div");
  const dueLabel = el("label", null, "Due");
  dueLabel.htmlFor = "newTaskDue";
  const dueInput = document.createElement("input");
  dueInput.type = "text";
  dueInput.id = "newTaskDue";
  dueInput.maxLength = 80;
  dueInput.placeholder = "No date given";
  dueField.append(dueLabel, dueInput);

  const submitBtn = el("button", "btn btn-secondary", "Add");
  submitBtn.type = "submit";

  grid.append(textField, ownerField, dueField, submitBtn);
  wrap.append(grid);

  wrap.addEventListener("submit", async (event) => {
    event.preventDefault();
    submitBtn.disabled = true;
    try {
      const data = await api("POST", "/api/tasks", {
        board: meeting.board,
        meetingId: meeting.id,
        text: textInput.value,
        owner: ownerInput.value,
        due: dueInput.value,
      });
      meeting.tasks = [...meeting.tasks, data.task];
      paintTasks();
      refreshWorkspaceQuiet();
    } catch (error) {
      showMessage(error.message);
    } finally {
      submitBtn.disabled = false;
    }
  });
  return wrap;
}

// ---------------------------------------------------------------------------
// Shareable summary
// ---------------------------------------------------------------------------

function summaryText(meeting) {
  const progress = progressOf(meeting.tasks);
  const lines = [
    `${meeting.title} (${meeting.dateLabel})`,
    `Progress: ${progress.label}`,
    "",
    "Decisions:",
  ];
  if (meeting.decisions.length === 0) lines.push("None recorded.");
  for (const decision of meeting.decisions) lines.push(`- ${decision}`);
  lines.push("", "Open actions:");
  const open = meeting.tasks.filter((t) => !t.done);
  if (open.length === 0) lines.push("None. Everything is done.");
  for (const task of open) {
    lines.push(`- ${task.text} (${task.owner}, due ${task.due})`);
  }
  if (meeting.questions.length > 0) {
    lines.push("", "Still open:");
    for (const question of meeting.questions) lines.push(`- ${question}`);
  }
  lines.push("", "Recorded with Actioned.");
  return lines.join("\n");
}

async function copySummary(meeting, button) {
  const text = summaryText(meeting);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  const original = button.textContent;
  button.textContent = "Copied. Paste it anywhere.";
  setTimeout(() => {
    button.textContent = original;
  }, 2000);
}

// ---------------------------------------------------------------------------
// Composer and demo actions
// ---------------------------------------------------------------------------

notesInput.addEventListener("input", () => {
  charCountEl.textContent = `${notesInput.value.length.toLocaleString("en-GB")} / ${NOTES_LIMIT.toLocaleString("en-GB")} characters`;
});

extractBtn.addEventListener("click", async () => {
  clearMessage();
  if (viewBoard === DEMO_BOARD) {
    showMessage(
      "You are viewing the demo workspace, which is read only. Return to your board to add your own meetings.",
    );
    return;
  }
  extractBtn.disabled = true;
  extractBtn.textContent = "Reading the notes...";
  try {
    const data = await api("POST", "/api/extract", {
      board: viewBoard,
      notes: notesInput.value,
    });
    notesInput.value = "";
    charCountEl.textContent = `0 / ${NOTES_LIMIT.toLocaleString("en-GB")} characters`;
    renderMeeting(data.meeting);
    refreshWorkspaceQuiet();
  } catch (error) {
    showMessage(error.message);
  } finally {
    extractBtn.disabled = false;
    extractBtn.textContent = "Extract decisions and actions";
  }
});

demoBtn.addEventListener("click", async () => {
  clearMessage();
  demoBtn.disabled = true;
  demoBtn.textContent = "Loading...";
  try {
    const data = await api("POST", "/api/demo");
    setViewBoard(DEMO_BOARD);
    renderBoard(data.meetings);
    renderWorkspace(data.workspace);
    document
      .getElementById("workspaceSection")
      .scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    showMessage(error.message);
  } finally {
    demoBtn.disabled = false;
    demoBtn.textContent = "Load the demo workspace";
  }
});

exitDemoBtn.addEventListener("click", () => {
  setViewBoard(ownBoard);
  showBoard();
});

backBtn.addEventListener("click", showBoard);

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

refreshView().catch((error) => showMessage(error.message));
