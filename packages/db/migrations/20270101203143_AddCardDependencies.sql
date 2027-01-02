ALTER TYPE "public"."card_activity_type" ADD VALUE 'card.blocker.added';--> statement-breakpoint
ALTER TYPE "public"."card_activity_type" ADD VALUE 'card.blocker.removed';--> statement-breakpoint
ALTER TYPE "public"."card_activity_type" ADD VALUE 'card.unblocked';--> statement-breakpoint
CREATE TABLE "card_dependency" (
	"cardId" bigint NOT NULL,
	"blockerId" bigint NOT NULL,
	CONSTRAINT "card_dependency_cardId_blockerId_pk" PRIMARY KEY("cardId","blockerId"),
	CONSTRAINT "card_dependency_distinct_cards" CHECK ("card_dependency"."cardId" <> "card_dependency"."blockerId")
);
--> statement-breakpoint
ALTER TABLE "card_dependency" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "card_activity" ADD COLUMN "relatedCardTicket" text;--> statement-breakpoint
ALTER TABLE "card_dependency" ADD CONSTRAINT "card_dependency_cardId_card_id_fk" FOREIGN KEY ("cardId") REFERENCES "public"."card"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_dependency" ADD CONSTRAINT "card_dependency_blockerId_card_id_fk" FOREIGN KEY ("blockerId") REFERENCES "public"."card"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_dependency_blocker_idx" ON "card_dependency" USING btree ("blockerId");