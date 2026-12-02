import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_NO_RESPONSE_ALERT_THRESHOLD,
  DEFAULT_NO_RESPONSE_ALERT_TIMING,
  formatNoResponseAlertDetail,
  classifyUserGroup,
  formatNoResponseAlertSummary,
  formatTeamRoleGroupWarning,
  isNoResponseStreak,
  planTeamRoleEvaluation,
  resolveNoResponseAlertRoles,
  resolveNoResponseAlertThreshold,
  type RecentMeetingOutcome,
  type TeamRoleGroupReport,
  type TeamRoleGroupStatus,
} from "../src/domain/noResponseAlert.js";

process.env.TZ = "UTC";

function outcome(
  status: "attending" | "not_attending" | null,
  daysAgo: number,
  title = "Team Practice"
): RecentMeetingOutcome {
  return {
    status,
    title,
    startsAt: new Date(Date.UTC(2026, 7, 15 - daysAgo)),
  };
}

test("exactly threshold outcomes, all No Response, is flagged", () => {
  const outcomes = [outcome(null, 0), outcome(null, 2), outcome(null, 5)];
  assert.equal(isNoResponseStreak(outcomes, 3), true);
});

test("more outcomes than threshold, trailing window all No Response, is still flagged even though older history wasn't", () => {
  const outcomes = [
    outcome(null, 0),
    outcome(null, 2),
    outcome(null, 5),
    outcome("attending", 8),
    outcome("attending", 10),
  ];
  assert.equal(isNoResponseStreak(outcomes, 3), true);
});

test("a real response as the most recent outcome breaks the streak, even if older ones were No Response", () => {
  const outcomes = [
    outcome("not_attending", 0),
    outcome(null, 2),
    outcome(null, 5),
  ];
  assert.equal(isNoResponseStreak(outcomes, 3), false);
});

test("a real response further back than the most recent one also breaks the streak", () => {
  const outcomes = [
    outcome(null, 0),
    outcome("attending", 2),
    outcome(null, 5),
    outcome(null, 8),
  ];
  assert.equal(isNoResponseStreak(outcomes, 3), false);
});

test("fewer outcomes than threshold is never flagged, regardless of status", () => {
  const outcomes = [outcome(null, 0), outcome(null, 2)];
  assert.equal(isNoResponseStreak(outcomes, 3), false);
});

test("no outcomes at all is never flagged", () => {
  assert.equal(isNoResponseStreak([], 3), false);
});

test("the default schedule is Monday 9am, distinct from the Weekly Summary Post's Sunday noon default", () => {
  assert.deepEqual(DEFAULT_NO_RESPONSE_ALERT_TIMING, {
    dayOfWeek: 1,
    hour: 9,
    minute: 0,
  });
});

test("an unset threshold setting falls back to the default", () => {
  assert.equal(
    resolveNoResponseAlertThreshold(undefined),
    DEFAULT_NO_RESPONSE_ALERT_THRESHOLD
  );
});

test("a set threshold setting parses to a number", () => {
  assert.equal(resolveNoResponseAlertThreshold("5"), 5);
});

test("the summary names the threshold and nothing about who's flagged", () => {
  const text = formatNoResponseAlertSummary({ threshold: 3 });
  assert.match(text, /Missed 3 meetings with no response/);
});

test("someone solely in the mentor group resolves to just mentor", () => {
  assert.deepEqual(
    resolveNoResponseAlertRoles({
      userId: "U1",
      studentGroupMemberIds: new Set(),
      mentorGroupMemberIds: new Set(["U1"]),
    }),
    ["mentor"]
  );
});

test("someone solely in the student group resolves to just student", () => {
  assert.deepEqual(
    resolveNoResponseAlertRoles({
      userId: "U1",
      studentGroupMemberIds: new Set(["U1"]),
      mentorGroupMemberIds: new Set(),
    }),
    ["student"]
  );
});

test("someone in both groups resolves to both roles, not a tie-break", () => {
  assert.deepEqual(
    resolveNoResponseAlertRoles({
      userId: "U1",
      studentGroupMemberIds: new Set(["U1"]),
      mentorGroupMemberIds: new Set(["U1"]),
    }),
    ["student", "mentor"]
  );
});

test("someone in neither group resolves to no roles", () => {
  assert.deepEqual(
    resolveNoResponseAlertRoles({
      userId: "U1",
      studentGroupMemberIds: new Set(["U2"]),
      mentorGroupMemberIds: new Set(["U3"]),
    }),
    []
  );
});

