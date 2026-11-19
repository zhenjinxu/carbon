import { createContext, type ReactNode, useContext } from "react";

/**
 * The active location's IANA timezone, provided by the authenticated layout so
 * that server and client format dates identically (React #418).
 */
const TimezoneContext = createContext<string | undefined>(undefined);

export function TimezoneProvider({
  timezone,
  children
}: {
  timezone?: string | null;
  children: ReactNode;
}) {
  return (
    <TimezoneContext.Provider value={timezone ?? undefined}>
      {children}
    </TimezoneContext.Provider>
  );
}

export function useTimezone() {
  return useContext(TimezoneContext);
}
