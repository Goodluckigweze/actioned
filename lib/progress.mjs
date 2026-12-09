// Progress figures for Actioned.
//
// Progress is always computed here, in code, from the stored task
// rows. The model never reports progress; it only extracts. That
// keeps every percentage on the board honest: it is a count of the
// rows in Netlify Database, nothing else.

export function computeProgress(tasks) {
  const list = Array.isArray(tasks) ? tasks : [];
  const total = list.length;
  const done = list.filter((task) => task.done).length;
  return progressFromCounts(total, done);
}

// The same figures from bare counts, for the board summaries and the
// workspace roll-up, where the database has already aggregated the
// rows in SQL and there is no need to ship every task to the browser.
export function progressFromCounts(total, done) {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return {
    total,
    done,
    percent,
    label: `${done} of ${total} ${total === 1 ? "action" : "actions"} done`,
  };
}

export function withProgress(meeting) {
  if (!meeting) return meeting;
  return { ...meeting, progress: computeProgress(meeting.tasks) };
}