test("both groups empty still resolves to no roles, not a default one", () => {
  assert.deepEqual(
    resolveNoResponseAlertRoles({
      userId: "U1",
      studentGroupMemberIds: new Set(),
      mentorGroupMemberIds: new Set(),
    }),
    []
  );
});

test("the detail is headed by its role's label", () => {
  const text = formatNoResponseAlertDetail({ role: "mentor", flagged: [] });
  assert.match(text, /^\*Mentors\*/);
});

test("the detail names one flagged person and every meeting they missed", () => {
  const text = formatNoResponseAlertDetail({
    role: "student",
    flagged: [
      {
        displayName: "Jordan Smith",
        missedMeetings: [
          { title: "Team Practice", startsAt: new Date(Date.UTC(2026, 7, 5)) },
          {
            title: "Scrimmage Prep",
            startsAt: new Date(Date.UTC(2026, 7, 7)),
          },
          { title: "Team Practice", startsAt: new Date(Date.UTC(2026, 7, 12)) },
        ],
      },
    ],
  });
  assert.match(text, /Jordan Smith/);
  assert.match(text, /Team Practice/);
  assert.match(text, /Scrimmage Prep/);
  assert.equal(text.match(/Team Practice/g)?.length, 2);
});

test("differing meeting lists fall back to a block per flagged person", () => {
  const text = formatNoResponseAlertDetail({
    role: "student",
    flagged: [
      {
        displayName: "Jordan Smith",
        missedMeetings: [
          { title: "Team Practice", startsAt: new Date(Date.UTC(2026, 7, 5)) },
        ],
      },
      {
        displayName: "Alex Chen",
        missedMeetings: [
          { title: "Build Session", startsAt: new Date(Date.UTC(2026, 7, 6)) },
        ],
      },
    ],
  });
  assert.match(text, /Jordan Smith/);
  assert.match(text, /Alex Chen/);
  assert.match(text, /Build Session/);
  // Per-person mode bolds each name as its own block header.
  assert.match(text, /\*Jordan Smith\*/);
  assert.match(text, /\*Alex Chen\*/);
});

test("identical meeting lists are printed once, with names just bulleted underneath", () => {
  const sharedMeetings = [
    { title: "Team Practice", startsAt: new Date(Date.UTC(2026, 7, 5)) },
    { title: "Scrimmage Prep", startsAt: new Date(Date.UTC(2026, 7, 7)) },
    { title: "Team Practice", startsAt: new Date(Date.UTC(2026, 7, 12)) },
  ];
  const text = formatNoResponseAlertDetail({
    role: "mentor",
    flagged: [
      { displayName: "Jordan Smith", missedMeetings: sharedMeetings },
      { displayName: "Alex Chen", missedMeetings: sharedMeetings },
    ],
  });
  assert.match(text, /• Jordan Smith/);
  assert.match(text, /• Alex Chen/);
  // Not bolded as a per-person block header, and the meeting lines appear
  // exactly once rather than once per person.
  assert.doesNotMatch(text, /\*Jordan Smith\*/);
  assert.equal(text.match(/Team Practice/g)?.length, 2);
  assert.equal(text.match(/Scrimmage Prep/g)?.length, 1);
});

test("a differing subset among otherwise-matching people still falls back to per-person blocks", () => {
  const firstMeeting = {
    title: "Team Practice",
    startsAt: new Date(Date.UTC(2026, 7, 5)),
  };
  const sharedMeetings = [
    firstMeeting,
    { title: "Team Practice", startsAt: new Date(Date.UTC(2026, 7, 12)) },
  ];
  const text = formatNoResponseAlertDetail({
    role: "student",
    flagged: [
      { displayName: "Jordan Smith", missedMeetings: sharedMeetings },
      { displayName: "Alex Chen", missedMeetings: sharedMeetings },
      {
        displayName: "Sam Lee",
        // Same first meeting, different second one — recently rejoined.
        missedMeetings: [
          firstMeeting,
          { title: "Build Session", startsAt: new Date(Date.UTC(2026, 7, 12)) },
        ],
      },
    ],
  });
  assert.match(text, /\*Jordan Smith\*/);
  assert.match(text, /\*Sam Lee\*/);
  assert.match(text, /Build Session/);
});

test("a lone flagged person always gets their own block, never the bulleted-list shorthand", () => {
  const text = formatNoResponseAlertDetail({
    role: "student",
    flagged: [
      {
        displayName: "Jordan Smith",
        missedMeetings: [
          { title: "Team Practice", startsAt: new Date(Date.UTC(2026, 7, 5)) },
        ],
      },
    ],
  });
  assert.match(text, /\*Jordan Smith\*/);
  assert.doesNotMatch(text, /• Jordan Smith/);
});

