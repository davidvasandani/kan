import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";

import type { dbClient } from "@kan/db/client";
import {
  boards,
  cardDependencies,
  cards,
  lists,
  workspaces,
} from "@kan/db/schema";

import type { DbTransaction, Slot } from "./position";
import { activeCard, reorderInTransaction } from "./card.repo";
import * as cardActivityRepo from "./cardActivity.repo";

const listNamed = (name: string) => sql`lower(btrim(${lists.name})) = ${name}`;
const isDone = (name: string) => name.trim().toLowerCase() === "done";
const cardReference = {
  publicId: cards.publicId,
  title: cards.title,
  cardNumber: cards.cardNumber,
  done: sql<boolean>`${listNamed("done")}`,
};

export class CardDependencyError extends Error {}

export async function linksForCard(
  db: dbClient | DbTransaction,
  cardId: number,
  boardId: number,
) {
  const links = await db
    .select({
      ...cardReference,
      blockedBy: eq(cardDependencies.cardId, cardId),
      archivedAt: cards.archivedAt,
    })
    .from(cardDependencies)
    .innerJoin(
      cards,
      sql`${cards.id} = case when ${cardDependencies.cardId} = ${cardId}
      then ${cardDependencies.blockerId} else ${cardDependencies.cardId} end`,
    )
    .innerJoin(lists, eq(lists.id, cards.listId))
    .where(
      and(
        or(
          eq(cardDependencies.cardId, cardId),
          eq(cardDependencies.blockerId, cardId),
        ),
        eq(lists.boardId, boardId),
        isNull(lists.deletedAt),
        isNull(cards.deletedAt),
      ),
    )
    .orderBy(asc(cards.title), asc(cards.id));
  return links;
}

export async function blockedCardIds(
  db: dbClient | DbTransaction,
  boardId: number,
  cardIds: number[],
) {
  if (!cardIds.length) return new Set<number>();
  const blocked = await db
    .selectDistinct({ cardId: cardDependencies.cardId })
    .from(cardDependencies)
    .innerJoin(cards, eq(cards.id, cardDependencies.blockerId))
    .innerJoin(lists, eq(lists.id, cards.listId))
    .where(
      and(
        inArray(cardDependencies.cardId, cardIds),
        eq(lists.boardId, boardId),
        isNull(cards.deletedAt),
        isNull(lists.deletedAt),
        sql`not (${listNamed("done")})`,
      ),
    );
  return new Set(blocked.map(({ cardId }) => cardId));
}

export async function searchCandidates(
  db: dbClient,
  cardId: number,
  boardId: number,
  query: string,
) {
  const ticket = sql`lower(${workspaces.cardPrefix} || '-' || ${cards.cardNumber}::text)`;
  const exactTicket = sql`${ticket} = lower(${query})`;

  return db
    .select(cardReference)
    .from(cards)
    .innerJoin(lists, eq(lists.id, cards.listId))
    .innerJoin(boards, eq(boards.id, lists.boardId))
    .innerJoin(workspaces, eq(workspaces.id, boards.workspaceId))
    .where(
      and(
        eq(lists.boardId, boardId),
        ne(cards.id, cardId),
        activeCard,
        isNull(lists.deletedAt),
        or(
          exactTicket,
          sql`strpos(lower(${cards.title}), lower(${query})) > 0`,
        ),
        sql`not exists (
        select 1 from ${cardDependencies}
        where ${cardDependencies.cardId} = ${cardId}
          and ${cardDependencies.blockerId} = ${cards.id}
      )`,
      ),
    )
    .orderBy(
      sql`${exactTicket} desc nulls last`,
      asc(cards.title),
      asc(cards.id),
    )
    .limit(20);
}

