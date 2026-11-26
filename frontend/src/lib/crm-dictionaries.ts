"use client";

import { useEffect, useState } from "react";
import api from "./api";

export type DictionaryEntry = { id: string; label: string; description: string };
export type DictionaryGroup = "sources" | "expenses" | "compensation" | "cancellation" | "manual-price";

export function useCrmDictionary(group: DictionaryGroup) {
  const [entries, setEntries] = useState<DictionaryEntry[] | null>(null);
  useEffect(() => {
    const request = new AbortController();
    api.get<DictionaryEntry[]>(`/dictionaries/${group}`, { signal: request.signal })
      .then(({ data }) => setEntries(data)).catch(() => {});
    return () => request.abort();
  }, [group]);
  return entries;
}
