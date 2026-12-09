// Due-date reading for Actioned.
//
// Deadlines are stored exactly as the notes state them ("Friday 12
// December", "18 December", "No date given"), because the record must
// never pretend to know more than the notes said. The due watch is
// then computed here, in code, from those stored strings: parse the
// date the string names, compare it with today, and sort the open
// actions into overdue and due this week. Nothing about the buckets
// comes from the model.
//
// Year handling for strings that name no year: the current year is
// assumed, with one correction. A date more than sixty days in the
// past almost always means its next occurrence (a note written in
// December that says "5 January" means the January coming), and a
// date more than three hundred days ahead almost always means its
// last occurrence. Both corrections are applied before classifying.

const MONTH_INDEX = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};

const MONTH_NAMES = Object.keys(MONTH_INDEX).join("|");
const DAY_MS = 24 * 60 * 60 * 1000;

function utcMidnight(date) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function parseDueDate(text, reference = new Date()) {
  if (typeof text !== "string") return null;

  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const when = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(when) ? null : when;
  }

  const dayMonth = text.match(
    new RegExp(`(\\d{1,2})\\s+(${MONTH_NAMES})(?:\\s+(\\d{4}))?`, "i"),
  );
  const monthDay = text.match(
    new RegExp(`(${MONTH_NAMES})\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?`, "i"),
  );

  let day;
  let month;
  let year;
  if (dayMonth) {
    day = Number(dayMonth[1]);
    month = MONTH_INDEX[dayMonth[2].toLowerCase()];
    year = dayMonth[3] ? Number(dayMonth[3]) : null;
  } else if (monthDay) {
    month = MONTH_INDEX[monthDay[1].toLowerCase()];
    day = Number(monthDay[2]);
    year = monthDay[3] ? Number(monthDay[3]) : null;
  } else {
    return null;
  }
  if (day < 1 || day > 31) return null;

  const today = utcMidnight(reference);
  if (year !== null) {
    const when = Date.UTC(year, month, day);
    return Number.isNaN(when) ? null : when;
  }

  let when = Date.UTC(reference.getUTCFullYear(), month, day);
  const diffDays = Math.round((when - today) / DAY_MS);
  if (diffDays < -60) when += 365 * DAY_MS;
  else if (diffDays > 300) when -= 365 * DAY_MS;
  return when;
}

// Classify one open action. Returns null when the action is done,
// when its due string names no readable date, or when the date is
// comfortably in the future.
export function classifyDue(task, reference = new Date()) {
  if (!task || task.done) return null;
  const when = parseDueDate(task.due, reference);
  if (when === null) return null;
  const today = utcMidnight(reference);
  const diffDays = Math.round((when - today) / DAY_MS);
  if (diffDays < 0) return { bucket: "overdue", when, diffDays };
  if (diffDays <= 7) return { bucket: "week", when, diffDays };
  return null;
}

export function buildDueWatch(openTasks, reference = new Date()) {
  const overdue = [];
  const dueThisWeek = [];
  for (const task of openTasks) {
    const result = classifyDue(task, reference);
    if (!result) continue;
    const entry = { ...task, dueWhen: new Date(result.when).toISOString() };
    if (result.bucket === "overdue") overdue.push(entry);
    else dueThisWeek.push(entry);
  }
  const byWhen = (a, b) => a.dueWhen.localeCompare(b.dueWhen);
  overdue.sort(byWhen);
  dueThisWeek.sort(byWhen);
  return { overdue, dueThisWeek };
}
