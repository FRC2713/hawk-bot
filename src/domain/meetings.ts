/**
 * Who may see an Event's responses over MCP, and how they're summed up. Pure,
 * like the rest of domain/.
 *
 * The rule is what Slack already shows. While an Event is open, everyone on its
 * Roster can see the reactions on its Check-in Post. Once it's final, who came
 * is a person's attendance record, which only HawkBot Admins can report on.
 */
export function maySeeResponses(args: {
  finalized: boolean;
  onRoster: boolean;
  isAdmin: boolean;
}): boolean {
  return args.isAdmin || (!args.finalized && args.onRoster);
}

type ResponseRow = {
  user_id: string;
  status: "attending" | "not_attending" | null;
  has_clock_reaction: number;
};

/**
 * Splits a Roster by response. `unclear` is a Clock Reaction with no 👍: it
 * counts as Not Attending (ADR-0003), but the person probably meant "late".
 */
export function groupResponses(
  roster: readonly string[],
  rows: readonly ResponseRow[]
) {
  const byUser = new Map(rows.map((row) => [row.user_id, row]));
  const everyone = new Set(roster);
  for (const row of rows) if (row.status) everyone.add(row.user_id);
  const coming: { userId: string; lateOrLeavingEarly: boolean }[] = [];
  const unclear: string[] = [];
  let notComing = 0;
  let noResponse = 0;
  for (const userId of everyone) {
    const row = byUser.get(userId);
    const clock = Boolean(row?.has_clock_reaction);
    if (row?.status === "attending")
      coming.push({ userId, lateOrLeavingEarly: clock });
    else if (row?.status === "not_attending") {
      if (clock) unclear.push(userId);
      else notComing++;
    } else noResponse++;
  }
  return { coming, unclear, notComing, noResponse };
}

/**
 * `YYYY-MM-DD` as local midnight. Like Season boundaries, a date is wall-clock,
 * so this relies on the process's `TZ`. Undefined for a date that isn't real.
 */
export function localDay(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const [year, month, day] = match.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  const date = new Date(year, month - 1, day);
  return date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : undefined;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}
