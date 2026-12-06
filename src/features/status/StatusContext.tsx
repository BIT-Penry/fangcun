import { createContext, useContext, type ReactNode } from "react";
import type { StatusStore } from "./types";

const StatusContext = createContext<StatusStore | null>(null);

export function StatusProvider({ repository, children }: {
  repository: StatusStore;
  children: ReactNode;
}) {
  return <StatusContext.Provider value={repository}>{children}</StatusContext.Provider>;
}

export function useStatusStore(): StatusStore {
  const repository = useContext(StatusContext);
  if (!repository) throw new Error("useStatusStore must be used inside StatusProvider");
  return repository;
}
