import { createClerkClient } from "@clerk/backend";
import type {
  RelayAccountPreferences,
  RelayAdminCircleRecord,
  RelayCircleBadge,
  RelayListPeopleResponse,
  RelayPersonRecord,
} from "@t3tools/contracts/relay";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import * as RelayConfiguration from "../Config.ts";
import * as RelayDb from "../db.ts";
import { relayCircleMembers, relayCircles, relayUsers } from "../persistence/schema.ts";

const USER_PROFILE_REFRESH_MS = 60 * 60 * 1_000;

export class DirectoryPersistenceError extends Schema.TaggedError<DirectoryPersistenceError>()(
  "DirectoryPersistenceError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Directory persistence operation '${this.operation}' failed`;
  }
}

function defaultCircleNameFromSlug(slug: string): string {
  return slug
    .split(/[-_]+/u)
    .filter(Boolean)
    .map((part) => `${part[0]!.toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function normalizeCircleSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

function clerkDisplayName(user: {
  readonly firstName?: string | null;
  readonly lastName?: string | null;
  readonly username?: string | null;
  readonly emailAddresses?: ReadonlyArray<{ readonly id: string; readonly emailAddress: string }>;
  readonly primaryEmailAddressId?: string | null;
  readonly id: string;
}): { readonly displayName: string; readonly primaryEmail: string | null } {
  const primaryEmail =
    user.emailAddresses?.find((entry) => entry.id === user.primaryEmailAddressId)?.emailAddress ??
    user.emailAddresses?.[0]?.emailAddress ??
    null;
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  const displayName =
    fullName || user.username?.trim() || primaryEmail?.split("@")[0] || user.id.slice(0, 12);
  return {
    displayName,
    primaryEmail: primaryEmail ? primaryEmail.trim().toLowerCase() : null,
  };
}

export class Directory extends Context.Service<
  Directory,
  {
    readonly ensureUserProfile: (userId: string) => Effect.Effect<void, DirectoryPersistenceError>;
    readonly upsertUserProfile: (input: {
      readonly userId: string;
      readonly displayName: string;
      readonly primaryEmail: string | null;
      readonly avatarUrl: string | null;
    }) => Effect.Effect<void, DirectoryPersistenceError>;
    readonly getPreferences: (
      userId: string,
    ) => Effect.Effect<RelayAccountPreferences, DirectoryPersistenceError>;
    readonly updatePreferences: (
      userId: string,
      preferences: RelayAccountPreferences,
    ) => Effect.Effect<RelayAccountPreferences, DirectoryPersistenceError>;
    readonly listPeopleForUser: (
      userId: string,
    ) => Effect.Effect<RelayListPeopleResponse, DirectoryPersistenceError>;
    readonly lookupUserByEmail: (input: {
      readonly callerUserId: string;
      readonly email: string;
    }) => Effect.Effect<RelayPersonRecord | null, DirectoryPersistenceError>;
    readonly listAdminCircles: () => Effect.Effect<
      ReadonlyArray<RelayAdminCircleRecord>,
      DirectoryPersistenceError
    >;
    readonly addAdminCircleMember: (input: {
      readonly slug: string;
      readonly circleName?: string;
      readonly userId: string;
      readonly displayName?: string;
      readonly primaryEmail?: string | null;
      readonly avatarUrl?: string | null;
      readonly role?: string;
    }) => Effect.Effect<void, DirectoryPersistenceError>;
    readonly removeAdminCircleMember: (input: {
      readonly slug: string;
      readonly userId: string;
    }) => Effect.Effect<void, DirectoryPersistenceError>;
  }
>()("t3code-relay/accounts/Directory") {}

const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;
  const config = yield* RelayConfiguration.RelayConfiguration;

  const fetchClerkUser = (userId: string) =>
    Effect.tryPromise({
      try: async () => {
        const secretKey = Redacted.value(config.clerkSecretKey).trim();
        if (!secretKey || secretKey.includes("test-secret")) return null;
        const clerk = createClerkClient({ secretKey });
        const user = await clerk.users.getUser(userId);
        const { displayName, primaryEmail } = clerkDisplayName(user);
        return {
          userId: user.id,
          displayName,
          primaryEmail,
          avatarUrl: user.hasImage && user.imageUrl ? user.imageUrl : null,
        };
      },
      catch: (cause) => new DirectoryPersistenceError({ operation: "fetch_clerk_user", cause }),
    }).pipe(Effect.orElseSucceed(() => null));

  const fetchClerkUserByEmail = (email: string) =>
    Effect.tryPromise({
      try: async () => {
        const secretKey = Redacted.value(config.clerkSecretKey).trim();
        if (!secretKey || secretKey.includes("test-secret")) return null;
        const clerk = createClerkClient({ secretKey });
        const result = await clerk.users.getUserList({ emailAddress: [email], limit: 1 });
        const user = result.data[0];
        if (!user) return null;
        const { displayName, primaryEmail } = clerkDisplayName(user);
        return {
          userId: user.id,
          displayName,
          primaryEmail: primaryEmail ?? email,
          avatarUrl: user.hasImage && user.imageUrl ? user.imageUrl : null,
        };
      },
      catch: (cause) =>
        new DirectoryPersistenceError({ operation: "fetch_clerk_user_by_email", cause }),
    }).pipe(Effect.orElseSucceed(() => null));

  const upsertUserProfile: Directory["Service"]["upsertUserProfile"] = Effect.fn(
    "relay.directory.upsert_user_profile",
  )(function* (input) {
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const normalizedEmail = input.primaryEmail ? input.primaryEmail.trim().toLowerCase() : null;
    yield* db
      .insert(relayUsers)
      .values({
        userId: input.userId,
        displayName: input.displayName.trim() || input.userId,
        primaryEmail: normalizedEmail,
        avatarUrl: input.avatarUrl,
        autoAcceptShares: false,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: relayUsers.userId,
        set: {
          displayName: input.displayName.trim() || input.userId,
          primaryEmail: normalizedEmail,
          avatarUrl: input.avatarUrl,
          updatedAt: nowIso,
        },
      })
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "upsert_user_profile", cause }),
        ),
      );
  });

  const ensureUserProfile: Directory["Service"]["ensureUserProfile"] = Effect.fn(
    "relay.directory.ensure_user_profile",
  )(function* (userId) {
    const now = yield* DateTime.now;
    const rows = yield* db
      .select()
      .from(relayUsers)
      .where(eq(relayUsers.userId, userId))
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "read_user_profile", cause }),
        ),
      );
    const existing = rows[0];
    if (existing) {
      const updatedMs = Date.parse(existing.updatedAt);
      if (!Number.isNaN(updatedMs) && now.epochMilliseconds - updatedMs < USER_PROFILE_REFRESH_MS) {
        return;
      }
    }
    const fetched = yield* fetchClerkUser(userId);
    if (fetched) {
      yield* upsertUserProfile(fetched);
    } else if (!existing) {
      yield* upsertUserProfile({
        userId,
        displayName: userId,
        primaryEmail: null,
        avatarUrl: null,
      });
    }
  });

  const getPreferences: Directory["Service"]["getPreferences"] = Effect.fn(
    "relay.directory.get_preferences",
  )(function* (userId) {
    const rows = yield* db
      .select({ autoAcceptShares: relayUsers.autoAcceptShares })
      .from(relayUsers)
      .where(eq(relayUsers.userId, userId))
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "get_preferences", cause }),
        ),
      );
    return {
      autoAcceptShares: rows[0]?.autoAcceptShares ?? false,
    };
  });

  const updatePreferences: Directory["Service"]["updatePreferences"] = Effect.fn(
    "relay.directory.update_preferences",
  )(function* (userId, preferences) {
    yield* ensureUserProfile(userId);
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    yield* db
      .update(relayUsers)
      .set({
        autoAcceptShares: preferences.autoAcceptShares,
        updatedAt: nowIso,
      })
      .where(eq(relayUsers.userId, userId))
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "update_preferences", cause }),
        ),
      );
    return { autoAcceptShares: preferences.autoAcceptShares };
  });

  const listPeopleForUser: Directory["Service"]["listPeopleForUser"] = Effect.fn(
    "relay.directory.list_people_for_user",
  )(function* (userId) {
    const callerCirclesRows = yield* db
      .select({
        id: relayCircles.id,
        slug: relayCircles.slug,
        name: relayCircles.name,
      })
      .from(relayCircleMembers)
      .innerJoin(relayCircles, eq(relayCircleMembers.circleId, relayCircles.id))
      .where(eq(relayCircleMembers.userId, userId))
      .orderBy(asc(relayCircles.name))
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "list_caller_circles", cause }),
        ),
      );

    const circles: RelayCircleBadge[] = callerCirclesRows.map((row) => ({
      slug: row.slug,
      name: row.name,
    }));
    if (callerCirclesRows.length === 0) {
      return { circles, people: [] };
    }

    const circleById = new Map(callerCirclesRows.map((row) => [row.id, row]));
    const callerCircleIds = callerCirclesRows.map((row) => row.id);

    const peerMemberRows = yield* db
      .select({
        circleId: relayCircleMembers.circleId,
        userId: relayCircleMembers.userId,
      })
      .from(relayCircleMembers)
      .where(
        and(
          inArray(relayCircleMembers.circleId, callerCircleIds),
          ne(relayCircleMembers.userId, userId),
        ),
      )
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "list_circle_peers", cause }),
        ),
      );

    if (peerMemberRows.length === 0) {
      return { circles, people: [] };
    }

    const peerCircleMap = new Map<string, RelayCircleBadge[]>();
    for (const row of peerMemberRows) {
      const circle = circleById.get(row.circleId);
      if (!circle) continue;
      const list = peerCircleMap.get(row.userId) ?? [];
      if (!list.some((existing) => existing.slug === circle.slug)) {
        list.push({ slug: circle.slug, name: circle.name });
      }
      peerCircleMap.set(row.userId, list);
    }

    const peerUserIds = [...peerCircleMap.keys()];
    const userRows = yield* db
      .select()
      .from(relayUsers)
      .where(inArray(relayUsers.userId, peerUserIds))
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "list_peer_users", cause }),
        ),
      );
    const userById = new Map(userRows.map((row) => [row.userId, row]));

    const people: RelayPersonRecord[] = [];
    for (const peerUserId of peerUserIds) {
      const profile = userById.get(peerUserId);
      people.push({
        userId: peerUserId,
        displayName: profile?.displayName ?? peerUserId,
        primaryEmail: profile?.primaryEmail ?? null,
        avatarUrl: profile?.avatarUrl ?? null,
        circles: (peerCircleMap.get(peerUserId) ?? []).toSorted((a, b) =>
          a.name.localeCompare(b.name),
        ),
      });
    }
    people.sort((a, b) => a.displayName.localeCompare(b.displayName));

    return { circles, people };
  });

  const lookupUserByEmail: Directory["Service"]["lookupUserByEmail"] = Effect.fn(
    "relay.directory.lookup_user_by_email",
  )(function* ({ callerUserId, email }) {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;

    const cachedRows = yield* db
      .select()
      .from(relayUsers)
      .where(sql`lower(${relayUsers.primaryEmail}) = ${normalized}`)
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "lookup_user_by_email", cause }),
        ),
      );

    let target = cachedRows[0] ?? null;
    if (!target) {
      const fetched = yield* fetchClerkUserByEmail(normalized);
      if (!fetched) return null;
      yield* upsertUserProfile(fetched);
      target = {
        userId: fetched.userId,
        displayName: fetched.displayName,
        primaryEmail: fetched.primaryEmail,
        avatarUrl: fetched.avatarUrl,
        autoAcceptShares: false,
        updatedAt: DateTime.formatIso(yield* DateTime.now),
      };
    }

    if (target.userId === callerUserId) {
      return null;
    }

    // Attach only circles shared with caller.
    const { people } = yield* listPeopleForUser(callerUserId);
    const sharedPeer = people.find((person) => person.userId === target.userId);
    return {
      userId: target.userId,
      displayName: target.displayName,
      primaryEmail: target.primaryEmail,
      avatarUrl: target.avatarUrl,
      circles: sharedPeer?.circles ?? [],
    };
  });

  const listAdminCircles: Directory["Service"]["listAdminCircles"] = Effect.fn(
    "relay.directory.list_admin_circles",
  )(function* () {
    const circleRows = yield* db
      .select()
      .from(relayCircles)
      .orderBy(asc(relayCircles.slug))
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "list_admin_circles", cause }),
        ),
      );
    const memberRows = yield* db
      .select({
        circleId: relayCircleMembers.circleId,
        userId: relayCircleMembers.userId,
        role: relayCircleMembers.role,
        displayName: relayUsers.displayName,
        primaryEmail: relayUsers.primaryEmail,
      })
      .from(relayCircleMembers)
      .leftJoin(relayUsers, eq(relayCircleMembers.userId, relayUsers.userId))
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "list_admin_members", cause }),
        ),
      );

    return circleRows.map((circle) => ({
      slug: circle.slug,
      name: circle.name,
      members: memberRows
        .filter((member) => member.circleId === circle.id)
        .map((member) => ({
          userId: member.userId,
          displayName: member.displayName ?? member.userId,
          primaryEmail: member.primaryEmail ?? null,
          role: member.role,
        })),
    }));
  });

  const addAdminCircleMember: Directory["Service"]["addAdminCircleMember"] = Effect.fn(
    "relay.directory.add_admin_circle_member",
  )(function* (input) {
    const slug = normalizeCircleSlug(input.slug);
    if (!slug) return;
    const nowIso = DateTime.formatIso(yield* DateTime.now);
    const circleName = input.circleName?.trim() || defaultCircleNameFromSlug(slug);
    const circleId = `circle_${slug}`;

    yield* db
      .insert(relayCircles)
      .values({
        id: circleId,
        slug,
        name: circleName,
        createdAt: nowIso,
      })
      .onConflictDoNothing({ target: relayCircles.slug })
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "upsert_circle", cause }),
        ),
      );

    const existingCircles = yield* db
      .select({ id: relayCircles.id })
      .from(relayCircles)
      .where(eq(relayCircles.slug, slug))
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "find_circle_by_slug", cause }),
        ),
      );
    const resolvedCircleId = existingCircles[0]?.id ?? circleId;

    if (input.displayName || input.primaryEmail !== undefined || input.avatarUrl !== undefined) {
      yield* upsertUserProfile({
        userId: input.userId,
        displayName: input.displayName ?? input.primaryEmail?.split("@")[0] ?? input.userId,
        primaryEmail: input.primaryEmail ?? null,
        avatarUrl: input.avatarUrl ?? null,
      });
    } else {
      yield* ensureUserProfile(input.userId);
    }

    yield* db
      .insert(relayCircleMembers)
      .values({
        circleId: resolvedCircleId,
        userId: input.userId,
        role: input.role?.trim() || "member",
        joinedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: [relayCircleMembers.circleId, relayCircleMembers.userId],
        set: {
          role: input.role?.trim() || "member",
        },
      })
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "add_circle_member", cause }),
        ),
      );
  });

  const removeAdminCircleMember: Directory["Service"]["removeAdminCircleMember"] = Effect.fn(
    "relay.directory.remove_admin_circle_member",
  )(function* (input) {
    const slug = normalizeCircleSlug(input.slug);
    if (!slug) return;
    const circles = yield* db
      .select({ id: relayCircles.id })
      .from(relayCircles)
      .where(eq(relayCircles.slug, slug))
      .limit(1)
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "find_circle_by_slug", cause }),
        ),
      );
    const circle = circles[0];
    if (!circle) return;
    yield* db
      .delete(relayCircleMembers)
      .where(
        and(
          eq(relayCircleMembers.circleId, circle.id),
          eq(relayCircleMembers.userId, input.userId),
        ),
      )
      .pipe(
        Effect.mapError(
          (cause) => new DirectoryPersistenceError({ operation: "remove_circle_member", cause }),
        ),
      );
  });

  return Directory.of({
    ensureUserProfile,
    upsertUserProfile,
    getPreferences,
    updatePreferences,
    listPeopleForUser,
    lookupUserByEmail,
    listAdminCircles,
    addAdminCircleMember,
    removeAdminCircleMember,
  });
});

export const layer = Layer.effect(Directory, make);
