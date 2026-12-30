import type { Backend, BackendSession } from "../../../server/ports";

const isSession = (value: unknown): value is BackendSession => {
  const { read, write } = Object(value) as Partial<BackendSession>;
  return typeof read === "function" && typeof write === "function";
};

/** The lifetime of a login in the shopware project. */
const LIFETIME_DAYS = 30;

/**
 * A backend that forgets its visitors, as Shopware does: `LIFETIME_DAYS`
 * after the last change of their state or the last visit it was told of
 * (`noteVisit`), and not after a read, their state is that of nobody. The
 * storefront's session goes on. (`pass` in the seam's state, `forget` in
 * the unit tests.)
 */
export function forgetfulBackend(backend: Backend): {
  backend: Backend;
  pass: (days: number) => void;
  forget: () => void;
} {
  let today = 0;
  /** The day each state was last changed or its visitor's visit told. */
  const lastDay = new Map<string, number>();
  const isForgotten = (state: string) =>
    today - (lastDay.get(state) ?? today) > LIFETIME_DAYS;

  const seen = (session: BackendSession): BackendSession => ({
    ...session,
    read: async () => {
      const state = await session.read();
      if (state === undefined || isForgotten(state)) return undefined;
      if (!lastDay.has(state)) lastDay.set(state, today);
      return state;
    },
    write: async (state) => {
      if (state !== undefined) lastDay.set(state, today);
      await session.write(state);
    },
  });

  const wrapped = Object.fromEntries(
    Object.entries(backend).map(([name, port]) => [
      name,
      typeof port === "string"
        ? port
        : Object.fromEntries(
            Object.entries(port).map(([method, run]) => [
              method,
              typeof run === "function"
                ? (...args: unknown[]) =>
                    run(
                      ...args.map((arg) => (isSession(arg) ? seen(arg) : arg)),
                    )
                : run,
            ]),
          ),
    ]),
  ) as unknown as Backend;
  const pass = (days: number) => {
    today += days;
  };
  return {
    backend: {
      ...wrapped,
      customer: {
        ...wrapped.customer,
        noteVisit: async (session) => {
          const state = await seen(session).read();
          if (state !== undefined) lastDay.set(state, today);
        },
      },
    },
    pass,
    forget: () => pass(LIFETIME_DAYS + 1),
  };
}
