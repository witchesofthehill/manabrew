import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useScryfallStore } from "@/stores/useScryfallStore";
import type { ScryfallListResponse } from "@/types/scryfall";

type CardSearchStatus = "pending" | "error" | "success";

interface CardSearchData {
  pages: ScryfallListResponse[];
}

export function useCardSearch(
  query: string,
  order?: string,
  dir?: string,
  {
    offlineNameQuery,
    preservePrinting,
  }: { offlineNameQuery?: string; preservePrinting?: boolean } = {},
) {
  const locale = useScryfallStore((state) => state.locale);
  const search = useMemo(() => ({ query, order, dir, locale }), [query, order, dir, locale]);
  const [startedSearch, setStartedSearch] = useState(search);
  const requestIdRef = useRef(0);
  const [pages, setPages] = useState<ScryfallListResponse[]>([]);
  const [status, setStatus] = useState<CardSearchStatus>("pending");
  const [error, setError] = useState<Error | null>(null);
  const [isFetchingNextPage, setIsFetchingNextPage] = useState(false);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    setStartedSearch(search);
    setPages([]);
    setError(null);

    if (search.query.length === 0) {
      setStatus("pending");
      setIsFetchingNextPage(false);
      return;
    }

    setStatus("pending");
    setIsFetchingNextPage(true);
    useScryfallStore
      .getState()
      .searchCards(search.query, 1, search.order, search.dir, offlineNameQuery, preservePrinting)
      .then((page) => {
        if (requestId !== requestIdRef.current) return;
        setPages([page]);
        setStatus("success");
      })
      .catch((caught) => {
        if (requestId !== requestIdRef.current) return;
        setError(caught instanceof Error ? caught : new Error("Failed to fetch cards"));
        setStatus("error");
      })
      .finally(() => {
        if (requestId !== requestIdRef.current) return;
        setIsFetchingNextPage(false);
      });
  }, [search, offlineNameQuery, preservePrinting]);

  const hasNextPage = pages.at(-1)?.has_more ?? false;

  const fetchNextPage = useCallback(async () => {
    if (query.length === 0 || isFetchingNextPage) return;
    const requestId = requestIdRef.current;
    const nextPage = pages.length + 1;
    setIsFetchingNextPage(true);
    try {
      const page = await useScryfallStore
        .getState()
        .searchCards(query, nextPage, order, dir, offlineNameQuery, preservePrinting);
      if (requestId !== requestIdRef.current) return;
      setPages((current) => [...current, page]);
      setStatus("success");
    } catch (caught) {
      if (requestId !== requestIdRef.current) return;
      setError(caught instanceof Error ? caught : new Error("Failed to fetch cards"));
      setStatus("error");
    } finally {
      if (requestId === requestIdRef.current) setIsFetchingNextPage(false);
    }
  }, [dir, isFetchingNextPage, offlineNameQuery, order, pages.length, preservePrinting, query]);

  const data = useMemo<CardSearchData | undefined>(
    () => (pages.length > 0 ? { pages } : undefined),
    [pages],
  );

  const current = startedSearch === search;
  return {
    data: current ? data : undefined,
    error: current ? error : null,
    fetchNextPage,
    hasNextPage: current && hasNextPage,
    isFetchingNextPage: current && isFetchingNextPage,
    status: current ? status : ("pending" as const),
  };
}
