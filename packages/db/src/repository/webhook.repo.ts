import { and, eq, isNull } from "drizzle-orm";

import type { dbClient } from "@kan/db/client";
import {
  boards,
  labels,
  webhookEvents,
  workspaceWebhooks,
} from "@kan/db/schema";
import { generateUID } from "@kan/shared/utils";

import type { WebhookEvent } from "../schema/webhooks";

export interface WebhookFilters {
  boardPublicId: string | null;
  labelPublicId: string | null;
}

type Subscription = WebhookFilters & { events: WebhookEvent[] };

function serializeSubscription({
  events,
  boardPublicId = null,
  labelPublicId = null,
}: Partial<WebhookFilters> & { events: WebhookEvent[] }) {
  // An older sender checks array.includes(event). Nest scoped events so it
  // skips the subscription instead of sending workspace-wide during rollback.
  return JSON.stringify(
    boardPublicId || labelPublicId
      ? [{ events, boardPublicId, labelPublicId }]
      : events,
  );
}

function isEventList(value: unknown): value is WebhookEvent[] {
  return (
    Array.isArray(value) &&
    value.every((event) => webhookEvents.some((name) => name === event))
  );
}

function isFilter(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length === 12);
}

function parseSubscription(raw: string): Subscription {
  const data: unknown = JSON.parse(raw);
  if (isEventList(data))
    return { events: data, boardPublicId: null, labelPublicId: null };
  if (Array.isArray(data) && data.length === 1) {
    const entry = data[0] as Partial<Subscription> | null;
    if (
      entry &&
      isEventList(entry.events) &&
      isFilter(entry.boardPublicId) &&
      isFilter(entry.labelPublicId) &&
      (entry.boardPublicId || entry.labelPublicId)
    )
      return {
        events: entry.events,
        boardPublicId: entry.boardPublicId,
        labelPublicId: entry.labelPublicId,
      };
  }
  throw new Error("Invalid webhook subscription");
}

export const findFilterBoard = async (
  db: dbClient,
  workspaceId: number,
  { boardPublicId, labelPublicId }: WebhookFilters,
) => {
  const [board] = await db
    .select({
      id: boards.id,
      type: boards.type,
      workspaceId: boards.workspaceId,
    })
    .from(boards)
    .leftJoin(labels, eq(labels.boardId, boards.id))
    .where(
      and(
        eq(boards.workspaceId, workspaceId),
        isNull(boards.deletedAt),
        boardPublicId ? eq(boards.publicId, boardPublicId) : undefined,
        labelPublicId
          ? and(eq(labels.publicId, labelPublicId), isNull(labels.deletedAt))
          : undefined,
      ),
    )
    .limit(1);
  return board;
};

export const create = async (
  db: dbClient,
  webhookInput: Partial<WebhookFilters> & {
    workspaceId: number;
    name: string;
    url: string;
    secret?: string;
    events: WebhookEvent[];
    createdBy: string;
  },
) => {
  const [webhook] = await db
    .insert(workspaceWebhooks)
    .values({
      publicId: generateUID(),
      workspaceId: webhookInput.workspaceId,
      name: webhookInput.name,
      url: webhookInput.url,
      secret: webhookInput.secret,
      events: serializeSubscription(webhookInput),
      createdBy: webhookInput.createdBy,
    })
    .returning({
      publicId: workspaceWebhooks.publicId,
      name: workspaceWebhooks.name,
      url: workspaceWebhooks.url,
      events: workspaceWebhooks.events,
      active: workspaceWebhooks.active,
      createdAt: workspaceWebhooks.createdAt,
    });

  return webhook
    ? {
        ...webhook,
        ...parseSubscription(webhook.events),
      }
    : null;
};

