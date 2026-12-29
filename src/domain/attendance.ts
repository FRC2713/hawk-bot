/**
 * Attendance rules for Event Check-in Posts: reaction to status, hours
 * credited, Season boundaries, and CSV shaping. Pure data and pure
 * functions — no Slack, no database — so the rules are testable without
 * either, same as domain/settings.ts.
 */

const CLOCK_HOUR_NAMES: readonly string[] = Array.from(
  { length: 12 },
  (_, i) => {
    const hour = i + 1;
    return [`clock${hour}`, `clock${hour}30`];
  }
).flat();

/** Slack's clock-face set, plus the other emoji people reach for to mean "time". */
const CLOCK_REACTION_NAMES = new Set([
  ...CLOCK_HOUR_NAMES,
  "alarm_clock",
  "stopwatch",
  "timer_clock",
]);

const THUMBS_UP_NAMES = new Set(["+1", "thumbsup"]);

/** Slack appends `::skin-tone-N` to a reaction name; the category ignores it. */
function baseReactionName(emojiName: string): string {
  return emojiName.split("::")[0] ?? emojiName;
}

export function isThumbsUpReaction(emojiName: string): boolean {
  return THUMBS_UP_NAMES.has(baseReactionName(emojiName));
}

export function isClockReaction(emojiName: string): boolean {
  return CLOCK_REACTION_NAMES.has(baseReactionName(emojiName));
}

export type AttendanceStatus = "attending" | "not_attending" | "no_response";

/**
 * The whole of the attendance rule: a 👍 (any skin tone) is Attending, no
 * matter what else is present. Anything else present with no 👍 is Not
 * Attending. Nothing at all is No Response. See ADR-0003.
 */
export function attendanceStatusFor(
  emojiNames: readonly string[]
): AttendanceStatus {
  if (emojiNames.length === 0) return "no_response";
  return emojiNames.some(isThumbsUpReaction) ? "attending" : "not_attending";
}

/**
 * True when a Clock Reaction is present without a 👍 from the same person —
 * they likely meant "I'm coming, just late" but will land in Not Attending
 * unless nudged to add 👍 too.
 */
export function needsLateNudge(emojiNames: readonly string[]): boolean {
  return (
    emojiNames.some(isClockReaction) && !emojiNames.some(isThumbsUpReaction)
  );
}

/**
 * The same rule as needsLateNudge, re-derived from an already-resynced
 * attendance row's status/has_clock_reaction instead of a live reaction
 * list — what the nudge's delayed re-check reads, so confirming someone
 * still lacks a 👍 doesn't need a second Slack fetch just to ask that.
 */
export function stillNeedsLateNudge(row: {
  status: "attending" | "not_attending" | null;
  hasClockReaction: boolean;
}): boolean {
  return row.status === "not_attending" && row.hasClockReaction;
}

export type MeetingType = "hourly" | "all_day";

/** Starting default, used until a Hawk Bot admin sets `default_all_day_hours`. */
export const DEFAULT_ALL_DAY_HOURS = 8;

/** Turns the raw `default_all_day_hours` setting string into a number. */
export function resolveAllDayHours(setting: string | undefined): number {
  return setting ? Number(setting) : DEFAULT_ALL_DAY_HOURS;
}

export function hoursCredited(args: {
  meetingType: MeetingType;
  startsAt: Date;
  endsAt: Date;
  defaultAllDayHours: number;
}): number {
  if (args.meetingType === "all_day") return args.defaultAllDayHours;
  const ms = args.endsAt.getTime() - args.startsAt.getTime();
  return ms / (1000 * 60 * 60);
}

export type SeasonRange = { start: Date; end: Date };

/**
 * Season is fixed at July 1 – June 30, not yet configurable. "July 1" is a
 * wall-clock date, so this reads `now` with local-time methods and relies
 * on the process's `TZ` environment variable (see config.ts).
 */
export function currentSeasonRange(now: Date): SeasonRange {
  const july = 6; // getMonth is zero-indexed
  const startYear =
    now.getMonth() > july || (now.getMonth() === july && now.getDate() >= 1)
      ? now.getFullYear()
      : now.getFullYear() - 1;
  const start = new Date(startYear, july, 1);
  const end = new Date(startYear + 1, july, 1);
  return { start, end };
}

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

