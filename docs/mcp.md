# Hawk Bot MCP

Hawk Bot serves a read-only MCP endpoint at `https://bot.<domain>/mcp`, so an AI
assistant can read the meeting schedule and who's coming.

## Connect

1. Add `https://bot.<domain>/mcp` to the MCP client.
2. Sign in with Slack through Hawk Suite, then approve the client.

A connection lasts 90 days. See and end yours at `/oauth/connections`. An operator
can end everyone's with `npm run oauth:revoke -- --all`, or one person's with
`-- --subject slack:<team>:<user>`, in the container. Do that when someone leaves
the workspace, because Slack membership is checked only at sign-in.

## Tools

| Tool                     | What it returns                                                                                             | Who can use it                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `list_meetings`          | Team meetings and informational dates, their check-in times, and your own answer                            | Any member                                                                   |
| `get_meeting_attendance` | Names of people coming, who expects to be late or leave early, and counts of people not coming or no answer | Until the check-in closes, that meeting's Roster. After that, HawkBot Admins |
| `get_my_attendance`      | Your own totals, the same as `/hawkbot report attendance me`                                                | Any member, for themselves only                                              |

A meeting has no answers until its Check-in Post goes out. By default that is 4
hours before an hourly meeting and 4pm the day before an all-day one.

Left out on purpose: the Mentor/Teacher Calendar, the text of Attendance Notes,
the names of people who aren't coming or haven't answered, other people's
attendance history, and every kind of write. See
[ADR-0018](adr/0018-mcp-shows-only-what-slack-already-shows.md).

## Setup

Set `MCP_OAUTH_ENABLED=true`. It needs `HAWK_SUITE_TRUST_PROXY=true` and an HTTPS
`PUBLIC_URL`; Hawk Bot won't start without them. hawk_suite owns the gateway
routes. Access tokens last an hour, and refresh tokens are replaced on every use.
Tokens are stored only as hashes, and every tool call is recorded in
`oauth_audit` with the member and the tool, but not what was returned.
