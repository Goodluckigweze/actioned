// The built-in demo workspace for Actioned.
// One click loads three linked meetings into a shared demo board:
// the same project (a website relaunch), the same four people, three
// weeks apart. Decisions taken in the first meeting create actions
// that the second meeting reports complete; a question left open in
// the first two meetings is settled in the third; and one action from
// the first meeting is still open, so the due watch has something
// honest to show. The original notes are kept on every record, so
// the detail view can show exactly what each extraction started from.
// Written in British English, as an ordinary product team project.

export const DEMO_BOARD = "demo";

const M1_NOTES = [
  "Website relaunch kickoff",
  "Tuesday 17 November 2026, 10:00 to 11:00, video call",
  "Present: Amara, Ben, Priya, Tom",
  "",
  "First meeting of the relaunch project. We looked at the current site,",
  "the analytics from the autumn campaign, and the January deadline.",
  "",
  "Decisions",
  "We decided to launch the new site on Tuesday 5 January.",
  "We agreed that the homepage leads with the new photography, not illustrations.",
  "",
  "Open questions",
  "Do we keep the current domain or move to the shorter one?",
  "",
  "Actions",
  "Amara to draft the homepage copy by Friday 20 November.",
  "Ben to audit the checkout flow end to end by Friday 27 November.",
  "Priya to gather the team photos for the new site by Tuesday 1 December.",
  "Tom to book the domain review with the registrar by Friday 27 November.",
].join("\n");

const M2_NOTES = [
  "Website relaunch progress check",
  "Tuesday 1 December 2026, 10:00 to 10:30, video call",
  "Present: Amara, Ben, Priya, Tom",
  "",
  "Amara has sent the draft homepage copy, and Ben has finished the",
  "checkout audit. The photography is gathered. The domain review is",
  "still outstanding, and Tom is preparing the options paper.",
  "",
  "Decisions",
  "We decided to retire the old pricing page at launch.",
  "We agreed to move the blog to the new template in February.",
  "The team decided to hold a full launch rehearsal on Monday 21 December.",
  "",
  "Open questions",
  "Who signs off the final pricing page before it retires?",
  "The domain question is still to be confirmed with the registrar.",
  "",
  "Actions",
  "Ben to run the checkout freeze test by Friday 4 December.",
  "Priya to confirm the photographer for the team page shoot by Friday 11 December.",
  "Amara to write the launch announcement draft by Friday 18 December.",
  "Tom to prepare the domain options paper for the next meeting.",
].join("\n");

const M3_NOTES = [
  "Website relaunch planning",
  "Wednesday 9 December 2026, 10:00 to 10:45, video call",
  "Present: Amara, Ben, Priya, Tom",
  "",
  "We reviewed the draft homepage and the analytics from the November campaign.",
  "Tom presented the domain options paper, and the domain question from",
  "the kickoff was settled.",
  "",
  "Decisions",
  "The team decided to keep the current domain and renew it for two years.",
  "We decided to launch the new homepage on Tuesday 5 January.",
  "We agreed that the old pricing page redirects to the new one from launch day.",
  "",
  "Open questions",
  "What happens to the old blog addresses after the move is still to be confirmed.",
  "",
  "Actions",
  "Amara to rewrite the homepage headline by Friday 11 December.",
  "Ben will fix the checkout redirect before the freeze on 19 December.",
  "Priya to upload the team photos to the new template.",
  "Tom will send the launch rehearsal invite to the whole team by Monday 14 December.",
  "Amara will confirm the domain renewal with the registrar by Friday 18 December.",
].join("\n");

export const DEMO_MEETINGS = [
  {
    title: "Website relaunch kickoff",
    dateLabel: "Tuesday 17 November 2026",
    notes: M1_NOTES,
    decisions: [
      "We decided to launch the new site on Tuesday 5 January.",
      "We agreed that the homepage leads with the new photography, not illustrations.",
    ],
    questions: ["Do we keep the current domain or move to the shorter one?"],
    tasks: [
      { text: "Draft the homepage copy", owner: "Amara", due: "Friday 20 November", done: true },
      { text: "Audit the checkout flow end to end", owner: "Ben", due: "Friday 27 November", done: true },
      { text: "Gather the team photos for the new site", owner: "Priya", due: "Tuesday 1 December", done: true },
      { text: "Book the domain review with the registrar", owner: "Tom", due: "Friday 27 November", done: false },
    ],
    source: "demo",
  },
  {
    title: "Website relaunch progress check",
    dateLabel: "Tuesday 1 December 2026",
    notes: M2_NOTES,
    decisions: [
      "We decided to retire the old pricing page at launch.",
      "We agreed to move the blog to the new template in February.",
      "The team decided to hold a full launch rehearsal on Monday 21 December.",
    ],
    questions: [
      "Who signs off the final pricing page before it retires?",
      "The domain question is still to be confirmed with the registrar.",
    ],
    tasks: [
      { text: "Run the checkout freeze test", owner: "Ben", due: "Friday 4 December", done: true },
      { text: "Confirm the photographer for the team page shoot", owner: "Priya", due: "Friday 11 December", done: false },
      { text: "Write the launch announcement draft", owner: "Amara", due: "Friday 18 December", done: false },
      { text: "Prepare the domain options paper for the next meeting", owner: "Tom", due: "No date given", done: false },
    ],
    source: "demo",
  },
  {
    title: "Website relaunch planning",
    dateLabel: "Wednesday 9 December 2026",
    notes: M3_NOTES,
    decisions: [
      "The team decided to keep the current domain and renew it for two years.",
      "We decided to launch the new homepage on Tuesday 5 January.",
      "We agreed that the old pricing page redirects to the new one from launch day.",
    ],
    questions: [
      "What happens to the old blog addresses after the move is still to be confirmed.",
    ],
    tasks: [
      { text: "Rewrite the homepage headline", owner: "Amara", due: "Friday 11 December", done: true },
      { text: "Fix the checkout redirect before the freeze on 19 December", owner: "Ben", due: "19 December", done: false },
      { text: "Upload the team photos to the new template", owner: "Priya", due: "No date given", done: false },
      { text: "Send the launch rehearsal invite to the whole team", owner: "Tom", due: "Monday 14 December", done: false },
      { text: "Confirm the domain renewal with the registrar", owner: "Amara", due: "Friday 18 December", done: false },
    ],
    source: "demo",
  },
];