// Serialize graph edits and list moves on each affected board. Lock in board ID
// order when moving across boards so two moves cannot lock each other out.
async function lockBoards(tx: DbTransaction, boardIds: number[]) {
  for (const id of [...new Set(boardIds)].sort((a, b) => a - b)) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`kan.card_dependency.${id}`}, 0))`,
    );
  }
}

function findCard(tx: DbTransaction, publicId: string, boardId: number) {
  return tx
    .select({
      id: cards.id,
      listId: lists.id,
      listName: lists.name,
      archivedAt: cards.archivedAt,
      cardNumber: cards.cardNumber,
    })
    .from(cards)
    .innerJoin(lists, eq(lists.id, cards.listId))
    .where(
      and(
        eq(lists.boardId, boardId),
        eq(cards.publicId, publicId),
        isNull(cards.deletedAt),
        isNull(lists.deletedAt),
      ),
    )
    .then(([card]) => card);
}

async function releaseCards(
  tx: DbTransaction,
  input: {
    boardId: number;
    cardIds: number[];
    userId: string;
  },
) {
  if (!input.cardIds.length) return;
  const [destination] = await tx
    .select({ id: lists.id })
    .from(lists)
    .where(
      and(
        eq(lists.boardId, input.boardId),
        isNull(lists.deletedAt),
        listNamed("to do"),
      ),
    )
    .orderBy(asc(lists.position), asc(lists.id))
    .limit(1);
  if (!destination) return;

  const candidates = await tx
    .select({ id: cards.id, listId: cards.listId })
    .from(cards)
    .innerJoin(lists, eq(lists.id, cards.listId))
    .where(
      and(
        inArray(cards.id, input.cardIds),
        eq(lists.boardId, input.boardId),
        isNull(lists.deletedAt),
        listNamed("blocked"),
        activeCard,
      ),
    )
    .orderBy(asc(lists.position), asc(cards.position), asc(cards.id));
  const stillBlocked = await blockedCardIds(
    tx,
    input.boardId,
    candidates.map(({ id }) => id),
  );
  const released: typeof candidates = [];
  for (const card of candidates) {
    if (stillBlocked.has(card.id)) continue;
    const moved = await reorderInTransaction(tx, {
      cardId: card.id,
      newListId: destination.id,
      expectedListId: card.listId,
      slot: {},
    });
    if (moved) released.push(card);
  }
  if (released.length) {
    await cardActivityRepo.bulkCreate(
      tx,
      released.map((card) => ({
        type: "card.unblocked",
        cardId: card.id,
        fromListId: card.listId,
        toListId: destination.id,
        createdBy: input.userId,
      })),
    );
  }
}

export const changeBlocker = (
  db: dbClient,
  input: {
    boardId: number;
    cardPublicId: string;
    blockerPublicId: string;
    add: boolean;
    userId: string;
  },
) =>
  db.transaction(async (tx) => {
    await lockBoards(tx, [input.boardId]);
    const card = await findCard(tx, input.cardPublicId, input.boardId);
    const blocker = await findCard(tx, input.blockerPublicId, input.boardId);
    if (!card || !blocker) {
      throw new CardDependencyError("Both cards must be on the same board.");
    }
    if (card.id === blocker.id) {
      throw new CardDependencyError("A card cannot block itself.");
    }

    let changed;
    if (input.add) {
      if (blocker.archivedAt || card.archivedAt) {
        throw new CardDependencyError(
          "Unarchive both cards before adding a blocker.",
        );
      }

      // A new edge closes a cycle if the proposed blocker already waits for this card.
      const cycle = await tx.execute(sql`
      with recursive upstream(id) as (
        select ${blocker.id}::bigint
        union
        select ${cardDependencies.blockerId}
        from ${cardDependencies}
        join upstream on upstream.id = ${cardDependencies.cardId}
        join ${cards} on ${cards.id} = ${cardDependencies.blockerId}
        where ${cards.deletedAt} is null
      )
      select id from upstream where id = ${card.id}
    `);
      if (cycle.rows.length) {
        throw new CardDependencyError(
          "This link would create a circular dependency.",
        );
      }

      changed = await tx
        .insert(cardDependencies)
        .values({ cardId: card.id, blockerId: blocker.id })
        .onConflictDoNothing()
        .returning({ cardId: cardDependencies.cardId });
    } else {
      changed = await tx
        .delete(cardDependencies)
        .where(
          and(
            eq(cardDependencies.cardId, card.id),
            eq(cardDependencies.blockerId, blocker.id),
          ),
        )
        .returning({ cardId: cardDependencies.cardId });
    }

    if (!changed.length) return false;

    const [workspace] = await tx
      .select({ prefix: workspaces.cardPrefix })
      .from(boards)
      .innerJoin(workspaces, eq(boards.workspaceId, workspaces.id))
      .where(eq(boards.id, input.boardId));
    await cardActivityRepo.bulkCreate(tx, [
      {
        type: input.add ? "card.blocker.added" : "card.blocker.removed",
        cardId: card.id,
        createdBy: input.userId,
        relatedCardTicket:
          blocker.cardNumber == null || !workspace
            ? null
            : `${workspace.prefix}-${blocker.cardNumber}`,
      },
    ]);

    if (!input.add && !isDone(blocker.listName)) {
      await releaseCards(tx, { ...input, cardIds: [card.id] });
    }
    return true;
  });

export const moveCard = (
  db: dbClient,
  input: {
    cardPublicId: string;
    boardId: number;
    expectedListId?: number;
    target: { boardId: number; listId: number } | undefined;
    slot: Slot;
    userId: string;
  },
) =>
  db.transaction(async (tx) => {
    const targetBoardId = input.target?.boardId ?? input.boardId;
    await lockBoards(tx, [input.boardId, targetBoardId]);
    const card = await findCard(tx, input.cardPublicId, input.boardId);
    if (!card || card.archivedAt) {
      throw new CardDependencyError(
        "The card moved or was archived. Refresh and try again.",
      );
    }
    if (
      input.expectedListId !== undefined &&
      card.listId !== input.expectedListId
    ) {
      return {
        result: undefined,
        relatedPublicIds: [],
        fromListId: card.listId,
      };
    }
    const listId = input.target?.listId ?? card.listId;
    const [list] = await tx
      .select({ name: lists.name })
      .from(lists)
      .where(
        and(
          eq(lists.id, listId),
          eq(lists.boardId, targetBoardId),
          isNull(lists.deletedAt),
        ),
      );
    if (!list)
      throw new CardDependencyError(
        "The target list is no longer on this board.",
      );

    const doneChanged = isDone(card.listName) !== isDone(list.name);
    const links =
      doneChanged || targetBoardId !== input.boardId
        ? await linksForCard(tx, card.id, input.boardId)
        : [];
    if (targetBoardId !== input.boardId && links.length) {
      throw new CardDependencyError(
        "Remove this card's dependency links before moving it to another board.",
      );
    }

    const result = await reorderInTransaction(tx, {
      cardId: card.id,
      newListId: input.target?.listId,
      expectedListId: card.listId,
      slot: input.slot,
    });
    if (result && doneChanged && isDone(list.name)) {
      const dependents = await tx
        .select({ cardId: cardDependencies.cardId })
        .from(cardDependencies)
        .where(eq(cardDependencies.blockerId, card.id));
      await releaseCards(tx, {
        ...input,
        cardIds: dependents.map(({ cardId }) => cardId),
      });
    }
    return {
      result,
      relatedPublicIds: links.map((link) => link.publicId),
      fromListId: card.listId,
    };
  });
