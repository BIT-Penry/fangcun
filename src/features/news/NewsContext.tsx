import { createContext, useContext, type ReactNode } from "react";
import type { NewsStore } from "./types";

const NewsContext = createContext<NewsStore | null>(null);

export function NewsProvider({ repository, children }: {
  repository: NewsStore;
  children: ReactNode;
}) {
  return <NewsContext.Provider value={repository}>{children}</NewsContext.Provider>;
}

export function useNewsStore(): NewsStore {
  const repository = useContext(NewsContext);
  if (!repository) throw new Error("useNewsStore must be used inside NewsProvider");
  return repository;
}
