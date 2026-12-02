import type { WebClient } from "@slack/web-api";
import {
  classifyUserGroup,
  type TeamRole,
  type TeamRoleGroupReport,
  type TeamRoleSettingKey,
  type UserGroupFacts,
} from "../domain/noResponseAlert.js";
import { log } from "../logger.js";
import { readUserGroupMemberIds } from "./authz.js";
import { fetchUsergroupList } from "./nameResolution.js";

/**
 * Looks at one Team Role's user group and says whether it can be trusted to
 * name a role's members: gathers the facts from Slack, then lets the pure
 * `classifyUserGroup` decide. Kept apart from `resolveUserGroupMemberIds`
 * because authz deliberately reads a broken group as "no members" — here that
 * same reading is exactly the silent failure to catch.
 */
export async function describeTeamRoleGroup(
  client: WebClient,
  args: { role: TeamRole; settingKey: TeamRoleSettingKey; groupId: string }
): Promise<{ report: TeamRoleGroupReport; memberIds: ReadonlySet<string> }> {
  const listing = await findInGroupList(client, args.groupId);
  // A group Slack says is gone or deactivated is already unusable; reading
  // its members would only add an error to the log.
  const settled =
    listing.kind === "not_found" ||
    (listing.kind === "found" && listing.deactivated);
  const memberIds = settled
    ? undefined
    : await readUserGroupMemberIds(client, args.groupId);

  const facts: UserGroupFacts = { listing, memberIds };
  return {
    report: {
      role: args.role,
      settingKey: args.settingKey,
      groupId: args.groupId,
      handle: listing.kind === "found" ? listing.handle : undefined,
      status: classifyUserGroup(facts),
    },
    memberIds: memberIds ?? new Set(),
  };
}

async function findInGroupList(
  client: WebClient,
  groupId: string
): Promise<UserGroupFacts["listing"]> {
  try {
    const match = (await fetchUsergroupList(client)).find(
      (g) => g.id === groupId
    );
    if (!match) return { kind: "not_found" };
    return {
      kind: "found",
      handle: match.handle ?? groupId,
      // Non-zero once a group is deactivated (see resolveUsergroupHandle).
      deactivated: Boolean(match.date_delete),
    };
  } catch (error) {
    log.warn("could not list user groups for Team Role check", {
      groupId,
      error: String(error),
    });
    return { kind: "unknown" };
  }
}