const MONTH_ABBR = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** `isoDate()`'s `YYYY-MM-DD` is for filenames; this is for people to read. */
function formatDateHuman(d: Date): string {
  return `${MONTH_ABBR[d.getUTCMonth()] ?? ""} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export function formatDateRange(start: Date, end: Date): string {
  return `${formatDateHuman(start)} – ${formatDateHuman(end)}`;
}

export function attendancePercent(
  attending: number,
  notAttending: number,
  noResponse: number
): number {
  const total = attending + notAttending + noResponse;
  if (total === 0) return 0;
  return Math.round((attending / total) * 100);
}

export type AttendanceCsvRow = {
  userId: string;
  displayName: string;
  eventsAttending: number;
  eventsNotAttending: number;
  eventsNoResponse: number;
  hoursCredited: number;
};

const CSV_HEADER =
  "user_id,display_name,attending,not_attending,no_response,attendance_percent,hours_credited";

function csvField(value: string | number): string {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toAttendanceCsv(rows: readonly AttendanceCsvRow[]): string {
  const lines = rows.map((row) => {
    const percent = attendancePercent(
      row.eventsAttending,
      row.eventsNotAttending,
      row.eventsNoResponse
    );
    return [
      csvField(row.userId),
      csvField(row.displayName),
      csvField(row.eventsAttending),
      csvField(row.eventsNotAttending),
      csvField(row.eventsNoResponse),
      csvField(percent),
      csvField(row.hoursCredited),
    ].join(",");
  });
  return [CSV_HEADER, ...lines].join("\n") + "\n";
}

/**
 * Same aligned-column, code-block style as `formatAttendanceReportTable` —
 * a season-shaped row (`AttendanceCsvRow`) instead of a per-event one, for
 * previewing the season export's own data inline in Slack.
 */
export function formatSeasonAttendanceTable(
  rows: readonly AttendanceCsvRow[]
): string {
  if (rows.length === 0) return "```\n(no attendance data yet)\n```";

  const col = (label: string, values: readonly string[]) =>
    Math.max(label.length, ...values.map((v) => v.length));

  const percents = rows.map(
    (r) =>
      `${attendancePercent(r.eventsAttending, r.eventsNotAttending, r.eventsNoResponse)}%`
  );
  const nameWidth = col(
    "Name",
    rows.map((r) => r.displayName)
  );
  const attendingWidth = col(
    "Attending",
    rows.map((r) => String(r.eventsAttending))
  );
  const notAttendingWidth = col(
    "Not Attending",
    rows.map((r) => String(r.eventsNotAttending))
  );
  const noResponseWidth = col(
    "No Response",
    rows.map((r) => String(r.eventsNoResponse))
  );
  const percentWidth = col("Attendance", percents);

  const header =
    "Name".padEnd(nameWidth) +
    "  " +
    "Attending".padEnd(attendingWidth) +
    "  " +
    "Not Attending".padEnd(notAttendingWidth) +
    "  " +
    "No Response".padEnd(noResponseWidth) +
    "  " +
    "Attendance".padEnd(percentWidth) +
    "  " +
    "Hours";

  const lines = rows.map((r, i) =>
    (
      r.displayName.padEnd(nameWidth) +
      "  " +
      String(r.eventsAttending).padEnd(attendingWidth) +
      "  " +
      String(r.eventsNotAttending).padEnd(notAttendingWidth) +
      "  " +
      String(r.eventsNoResponse).padEnd(noResponseWidth) +
      "  " +
      (percents[i] ?? "").padEnd(percentWidth) +
      "  " +
      String(r.hoursCredited)
    ).trimEnd()
  );

  return ["```", header, ...lines, "```"].join("\n");
}

export type VerificationResult =
  | { ok: true }
  | { ok: false; reason: "resync_failed"; detail?: string }
  | { ok: false; reason: "coverage_mismatch"; missingUserIds: string[] };

/**
 * Reaction Cutoff Verification: the resync's own Slack calls have to have
 * succeeded, and every person with a currently-qualifying reaction has to
 * have a matching attendance record. A stale record for someone who since
 * removed their reaction is not a failure — only a reaction with nothing
 * recorded for it is, since that's the shape of bug this guards against.
 */
export function verifyAttendanceCoverage(args: {
  resyncSucceeded: boolean;
  /** A plain-English reason the resync failed, e.g. from `describeChannelAccessError` — omitted when unknown or resync succeeded. */
  resyncFailureDetail?: string;
  reactedUserIds: readonly string[];
  recordedUserIds: readonly string[];
}): VerificationResult {
  if (!args.resyncSucceeded) {
    return args.resyncFailureDetail
      ? { ok: false, reason: "resync_failed", detail: args.resyncFailureDetail }
      : { ok: false, reason: "resync_failed" };
  }
  const recorded = new Set(args.recordedUserIds);
  const missingUserIds = args.reactedUserIds.filter((id) => !recorded.has(id));
  if (missingUserIds.length > 0) {
    return { ok: false, reason: "coverage_mismatch", missingUserIds };
  }
  return { ok: true };
}

/** One plain-English description of a failed verification, shared by the admin DM and the retry command's reply. */
export function describeVerificationFailure(
  result: Extract<VerificationResult, { ok: false }>
): string {
  if (result.reason === "resync_failed") {
    return result.detail
      ? `the reaction resync failed: ${result.detail}`
      : "the reaction resync failed (a Slack API call errored)";
  }
  return `${result.missingUserIds.length} reacted user(s) have no matching attendance record`;
}

export type AttendanceReportRow = {
  displayName: string;
  status: AttendanceStatus;
  /** Raw reaction names, e.g. ["+1", "clock3"]; empty for No Response. */
  reactions: readonly string[];
  note: string | null;
};

/**
 * Human-readable "when" for an event: full date, plus a clock-time range
 * for anything that isn't an all-day meeting. Shared by the Check-in Post
 * (`slack/checkin.ts`) and the Event Attendance Report so the same event
 * reads the same way in both places.
 */
export function formatEventWhen(
  startsAt: Date,
  endsAt: Date,
  meetingType: MeetingType
): string {
  const dateStr = startsAt.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  if (meetingType === "all_day") return dateStr;
  const timeFmt: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
  };
  return `${dateStr}, ${startsAt.toLocaleTimeString("en-US", timeFmt)}–${endsAt.toLocaleTimeString("en-US", timeFmt)}`;
}

/**
 * The Event Attendance Report's top-level channel message. Labeled and
 * dated up front so it reads unambiguously as the final, locked report for
 * this one meeting rather than a status update. `hoursPerAttendee` is the
 * credited-hours figure from `hoursCredited()`, not a raw clock duration —
 * they only coincide for `hourly` meetings, since `all_day` is a fixed
 * setting. Past tense throughout — this posts after the Reaction Cutoff,
 * once responses are locked, so it's reporting what happened, not what's
 * expected to.
 */
export function formatAttendanceReportSummary(args: {
  eventTitle: string;
  rows: readonly AttendanceReportRow[];
  hoursPerAttendee: number;
  startsAt: Date;
  endsAt: Date;
  meetingType: MeetingType;
}): string {
  const attending = args.rows.filter((r) => r.status === "attending").length;
  const notAttending = args.rows.filter(
    (r) => r.status === "not_attending"
  ).length;
  const noResponse = args.rows.filter((r) => r.status === "no_response").length;
  const when = formatEventWhen(args.startsAt, args.endsAt, args.meetingType);
  return [
    ":calendar: *Meeting Attendance Report*",
    `> *${args.eventTitle}*`,
    `> ${when} (${args.hoursPerAttendee}h credited)`,
    "",
    `• ${attending} attended :thumbsup:`,
    `• ${notAttending} didn't attend :x:`,
    `• ${noResponse} no response :no_entry_sign:`,
  ].join("\n");
}

