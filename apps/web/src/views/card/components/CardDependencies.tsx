import type { LinkProps } from "next/link";
import Link from "next/link";
import { t } from "@lingui/core/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { HiOutlinePlus, HiXMark } from "react-icons/hi2";

import type { CardDetailDtoOutput } from "@kan/api-client/hooks";
import {
  getSearchCardBlockersQueryKey,
  useAddCardBlocker,
  useRemoveCardBlocker,
  useSearchCardBlockers,
} from "@kan/api-client/hooks";

import Button from "~/components/Button";
import { useDebounce } from "~/hooks/useDebounce";
import { usePopup } from "~/providers/popup";
import { getApiErrorStatus } from "~/utils/apiError";
import { useBoardCache } from "~/utils/boardCache";
import { useCardCache } from "~/utils/cardCache";
import { invalidateCard } from "~/utils/cardInvalidation";

export function CardDependencies({
  card,
  canEdit = false,
  cardHref,
}: {
  card: CardDetailDtoOutput;
  canEdit?: boolean;
  cardHref: (cardPublicId: string) => LinkProps["href"];
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [query] = useDebounce(search.trim(), 200);
  const { showPopup } = usePopup();
  const boardCache = useBoardCache();
  const cardCache = useCardCache();
  const queryClient = useQueryClient();
  const { publicId: cardPublicId, blockedBy, blocks } = card;
  const board = card.list.board;

  async function onSuccess(
    _: unknown,
    { blockerPublicId }: { blockerPublicId: string },
  ) {
    await Promise.all([
      boardCache.invalidate(board.publicId),
      invalidateCard(cardCache, cardPublicId),
      invalidateCard(cardCache, blockerPublicId),
      queryClient.invalidateQueries({
        queryKey: getSearchCardBlockersQueryKey(cardPublicId),
      }),
    ]);
  }
  function onError(error: unknown) {
    showPopup({
      header: t`Unable to update blockers`,
      message:
        getApiErrorStatus(error) === 400 && error instanceof Error
          ? error.message
          : t`Please try again.`,
      icon: "error",
    });
  }

  const add = useAddCardBlocker({ mutation: { onSuccess, onError } });
  const remove = useRemoveCardBlocker({ mutation: { onSuccess, onError } });
  const canAdd = canEdit && !card.archivedAt;
  const { data, isFetching, isError } = useSearchCardBlockers(
    cardPublicId,
    { query },
    {
      query: {
        enabled:
          canAdd && searchOpen && query.length > 0 && query === search.trim(),
        select: (res) => res.data,
      },
    },
  );
  const isSaving = add.isPending || remove.isPending;

  if (!canAdd && !blockedBy.length && !blocks.length) return null;

  const ticket = (link: { cardNumber: number | null }) =>
    link.cardNumber == null
      ? null
      : `${board.workspace.cardPrefix}-${link.cardNumber}`;
  const label = (link: { cardNumber: number | null; title: string }) =>
    [ticket(link), link.title].filter(Boolean).join(" · ");

  return (
    <section className="mb-6 w-full max-w-2xl space-y-4 text-sm">
      {(canAdd || blockedBy.length > 0) && (
        <div>
          <div className="mb-1 flex items-center gap-2">
            <h2 className="font-medium">{t`Blocked by`}</h2>
            {canAdd && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-expanded={searchOpen}
                iconLeft={<HiOutlinePlus aria-hidden="true" />}
                onClick={() => {
                  setSearchOpen(!searchOpen);
                  setSearch("");
                }}
              >
                {t`Add blocker`}
              </Button>
            )}
          </div>
          {blockedBy.length > 0 && (
            <ul className="space-y-1">
              {blockedBy.map((link) => (
                <li
                  key={link.publicId}
                  className="flex min-h-6 items-center gap-2"
                >
                  <Link
                    className="min-w-0 truncate underline-offset-2 hover:underline"
                    href={cardHref(link.publicId)}
                  >
                    {label(link)}
                  </Link>
                  {link.done && (
                    <span className="shrink-0 text-xs text-light-800 dark:text-dark-800">{t`Done`}</span>
                  )}
                  {canEdit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      iconOnly
                      disabled={isSaving}
                      iconLeft={<HiXMark aria-hidden="true" />}
                      aria-label={t`Remove blocker ${ticket(link) ?? link.title}`}
                      onClick={() =>
                        remove.mutate({
                          cardPublicId,
                          blockerPublicId: link.publicId,
                        })
                      }
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          {canAdd && searchOpen && (
            <div className="mt-2 max-w-sm">
              <input
                type="search"
                aria-label={t`Search by title or ticket ID`}
                placeholder={t`Search by title or ticket ID`}
                value={search}
                maxLength={2000}
                onChange={(event) => setSearch(event.target.value)}
                className="w-full rounded-md border border-light-600 bg-light-50 px-3 py-2 text-sm dark:border-dark-600 dark:bg-dark-200"
              />
              {query && query === search.trim() && (
                <div className="mt-1">
                  {isFetching && (
                    <p
                      role="status"
                      className="px-2 py-1"
                    >{t`Searching cards…`}</p>
                  )}
                  {isError && (
                    <p
                      role="alert"
                      className="px-2 py-1"
                    >{t`Unable to search for cards`}</p>
                  )}
                  {data?.length === 0 && !isFetching && (
                    <p className="px-2 py-1">{t`No matching cards`}</p>
                  )}
                  {!!data?.length && (
                    <ul className="max-h-48 overflow-y-auto rounded-md border border-light-600 dark:border-dark-600">
                      {data.map((link) => (
                        <li key={link.publicId}>
                          <button
                            type="button"
                            className="w-full truncate px-3 py-2 text-left hover:bg-light-200 focus-visible:bg-light-200 dark:hover:bg-dark-300 dark:focus-visible:bg-dark-300"
                            disabled={
                              isSaving ||
                              blockedBy.some(
                                (blocker) => blocker.publicId === link.publicId,
                              )
                            }
                            onClick={() =>
                              add.mutate({
                                cardPublicId,
                                blockerPublicId: link.publicId,
                              })
                            }
                          >
                            {label(link)}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {blocks.length > 0 && (
        <div>
          <h2 className="mb-1 font-medium">{t`Blocks`}</h2>
          <ul className="space-y-1">
            {blocks.map((link) => (
              <li key={link.publicId}>
                <Link
                  className="inline-block max-w-full truncate underline-offset-2 hover:underline"
                  href={cardHref(link.publicId)}
                >
                  {label(link)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
