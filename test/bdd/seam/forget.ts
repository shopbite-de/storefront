import type { Backend, BackendSession } from "../../../server/ports";

const isSession = (value: unknown): value is BackendSession => {
  const { read, write } = Object(value) as Partial<BackendSession>;
  return typeof read === "function" && typeof write === "function";
};

/**
 * A backend that can forget its visitors, as Shopware does with one it has
 * not seen for a day: their state is then that of nobody, the storefront's
 * session goes on. (`forget` in the seam's state, and in the unit tests.)
 */
export function forgetfulBackend(backend: Backend): {
  backend: Backend;
  forget: () => void;
} {
  const known = new Set<string>();
  const forgotten = new Set<string>();

  const seen = (session: BackendSession): BackendSession => ({
    ...session,
    read: async () => {
      const state = await session.read();
      if (state === undefined || forgotten.has(state)) return undefined;
      known.add(state);
      return state;
    },
    write: async (state) => {
      if (state !== undefined) known.add(state);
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
  return {
    backend: wrapped,
    forget: () => known.forEach((state) => forgotten.add(state)),
  };
}
