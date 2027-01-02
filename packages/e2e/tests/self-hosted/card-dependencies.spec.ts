import { expect, test } from "@playwright/test";

import { AuthPage } from "../support/pages/auth-page";
import { BoardPage } from "../support/pages/board-page";
import { CardPage } from "../support/pages/card-page";
import { SelfHostedOnboardingPage } from "../support/pages/self-hosted-onboarding-page";
import { createTestUser } from "../support/test-user";

test(
  "card links show both directions and the last blocker releases the card",
  { tag: "@self-hosted" },
  async ({ page }, testInfo) => {
    const auth = new AuthPage(page);
    const onboarding = new SelfHostedOnboardingPage(page);
    const board = new BoardPage(page);
    const card = new CardPage(page);

    await auth.signUp(createTestUser());
    await onboarding.createFirstWorkspace("Sample Workshop");
    await board.createBoard("Helmet Project");
    await board.createList("To do");
    await board.createList("Blocked");
    await board.createList("Done");
    await board.createCard("Measure for helmets", "To do");
    await board.createCard("Choose helmet colours", "To do");
    await board.createCard("Order helmets", "Blocked");

    const measureCard = page
      .locator("[data-card-id]")
      .filter({ hasText: "Measure for helmets" });
    const ticket = await measureCard.getByText(/^[\w]+-\d+$/).innerText();
    const orderCard = page
      .locator("[data-card-id]")
      .filter({ hasText: "Order helmets" });

    await board.openCard("Order helmets");
    const orderUrl = page.url();
    await page.getByRole("button", { name: "Add blocker" }).click();
    const search = page.getByRole("searchbox", {
      name: "Search by title or ticket ID",
    });
    await search.fill(ticket);
    await page.getByRole("button", { name: /Measure for helmets/ }).click();
    await search.fill("Choose helmet");
    await page.getByRole("button", { name: /Choose helmet colours/ }).click();
    await expect(
      page.getByRole("link", { name: /Choose helmet colours/ }),
    ).toBeVisible();
    await testInfo.attach("Card dependencies", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.getByRole("link", { name: "Close", exact: true }).click();
    await expect(orderCard.getByText("Blocked", { exact: true })).toBeVisible();
    await testInfo.attach("Blocked board card", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await board.openCard("Measure for helmets");
    await expect(
      page.getByRole("heading", { name: "Blocks", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Order helmets/ }),
    ).toBeVisible();
    await card.moveToList("Done");

    await page.goto(orderUrl);
    await card.expectCurrentList("Blocked");
    await page.getByRole("link", { name: /Choose helmet colours/ }).click();
    await card.moveToList("Done");

    await page.goto(orderUrl);
    await card.expectCurrentList("To do");
    await expect(page.getByText(/when the last blocker cleared/)).toBeVisible();
    await page
      .getByRole("button", { name: `Remove blocker ${ticket}` })
      .click();
    await expect(
      page.getByRole("link", { name: /Measure for helmets/ }),
    ).toHaveCount(0);
    await expect(page.getByText(/removed .* as a blocker/)).toBeVisible();
  },
);
