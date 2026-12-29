import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, mock, test } from "node:test";
import { WebClient } from "@slack/web-api";
import { db } from "../src/db/client.js";
import {
  insertEvent,
  markCheckinPosted,
  markEventFinalized,
  saveInstallation,
  setAttendanceNote,
  setHoursCredited,
  snapshotRoster,
  upsertAttendanceReaction,
  type NewEvent,
} from "../src/db/repo.js";
import { addDays } from "../src/domain/meetings.js";
import { forgetAdminStatus } from "../src/slack/authz.js";
import { webRoutes } from "../src/web/routes.js";

const directory = mkdtempSync(join(tmpdir(), "hawk-bot-mcp-"));
Object.assign(process.env, {
  DATA_DIR: directory,
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  SLACK_SIGNING_SECRET: "test",
  SLACK_CLIENT_ID: "test",
  SLACK_CLIENT_SECRET: "test",
  SLACK_STATE_SECRET: "test-state-secret-0123456789",
  PUBLIC_URL: "https://bot.suite.test",
  GOOGLE_SERVICE_ACCOUNT_KEY_BASE64: "e30=",
  HAWK_SUITE_ISSUER: "https://apps.suite.test/",
  HAWK_SUITE_TRUST_PROXY: "true",
  HAWK_SUITE_TEAM_ID: "TTEAM",
  MCP_OAUTH_ENABLED: "true",
});
const origin = "https://bot.suite.test";
const callback = "http://127.0.0.1:34567/callback";
const names: Record<string, string> = {
  UALICE: "Alice",
  UBOB: "Bob",
  UCAM: "Cam",
  UDEE: "Dee",
};
const owners = new Set<string>();
const server = createServer(async (req, res) => {
  const route = webRoutes().find(
    (r) =>
      r.path === req.url?.split("?")[0] &&
      [r.method].flat().includes(req.method ?? "")
  );
  if (!route) {
    res.writeHead(404);
    res.end();
    return;
  }
  await route.handler(req, res);
});
let base = "";

const identity = (user: string, team = "TTEAM") => ({
  "x-token-subject": `slack:${team}:${user}`,
  "x-hawk-slack-team": team,
  "x-hawk-slack-user": user,
  "x-token-user-roles": "suite/member",
});
const post = (path: string, body: string | URLSearchParams, headers = {}) =>
  fetch(base + path, { method: "POST", redirect: "manual", body, headers });

async function requestAccess(user: string, headers = identity(user)) {
  const registered = await post(
    "/oauth/register",
    JSON.stringify({ client_name: "<Test> app", redirect_uris: [callback] }),
    {
      "content-type": "application/json",
      "x-forwarded-for": randomBytes(4).toString("hex"),
    }
  );
  assert.equal(registered.status, 201);
  const { client_id } = (await registered.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const page = await fetch(
    `${base}/oauth/authorize?${new URLSearchParams({
      client_id,
      response_type: "code",
      redirect_uri: callback,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: `${origin}/mcp`,
      state: "s",
    })}`,
    { headers }
  );
  const html = await page.text();
  const request = /name="request" value="([^"]+)"/.exec(html)?.[1] ?? "";
  return { client_id, verifier, page, html, request };
}

async function connect(user: string): Promise<string> {
  const { client_id, verifier, request } = await requestAccess(user);
  const approved = await post(
    "/oauth/authorize",
    new URLSearchParams({ request, decision: "approve" }),
    { ...identity(user), origin }
  );
  assert.equal(approved.status, 303);
  const code = new URL(approved.headers.get("location")!).searchParams.get(
    "code"
  )!;
  const issued = await post(
    "/oauth/token",
    new URLSearchParams({
      grant_type: "authorization_code",
      client_id,
      redirect_uri: callback,
      code,
      code_verifier: verifier,
    })
  );
  assert.equal(issued.status, 200);
  return ((await issued.json()) as { access_token: string }).access_token;
}

async function rpc(token: string, method: string, params: object) {
  const response = await post(
    "/mcp",
    JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    }
  );
  assert.equal(response.status, 200, await response.clone().text());
  return ((await response.json()) as { result: any }).result;
}
async function call(token: string, name: string, args: object = {}) {
  const result = await rpc(token, "tools/call", { name, arguments: args });
  const text: string = result.content[0].text;
  return result.isError ? { error: text } : JSON.parse(text);
}

