import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as boardRepo from "@kan/db/repository/board.repo";
import * as dependencyRepo from "@kan/db/repository/card-dependency.repo";
import * as cardActivityRepo from "@kan/db/repository/cardActivity.repo";
import { boards, cards, lists, workspaces } from "@kan/db/schema";

import { createTestDb, seedTestData } from "./test-db";

async function setup() {
  const db = await createTestDb();
  const { user, workspace } = await seedTestData(db);
  await db
    .update(workspaces)
    .set({ cardPrefix: "SMP" })
    .where(eq(workspaces.id, workspace.id));
  const [board, otherBoard] = await db
    .insert(boards)
    .values(
      ["First", "Other"].map((name) => ({
        publicId: `board-${name}1`,
        name,
        slug: name.toLowerCase(),
        workspaceId: workspace.id,
        createdBy: user.id,
      })),
    )
    .returning();
  const [todo, blocked, done, doing, otherList] = await db
    .insert(lists)
    .values(
      ["To do", "Blocked", "Done", "Doing", "Other"].map((name, index) => ({
        publicId: `sample-list${index}`,
        name,
        boardId: name === "Other" ? otherBoard!.id : board!.id,
        position: `a${index}`,
        createdBy: user.id,
      })),
    )
    .returning();
  const [order, measure, choose, outsideBlocked, existing, foreign] = await db
    .insert(cards)
    .values(
      [
        { title: "Order helmets", list: blocked! },
        { title: "Measure for helmets", list: todo! },
        { title: "Choose helmet colours", list: todo! },
        { title: "Order gloves", list: doing! },
        { title: "Existing to-do item", list: todo! },
        { title: "Private other card", list: otherList! },
      ].map(({ title, list }, index) => ({
        publicId: `sample-card${index}`,
        title,
        cardNumber: index + 21,
        listId: list.id,
        position: `a${index}`,
        createdBy: user.id,
      })),
    )
    .returning();

  const change = (
    card: typeof cards.$inferSelect,
    blocker: typeof cards.$inferSelect,
    add = true,
  ) =>
    dependencyRepo.changeBlocker(db, {
      cardPublicId: card.publicId,
      blockerPublicId: blocker.publicId,
      boardId: board!.id,
      userId: user.id,
      add,
    });
  const move = (
    card: typeof cards.$inferSelect,
    list: typeof lists.$inferSelect,
  ) =>
    dependencyRepo.moveCard(db, {
      cardPublicId: card.publicId,
      boardId: board!.id,
      target: { boardId: list.boardId, listId: list.id },
      slot: {},
      userId: user.id,
    });
  const getCard = (id: number) =>
    db.query.cards.findFirst({ where: eq(cards.id, id) });
  const getActivities = (id: number) =>
    cardActivityRepo.getPaginatedActivities(db, id, {
      limit: 20,
      order: "oldest",
    });
  return {
    db,
    user,
    board: board!,
    order: order!,
    measure: measure!,
    choose: choose!,
    todo: todo!,
    blocked: blocked!,
    done: done!,
    outsideBlocked: outsideBlocked!,
    existing: existing!,
    foreign: foreign!,
    otherList: otherList!,
    change,
    move,
    getCard,
    getActivities,
  };
}

describe("card dependencies", () => {
  it("finds blockers by title or ticket and returns both link directions", async () => {
    const { db, board, order, measure, change, getActivities } = await setup();
    const search = (query: string) =>
      dependencyRepo.searchCandidates(db, order.id, board.id, query);
    await expect(search("measure")).resolves.toMatchObject([
      { publicId: measure.publicId },
    ]);
    await expect(search("smp-22")).resolves.toMatchObject([
      { publicId: measure.publicId },
    ]);
    await expect(search("other card")).resolves.toEqual([]);
    await expect(change(order, measure)).resolves.toBe(true);
    await expect(change(order, measure)).resolves.toBe(false);
    await expect(search("smp-22")).resolves.toEqual([]);
    await expect(
      dependencyRepo.linksForCard(db, order.id, board.id),
    ).resolves.toMatchObject([
      { publicId: measure.publicId, blockedBy: true, done: false },
    ]);
    await expect(
      dependencyRepo.linksForCard(db, measure.id, board.id),
    ).resolves.toMatchObject([
      { publicId: order.publicId, blockedBy: false, done: false },
    ]);
    await expect(change(order, measure, false)).resolves.toBe(true);
    await expect(change(order, measure, false)).resolves.toBe(false);
    await expect(getActivities(order.id)).resolves.toMatchObject({
      activities: expect.arrayContaining([
        expect.objectContaining({
          type: "card.blocker.added",
          relatedCardTicket: "SMP-22",
        }),
        expect.objectContaining({
          type: "card.blocker.removed",
          relatedCardTicket: "SMP-22",
        }),
      ]),
    });
    await expect(
      dependencyRepo.linksForCard(db, measure.id, board.id),
    ).resolves.toEqual([]);
  });

  it("rejects self-links, cycles, and cross-board links or moves of linked cards", async () => {
    const { order, measure, choose, foreign, otherList, change, move } =
      await setup();
    await expect(change(order, order)).rejects.toThrow("cannot block itself");
    await expect(change(order, foreign)).rejects.toThrow("same board");
    await change(order, measure);
    await expect(change(measure, order)).rejects.toThrow("circular dependency");
    await change(measure, choose);
    await expect(change(choose, order)).rejects.toThrow("circular dependency");
    await expect(move(measure, otherList)).rejects.toThrow(
      "Remove this card's dependency links",
    );
    await expect(move(choose, otherList)).rejects.toThrow(
      "Remove this card's dependency links",
    );
  });

  it("moves only cards in Blocked when their last blocker enters Done and logs the move", async () => {
    const {
      db,
      board,
      user,
      order,
      measure,
      choose,
      done,
      todo,
      blocked,
      existing,
      outsideBlocked,
      change,
      move,
      getCard,
      getActivities,
    } = await setup();
    await change(order, measure);
    await change(order, choose);
    await change(outsideBlocked, choose);
    const readSummary = async () =>
      (
        await boardRepo.getByPublicId(db, board.publicId, user.id, {
          members: [],
          labels: [],
          lists: [],
          dueDate: [],
          type: undefined,
          cardView: "summary",
        })
      )?.lists
        .flatMap((list) => list.cards)
        .find((card) => card.publicId === order.publicId);
    await expect(readSummary()).resolves.toMatchObject({ isBlocked: true });

    await move(measure, done);
    await expect(getCard(order.id)).resolves.toMatchObject({
      listId: blocked.id,
    });
    await expect(readSummary()).resolves.toMatchObject({ isBlocked: true });

    await move(choose, done);
    await expect(getCard(order.id)).resolves.toMatchObject({ listId: todo.id });
    const moved = await getCard(order.id);
    expect(moved!.position! > existing.position!).toBe(true);
    await expect(getCard(outsideBlocked.id)).resolves.toMatchObject({
      listId: outsideBlocked.listId,
    });
    await expect(readSummary()).resolves.toMatchObject({ isBlocked: false });
    await expect(getActivities(order.id)).resolves.toMatchObject({
      activities: expect.arrayContaining([
        expect.objectContaining({
          type: "card.unblocked",
          fromList: expect.objectContaining({ name: "Blocked" }),
          toList: expect.objectContaining({ name: "To do" }),
        }),
      ]),
    });

    await move(measure, todo);
    await expect(readSummary()).resolves.toMatchObject({ isBlocked: true });
    await expect(getCard(order.id)).resolves.toMatchObject({ listId: todo.id });
  });
});
