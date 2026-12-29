# MCP shows a member only what Slack already shows them

Members can connect an AI assistant to Hawk Bot at `/mcp` (`docs/mcp.md`). It is the first way to read attendance outside Slack, and most of the people in it are students, so the rule is that it never tells a member something Slack wouldn't.

While an Event is open, everyone on its Roster can see the reactions on its Check-in Post, so they may ask who's coming. After the Reaction Cutoff, who came is a person's attendance record, and only a HawkBot Admin may see it, the same line Attendance Reporting already draws. A member's own totals stay self-serve.

Some things are left out even though a Roster member could find them in Slack, because planning a meeting doesn't need them and an AI provider would receive them: Attendance Note text, and the names of people who aren't coming or haven't answered (they're counted instead). The Mentor/Teacher Calendar is left out entirely.

Sign-in reuses hawk_suite's gateway (ADR-0017). Hawk Bot issues its own tokens for `/mcp` only, the way hawk-eye and hawk-shop do, and adds no Slack scope. A gateway session never authorizes an MCP call, and an MCP token never opens a web page.