export const update = async (
  db: dbClient,
  webhookPublicId: string,
  webhookInput: Partial<WebhookFilters> & {
    name?: string;
    url?: string;
    secret?: string;
    events?: WebhookEvent[];
    active?: boolean;
    previous?: Subscription;
    expectedUpdatedAt?: Date | null;
  },
) => {
  const changesSubscription =
    webhookInput.events !== undefined ||
    webhookInput.boardPublicId !== undefined ||
    webhookInput.labelPublicId !== undefined;
  const previous = changesSubscription
    ? (webhookInput.previous ?? (await getByPublicId(db, webhookPublicId)))
    : null;
  if (changesSubscription && !previous) return null;
  const subscription = previous
    ? serializeSubscription({
        events: webhookInput.events ?? previous.events,
        boardPublicId:
          webhookInput.boardPublicId === undefined
            ? previous.boardPublicId
            : webhookInput.boardPublicId,
        labelPublicId:
          webhookInput.labelPublicId === undefined
            ? previous.labelPublicId
            : webhookInput.labelPublicId,
      })
    : undefined;

  const [result] = await db
    .update(workspaceWebhooks)
    .set({
      name: webhookInput.name,
      url: webhookInput.url,
      secret: webhookInput.secret,
      events: subscription,
      active: webhookInput.active,
      updatedAt: new Date(
        Math.max(
          Date.now(),
          (webhookInput.expectedUpdatedAt?.getTime() ?? 0) + 1,
        ),
      ),
    })
    .where(
      and(
        eq(workspaceWebhooks.publicId, webhookPublicId),
        webhookInput.expectedUpdatedAt === undefined
          ? undefined
          : webhookInput.expectedUpdatedAt === null
            ? isNull(workspaceWebhooks.updatedAt)
            : eq(workspaceWebhooks.updatedAt, webhookInput.expectedUpdatedAt),
        // Never overwrite a concurrent scope edit with a stale partial patch.
        previous
          ? eq(workspaceWebhooks.events, serializeSubscription(previous))
          : undefined,
      ),
    )
    .returning({
      publicId: workspaceWebhooks.publicId,
      name: workspaceWebhooks.name,
      url: workspaceWebhooks.url,
      events: workspaceWebhooks.events,
      active: workspaceWebhooks.active,
      createdAt: workspaceWebhooks.createdAt,
      updatedAt: workspaceWebhooks.updatedAt,
    });

  return result
    ? {
        ...result,
        ...parseSubscription(result.events),
      }
    : null;
};

export const getByPublicId = async (db: dbClient, webhookPublicId: string) => {
  const result = await db.query.workspaceWebhooks.findFirst({
    columns: {
      id: true,
      publicId: true,
      workspaceId: true,
      name: true,
      url: true,
      secret: true,
      events: true,
      active: true,
      createdAt: true,
      updatedAt: true,
    },
    where: eq(workspaceWebhooks.publicId, webhookPublicId),
  });

  return result
    ? {
        ...result,
        ...parseSubscription(result.events),
      }
    : null;
};

export const getAllByWorkspaceId = async (
  db: dbClient,
  workspaceId: number,
) => {
  const results = await db.query.workspaceWebhooks.findMany({
    columns: {
      publicId: true,
      name: true,
      url: true,
      events: true,
      active: true,
      createdAt: true,
      updatedAt: true,
    },
    where: eq(workspaceWebhooks.workspaceId, workspaceId),
  });

  return results.map((webhook) => ({
    ...webhook,
    ...parseSubscription(webhook.events),
  }));
};

/**
 * Returns active webhooks with secrets for server-side delivery (HMAC signing).
 * DO NOT expose this via the API or any client-facing endpoint.
 * Use getAllByWorkspaceId (which omits secrets) for the admin list endpoint.
 */
export const getActiveByWorkspaceId = async (
  db: dbClient,
  workspaceId: number,
) => {
  const results = await db.query.workspaceWebhooks.findMany({
    columns: {
      publicId: true,
      url: true,
      secret: true,
      events: true,
    },
    where: and(
      eq(workspaceWebhooks.workspaceId, workspaceId),
      eq(workspaceWebhooks.active, true),
    ),
  });

  return results.map((webhook) => ({
    ...webhook,
    ...parseSubscription(webhook.events),
  }));
};

export const hardDelete = (db: dbClient, webhookPublicId: string) => {
  return db
    .delete(workspaceWebhooks)
    .where(eq(workspaceWebhooks.publicId, webhookPublicId));
};
