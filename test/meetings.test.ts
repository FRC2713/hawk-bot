import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  groupResponses,
  localDay,
  maySeeResponses,
} from "../src/domain/meetings.js";

test("open check-ins are for the Roster, closed ones for admins", () => {
  const see = (finalized: boolean, onRoster: boolean, isAdmin = false) =>
    maySeeResponses({ finalized, onRoster, isAdmin });
  assert.equal(see(false, true), true);
  assert.equal(see(false, false), false);
  assert.equal(see(true, true), false);
  assert.equal(see(true, false, true), true);
  assert.equal(see(false, false, true), true);
});

test("responses group by reaction, and an unanswered note is no response", () => {
  const row = (
    user_id: string,
    status: "attending" | "not_attending" | null,
    has_clock_reaction = 0
  ) => ({ user_id, status, has_clock_reaction });
  assert.deepEqual(
    groupResponses(
      ["UA", "UB", "UC", "UD", "UE"],
      [
        row("UA", "attending"),
        row("UB", "attending", 1),
        row("UC", "not_attending", 1),
        row("UD", "not_attending"),
        row("UE", null),
        row("ULATE", "attending"),
        row("UGONE", null),
      ]
    ),
    {
      coming: [
        { userId: "UA", lateOrLeavingEarly: false },
        { userId: "UB", lateOrLeavingEarly: true },
        { userId: "ULATE", lateOrLeavingEarly: false },
      ],
      unclear: ["UC"],
      notComing: 1,
      noResponse: 1,
    }
  );
});

test("dates are real local days, across daylight saving", () => {
  assert.equal(localDay("2026-02-30"), undefined);
  assert.equal(localDay("tomorrow"), undefined);
  const day = localDay("2026-03-07")!;
  assert.equal(addDays(day, 2).getHours(), 0);
  assert.equal(addDays(day, 2).getDate(), 9);
});