const soon = addDays(new Date(), 2);
function meeting(title: string, extra: Partial<NewEvent> = {}): number {
  return insertEvent({
    calendarEventId: title,
    calendarLink: null,
    source: "google_calendar",
    calendarRole: "team_meeting",
    title,
    description: "",
    location: "Lab",
    meetingType: "hourly",
    startsAt: soon.toISOString(),
    endsAt: new Date(soon.getTime() + 2 * 3600_000).toISOString(),
    checkinAt: soon.toISOString(),
    reactionCutoffAt: soon.toISOString(),
    ...extra,
  });
}
let open = 0;
let closed = 0;
let unposted = 0;

before(async () => {
  mock.method(
    WebClient.prototype,
    "apiCall",
    async (method: string, args: { user: string }) => {
      assert.equal(method, "users.info");
      return {
        ok: true,
        user: {
          id: args.user,
          is_owner: owners.has(args.user),
          profile: { display_name: names[args.user] },
        },
      };
    }
  );
  saveInstallation({ teamId: "TTEAM", payload: { bot: { token: "test" } } });
  open = meeting("Open build");
  markCheckinPosted(open, "C1", "1");
  snapshotRoster(open, ["UALICE", "UBOB", "UCAM", "UDEE"]);
  upsertAttendanceReaction(open, "UALICE", "attending", false);
  upsertAttendanceReaction(open, "UBOB", "attending", true);
  upsertAttendanceReaction(open, "UCAM", "not_attending", false);
  setAttendanceNote(open, "UCAM", "private reason");
  closed = meeting("Closed build", {
    startsAt: addDays(new Date(), -2).toISOString(),
    endsAt: addDays(new Date(), -1).toISOString(),
  });
  markCheckinPosted(closed, "C1", "2");
  snapshotRoster(closed, ["UALICE", "UBOB"]);
  upsertAttendanceReaction(closed, "UALICE", "attending", false);
  setHoursCredited(closed, "UALICE", 3);
  markEventFinalized(closed);
  unposted = meeting("Later build");
  meeting("Mentors only", { calendarRole: "mentor" });
  meeting("School closed", { calendarRole: "informational" });
  meeting("Test fixture", { source: "manual_test" });
  const parent = meeting("Regional", { meetingType: "multi_day" });
  meeting("Regional day 1", {
    meetingType: "all_day",
    multidayParentId: parent,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});
beforeEach(() => {
  owners.clear();
  forgetAdminStatus();
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  mock.restoreAll();
  rmSync(directory, { recursive: true, force: true });
});

test("an MCP client is refused and told where to sign in", async () => {
  for (const authorization of [undefined, "Bearer nope"]) {
    const response = await post("/mcp", "{}", {
      "content-type": "application/json",
      // A browser session must never authorize an MCP call.
      ...identity("UALICE"),
      ...(authorization ? { authorization } : {}),
    });
    assert.equal(response.status, 401);
    assert.match(
      response.headers.get("www-authenticate")!,
      /resource_metadata="https:\/\/bot\.suite\.test\/\.well-known\/oauth-protected-resource\/mcp"/
    );
  }
  const metadata = await fetch(
    `${base}/.well-known/oauth-protected-resource/mcp`
  );
  assert.equal(
    ((await metadata.json()) as { resource: string }).resource,
    `${origin}/mcp`
  );
});

test("consent needs a member of the installed workspace and a same-origin approval", async () => {
  assert.equal((await fetch(`${base}/oauth/authorize`)).status, 401);
  const { page, html, request } = await requestAccess("UALICE");
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.match(html, /&lt;Test&gt; app/);
  const approve = (headers: object) =>
    post(
      "/oauth/authorize",
      new URLSearchParams({ request, decision: "approve" }),
      headers
    );
  assert.equal(
    (await approve({ ...identity("UALICE"), origin: "https://evil.test" }))
      .status,
    403
  );
  // Another member can't approve it, and trying doesn't use it up.
  assert.equal((await approve({ ...identity("UBOB"), origin })).status, 400);
  assert.equal((await approve({ ...identity("UALICE"), origin })).status, 303);
  assert.equal((await approve({ ...identity("UALICE"), origin })).status, 400);
});

test("only the read-only meeting tools are offered, and calls are audited", async () => {
  const token = await connect("UALICE");
  const { tools } = await rpc(token, "tools/list", {});
  assert.deepEqual(
    tools.map((t: { name: string }) => t.name),
    ["list_meetings", "get_meeting_attendance", "get_my_attendance"]
  );
  assert.ok(
    tools.every(
      (t: { annotations: { readOnlyHint: boolean } }) =>
        t.annotations.readOnlyHint
    )
  );
  await call(token, "get_my_attendance");
  assert.deepEqual(
    db()
      .prepare(
        "SELECT subject, detail FROM oauth_audit WHERE event = 'tool_call' ORDER BY id DESC LIMIT 1"
      )
      .get(),
    { subject: "slack:TTEAM:UALICE", detail: "get_my_attendance" }
  );
});

test("the schedule leaves out the mentor calendar and test events", async () => {
  const token = await connect("UALICE");
  const { meetings } = await call(token, "list_meetings");
  const titles = meetings.map((m: { title: string }) => m.title).sort();
  assert.deepEqual(titles, [
    "Later build",
    "Open build",
    "Regional",
    "School closed",
  ]);
  const find = (title: string) =>
    meetings.find((m: { title: string }) => m.title === title);
  assert.equal(find("Open build").your_response, "attending");
  assert.equal(find("Later build").check_in.state, "not_posted");
  assert.equal(find("Regional").days.length, 1);
  assert.match(
    (await call(token, "list_meetings", { from: "2026-02-30" })).error,
    /not a real date/
  );
});

test("who's coming names only people coming, and never repeats notes", async () => {
  const token = await connect("UALICE");
  const result = await call(token, "get_meeting_attendance", {
    meeting_id: open,
  });
  assert.deepEqual(result.responses.coming, [
    { name: "Alice", late_or_leaving_early: false },
    { name: "Bob", late_or_leaving_early: true },
  ]);
  assert.deepEqual(result.responses.counts, {
    coming: 2,
    unclear: 0,
    not_coming: 1,
    no_response: 1,
  });
  assert.doesNotMatch(JSON.stringify(result), /private reason|Cam|Dee/);
  const later = await call(token, "get_meeting_attendance", {
    meeting_id: unposted,
  });
  assert.equal(later.responses, null);
});

test("people off the check-in list, and past meetings, need a Hawk Bot admin", async () => {
  const outsider = await connect("UEVE");
  const alice = await connect("UALICE");
  const see = (token: string, meeting_id: number) =>
    call(token, "get_meeting_attendance", { meeting_id });
  assert.match((await see(outsider, open)).error, /check-in list/);
  assert.match((await see(alice, closed)).error, /has closed/);
  owners.add("UEVE");
  forgetAdminStatus();
  assert.equal((await see(outsider, closed)).responses.counts.coming, 1);
  assert.match((await see(outsider, 9999)).error, /No team meeting/);
});

test("my attendance covers only the signed-in member", async () => {
  const range = {
    from: addDays(new Date(), -5).toLocaleDateString("en-CA"),
    to: new Date().toLocaleDateString("en-CA"),
  };
  const mine = await call(await connect("UALICE"), "get_my_attendance", range);
  assert.equal(mine.attending, 1);
  assert.equal(mine.hours_credited, 3);
  assert.equal(mine.attendance_percent, 100);
  const bobs = await call(await connect("UBOB"), "get_my_attendance", range);
  assert.equal(bobs.attending, 0);
  assert.equal(bobs.no_response, 1);
});

test("disconnecting ends access at once, for your own apps only", async () => {
  const token = await connect("UCAM");
  const page = await (
    await fetch(`${base}/oauth/connections`, { headers: identity("UCAM") })
  ).text();
  const grant = /name="grant" value="(\d+)"/.exec(page)![1]!;
  const disconnect = (user: string) =>
    post("/oauth/connections", new URLSearchParams({ grant }), {
      ...identity(user),
      origin,
    });
  assert.equal((await disconnect("UBOB")).status, 400);
  assert.ok((await call(token, "list_meetings")).meetings);
  assert.equal((await disconnect("UCAM")).status, 303);
  const refused = await post("/mcp", "{}", {
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
  });
  assert.equal(refused.status, 401);
});

test("oversized and malformed requests are refused", async () => {
  const token = await connect("UALICE");
  const send = (body: string, type = "application/json") =>
    post("/mcp", body, {
      "content-type": type,
      authorization: `Bearer ${token}`,
    });
  assert.equal((await send("{")).status, 400);
  assert.equal((await send("{}", "text/plain")).status, 415);
  const get = await fetch(`${base}/mcp`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(get.status, 405);
});
