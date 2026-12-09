// Input validation shared by the API functions.

const BOARD_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const NOTES_MAX_LENGTH = 12000;
export const TASK_TEXT_MAX_LENGTH = 300;

export function validateBoard(board) {
  if (typeof board !== "string" || !BOARD_PATTERN.test(board)) {
    return "A valid board id is required.";
  }
  return null;
}

export function validateId(id) {
  const value = Number(id);
  if (!Number.isInteger(value) || value < 1) {
    return { error: "A valid numeric id is required." };
  }
  return { value };
}

export function validateNotesInput(input) {
  if (!input || typeof input !== "object") {
    return { error: "Request body must be a JSON object." };
  }
  const boardError = validateBoard(input.board);
  if (boardError) return { error: boardError };

  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (notes.length === 0) {
    return { error: "Paste the meeting notes first." };
  }
  if (notes.length < 10) {
    return {
      error: "Those notes are very short. Add a little more detail and try again.",
    };
  }
  if (notes.length > NOTES_MAX_LENGTH) {
    return {
      error: `Notes are limited to ${NOTES_MAX_LENGTH.toLocaleString("en-GB")} characters.`,
    };
  }
  return { value: { board: input.board, notes } };
}

function cleanField(value, fallback, maxLength) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length === 0) return fallback;
  return text.slice(0, maxLength);
}

export function validateTaskInput(input) {
  if (!input || typeof input !== "object") {
    return { error: "Request body must be a JSON object." };
  }
  const boardError = validateBoard(input.board);
  if (boardError) return { error: boardError };

  const meeting = validateId(input.meetingId);
  if (meeting.error) return { error: "A valid meeting id is required." };

  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (text.length < 3) {
    return { error: "Please write a little more than that." };
  }
  if (text.length > TASK_TEXT_MAX_LENGTH) {
    return {
      error: `Actions are limited to ${TASK_TEXT_MAX_LENGTH} characters.`,
    };
  }
  return {
    value: {
      board: input.board,
      meetingId: meeting.value,
      text,
      owner: cleanField(input.owner, "Unassigned", 60),
      due: cleanField(input.due, "No date given", 80),
    },
  };
}

export function validateTaskPatch(input) {
  if (!input || typeof input !== "object") {
    return { error: "Request body must be a JSON object." };
  }
  const boardError = validateBoard(input.board);
  if (boardError) return { error: boardError };

  const id = validateId(input.id);
  if (id.error) return id;
  if (typeof input.done !== "boolean") {
    return { error: "A done value of true or false is required." };
  }
  return { value: { board: input.board, id: id.value, done: input.done } };
}