const found = (deactivated = false) =>
  ({ kind: "found", handle: "students", deactivated }) as const;

test("a live group with members is ok", () => {
  assert.equal(
    classifyUserGroup({ listing: found(), memberIds: new Set(["U1"]) }),
    "ok"
  );
});

test("a deactivated group is disabled even if it still lists members", () => {
  assert.equal(
    classifyUserGroup({ listing: found(true), memberIds: new Set(["U1"]) }),
    "disabled"
  );
});

test("a group missing from the workspace list is not_found", () => {
  assert.equal(
    classifyUserGroup({
      listing: { kind: "not_found" },
      memberIds: undefined,
    }),
    "not_found"
  );
});

test("a live group whose members couldn't be read is unreadable, not empty", () => {
  assert.equal(
    classifyUserGroup({ listing: found(), memberIds: undefined }),
    "unreadable"
  );
});

test("a live group with zero members is empty", () => {
  assert.equal(
    classifyUserGroup({ listing: found(), memberIds: new Set() }),
    "empty"
  );
});

test("when the group list itself can't be fetched, membership decides", () => {
  const unknown = { kind: "unknown" } as const;
  assert.equal(
    classifyUserGroup({ listing: unknown, memberIds: new Set(["U1"]) }),
    "ok"
  );
  assert.equal(
    classifyUserGroup({ listing: unknown, memberIds: undefined }),
    "unreadable"
  );
});

function report(
  role: "student" | "mentor",
  status: TeamRoleGroupStatus,
  handle: string | undefined = role === "student" ? "students" : "mentors"
): TeamRoleGroupReport {
  return {
    role,
    settingKey: role === "student" ? "student_usergroup" : "mentor_usergroup",
    groupId: role === "student" ? "S_STUDENTS" : "S_MENTORS",
    handle,
    status,
  };
}

test("a healthy pair evaluates both roles and warns about nothing", () => {
  const plan = planTeamRoleEvaluation([
    report("student", "ok"),
    report("mentor", "ok"),
  ]);
  assert.deepEqual(plan.evaluated, ["student", "mentor"]);
  assert.deepEqual(plan.skipped, []);
});

test("only the unusable role is skipped", () => {
  const plan = planTeamRoleEvaluation([
    report("student", "disabled"),
    report("mentor", "ok"),
  ]);
  assert.deepEqual(plan.evaluated, ["mentor"]);
  assert.deepEqual(
    plan.skipped.map((g) => g.role),
    ["student"]
  );
});

test("both roles unusable evaluates nothing", () => {
  const plan = planTeamRoleEvaluation([
    report("student", "not_found"),
    report("mentor", "empty"),
  ]);
  assert.deepEqual(plan.evaluated, []);
  assert.equal(plan.skipped.length, 2);
});

test("the admin warning names the setting key, the group, the problem and the fix", () => {
  const text = formatTeamRoleGroupWarning([
    report("student", "disabled", "old-test-group"),
  ]);
  assert.match(text, /`student_usergroup` \(@old-test-group\)/);
  assert.match(text, /deactivated/);
  assert.match(text, /`\/hawkbot config set student_usergroup <handle>`/);
});

test("the admin warning falls back to the group id when the handle is unknown", () => {
  const text = formatTeamRoleGroupWarning([
    { ...report("mentor", "not_found"), handle: undefined },
  ]);
  assert.match(text, /`mentor_usergroup` \(S_MENTORS\)/);
  assert.match(text, /can't be found/);
});

test("one admin warning covers both roles", () => {
  const text = formatTeamRoleGroupWarning([
    report("student", "empty"),
    report("mentor", "unreadable"),
  ]);
  assert.match(text, /student_usergroup/);
  assert.match(text, /mentor_usergroup/);
  assert.match(text, /has no members/);
  assert.match(text, /couldn't be read/);
});

test("the summary says which list was skipped, without setting keys or handles", () => {
  const text = formatNoResponseAlertSummary({
    threshold: 3,
    skippedRoles: ["student"],
  });
  assert.match(text, /Missed 3 meetings/);
  assert.match(text, /Students list skipped/);
  assert.match(text, /Admins have been notified/);
  assert.doesNotMatch(text, /usergroup/);
});

test("the summary is unchanged when nothing was skipped", () => {
  assert.equal(
    formatNoResponseAlertSummary({ threshold: 3, skippedRoles: [] }),
    formatNoResponseAlertSummary({ threshold: 3 })
  );
  assert.equal(
    formatNoResponseAlertSummary({ threshold: 3 }),
    "*Report: Missed 3 meetings with no response*"
  );
});
