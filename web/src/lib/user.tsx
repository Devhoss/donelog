import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { normalizeUser, type User } from './auth';
import { DEFAULT_TIMEZONE } from './timezone';

interface UserState {
  user: User | null;
  timezone: string;
  setUser: (u: User | null) => void;
  setTimezone: (tz: string) => void;
  clearUser: () => void;
}

const Ctx = createContext<UserState>({
  user: null,
  timezone: DEFAULT_TIMEZONE,
  setUser: () => {},
  setTimezone: () => {},
  clearUser: () => {},
});

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const setUser = useCallback((u: User | null) => {
    setUserState(u ? normalizeUser(u) : null);
  }, []);
  const setTimezone = useCallback((tz: string) => {
    setUserState((prev) => (prev ? { ...prev, timezone: tz } : prev));
  }, []);
  const clearUser = useCallback(() => setUserState(null), []);
  const timezone = user?.timezone ?? DEFAULT_TIMEZONE;
  return <Ctx.Provider value={{ user, timezone, setUser, setTimezone, clearUser }}>{children}</Ctx.Provider>;
}

export function useUser() {
  return useContext(Ctx);
}