/** Past tense, same reasoning as the summary above — reported after the fact. */
const STATUS_LABEL: Record<AttendanceStatus, string> = {
  attending: "Attended",
  not_attending: "Didn't Attend",
  no_response: "No Response",
};

/**
 * The Event Attendance Report's threaded detail: one aligned row per
 * person — name, derived status (so a reader doesn't need to know the
 * 👍-wins-regardless precedence rule by heart), raw reactions, and their
 * Attendance Note if any.
 */
export function formatAttendanceReportTable(
  rows: readonly AttendanceReportRow[]
): string {
  if (rows.length === 0) return "```\n(no one on the roster)\n```";

  const reactionsText = (r: AttendanceReportRow) =>
    r.reactions.length > 0 ? r.reactions.join(" ") : "—";

  const nameWidth = Math.max(4, ...rows.map((r) => r.displayName.length));
  const statusWidth = Math.max(
    6,
    ...Object.values(STATUS_LABEL).map((s) => s.length)
  );
  const reactionsWidth = Math.max(
    9,
    ...rows.map((r) => reactionsText(r).length)
  );

  const header =
    "Name".padEnd(nameWidth) +
    "  " +
    "Status".padEnd(statusWidth) +
    "  " +
    "Reactions".padEnd(reactionsWidth) +
    "  " +
    "Note";

  const lines = rows.map((r) =>
    (
      r.displayName.padEnd(nameWidth) +
      "  " +
      STATUS_LABEL[r.status].padEnd(statusWidth) +
      "  " +
      reactionsText(r).padEnd(reactionsWidth) +
      "  " +
      (r.note ?? "")
    ).trimEnd()
  );

  return ["```", header, ...lines, "```"].join("\n");
}

export type Outcome = {
  status: "attending" | "not_attending" | null;
  hoursCredited: number | null;
};

/** Totals for one person's finalized Events, shared by reports and MCP. */
export function summarize(outcomes: readonly Outcome[]) {
  let attending = 0;
  let notAttending = 0;
  let noResponse = 0;
  let hours = 0;
  for (const o of outcomes) {
    if (o.status === "attending") {
      attending++;
      hours += o.hoursCredited ?? 0;
    } else if (o.status === "not_attending") {
      notAttending++;
    } else {
      noResponse++;
    }
  }
  return { attending, notAttending, noResponse, hours };
}
