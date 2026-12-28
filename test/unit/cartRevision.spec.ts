import { describe, expect, it } from "vitest";
import { DomainError } from "../../shared/domain";
import type { BackendSession } from "../../server/ports";
import { createCartRevisions } from "../../server/utils/cartRevision";

/**
 * Whether an answer may be compared with the cart the guest saw before
 * (#660): only when no other change of a guest lies between the two.
 */
function sessionOf(token?: string): BackendSession & { token?: string } {
  const session = {
    token,
    read: async () => session.token,
    write: async (next: string | undefined) => {
      session.token = next;
    },
  };
  return session as BackendSession & { token?: string };
}

const cart = async () => ({ lines: [] });
const fails = (code: "backend_unavailable" | "not_found") => async () => {
  throw new DomainError(code, code);
};

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open: () => open() };
}

describe("the revision of a cart", () => {
  it("stays the same over reads", async () => {
    const revisions = createCartRevisions();
    const first = await revisions.read(sessionOf("a"), cart);
    const second = await revisions.read(sessionOf("a"), cart);
    expect(first.follows).toBe(first.revision);
    expect(second.follows).toBe(first.revision);
  });

  it("changes with a write, which follows the one before", async () => {
    const revisions = createCartRevisions();
    const before = await revisions.read(sessionOf("a"), cart);
    const written = await revisions.write(sessionOf("a"), cart);
    expect(written.follows).toBe(before.revision);
    expect(written.revision).not.toBe(before.revision);
    const after = await revisions.read(sessionOf("a"), cart);
    expect(after.follows).toBe(written.revision);
  });

  it("follows no cart when the first write starts the session", async () => {
    const revisions = createCartRevisions();
    const session = sessionOf();
    expect((await revisions.read(session, cart)).follows).toBeNull();
    const written = await revisions.write(session, async () => {
      await session.write("a");
      return cart();
    });
    expect(written.follows).toBeNull();
    const after = await revisions.read(session, cart);
    expect(after.follows).toBe(written.revision);
  });

  it("changes with an order, whose answer is left alone", async () => {
    const revisions = createCartRevisions();
    const before = await revisions.read(sessionOf("a"), cart);
    const placed = await revisions.change(sessionOf("a"), async () => "order");
    expect(placed).toBe("order");
    const after = await revisions.read(sessionOf("a"), cart);
    expect(after.follows).not.toBe(before.revision);
  });

  it("is unknown for a read while a write is on its way", async () => {
    const revisions = createCartRevisions();
    const before = await revisions.read(sessionOf("a"), cart);
    const slow = gate();
    const writing = revisions.write(sessionOf("a"), async () => {
      await slow.opened;
      return cart();
    });
    // `write` reads the session first
    await new Promise((resolve) => setTimeout(resolve));
    const during = await revisions.read(sessionOf("a"), cart);
    expect(during.follows).not.toBe(before.revision);
    slow.open();
    const written = await writing;
    expect(during.follows).not.toBe(written.revision);
    expect(written.follows).toBe(before.revision);
  });

  it("is unknown for a read that a write overtook", async () => {
    const revisions = createCartRevisions();
    const before = await revisions.read(sessionOf("a"), cart);
    const slow = gate();
    const reading = revisions.read(sessionOf("a"), async () => {
      await slow.opened;
      return cart();
    });
    await new Promise((resolve) => setTimeout(resolve));
    const written = await revisions.write(sessionOf("a"), cart);
    slow.open();
    const read = await reading;
    expect([before.revision, written.revision]).not.toContain(read.follows);
    expect([before.revision, written.revision]).not.toContain(read.revision);
  });

  it("stays when the backend refused the write", async () => {
    const revisions = createCartRevisions();
    const before = await revisions.read(sessionOf("a"), cart);
    await expect(
      revisions.write(sessionOf("a"), fails("not_found")),
    ).rejects.toThrow();
    const after = await revisions.read(sessionOf("a"), cart);
    expect(after.follows).toBe(before.revision);
  });

  it("is unknown for a while after a write without an answer: it may land", async () => {
    let now = 0;
    const revisions = createCartRevisions({
      unsettledMs: 1000,
      now: () => now,
    });
    const before = await revisions.read(sessionOf("a"), cart);
    await expect(
      revisions.write(sessionOf("a"), fails("backend_unavailable")),
    ).rejects.toThrow();
    const first = await revisions.read(sessionOf("a"), cart);
    const second = await revisions.read(sessionOf("a"), cart);
    expect(first.follows).not.toBe(before.revision);
    expect(second.follows).not.toBe(first.revision);
    now = 1000;
    const third = await revisions.read(sessionOf("a"), cart);
    expect(third.follows).not.toBe(second.revision);
    const fourth = await revisions.read(sessionOf("a"), cart);
    expect(fourth.follows).toBe(third.revision);
  });

  it("is unknown for a while after an answer that says that more may land", async () => {
    let now = 0;
    const revisions = createCartRevisions({
      unsettledMs: 1000,
      now: () => now,
    });
    const before = await revisions.read(sessionOf("a"), cart);
    const written = await revisions.write(
      sessionOf("a"),
      cart,
      () => true, // e.g. an order again with a request nobody answered
    );
    expect(written.follows).not.toBe(before.revision);
    const during = await revisions.read(sessionOf("a"), cart);
    expect(during.follows).not.toBe(written.revision);
    now = 1000;
    const after = await revisions.read(sessionOf("a"), cart);
    expect(after.follows).not.toBe(during.revision);
    expect((await revisions.read(sessionOf("a"), cart)).follows).toBe(
      after.revision,
    );
  });

  it("does not go over to another cart, as after a login", async () => {
    const revisions = createCartRevisions();
    const before = await revisions.read(sessionOf("a"), cart);
    const after = await revisions.read(sessionOf("b"), cart);
    expect(after.follows).not.toBe(before.revision);
  });

  it("goes on when a guest saves their details under a new session state", async () => {
    const revisions = createCartRevisions();
    const session = sessionOf("a");
    const before = await revisions.read(session, cart);
    await revisions.keep(session, () => session.write("b"));
    const after = await revisions.read(session, cart);
    expect(after.follows).toBe(before.revision);
  });

  it("keeps a bounded number of carts", async () => {
    const revisions = createCartRevisions({ maxEntries: 2 });
    const first = await revisions.read(sessionOf("a"), cart);
    await revisions.read(sessionOf("b"), cart);
    await revisions.read(sessionOf("c"), cart);
    expect(revisions.size()).toBe(2);
    // forgotten: not told, never told wrongly
    const again = await revisions.read(sessionOf("a"), cart);
    expect(again.follows).not.toBe(first.revision);
  });
});

describe("a login that puts two carts together", () => {
  /** The backend gives the guest the customer's state of another device. */
  const login = (guest: BackendSession, during = async () => {}) => ({
    guest,
    run: async () => {
      await during();
      await guest.write("customer");
    },
  });

  it("gives the customer's cart on the other device a new revision", async () => {
    const revisions = createCartRevisions();
    const phone = await revisions.read(sessionOf("customer"), cart);
    const { guest, run } = login(sessionOf("guest"));
    await revisions.merge(guest, run);
    const again = await revisions.read(sessionOf("customer"), cart);
    expect(again.follows).not.toBe(phone.revision);
  });

  it("makes that cart unknown already while it runs", async () => {
    const revisions = createCartRevisions();
    const phone = await revisions.read(sessionOf("customer"), cart);
    let during = phone;
    const { guest, run } = login(sessionOf("guest"), async () => {
      during = await revisions.read(sessionOf("customer"), cart);
    });
    await revisions.merge(guest, run);
    expect(during.follows).not.toBe(phone.revision);
  });

  it("changes nothing when it is refused", async () => {
    const revisions = createCartRevisions();
    const phone = await revisions.read(sessionOf("customer"), cart);
    const guest = await revisions.read(sessionOf("guest"), cart);
    await expect(
      revisions.merge(sessionOf("guest"), fails("not_found")),
    ).rejects.toThrow();
    expect((await revisions.read(sessionOf("customer"), cart)).follows).toBe(
      phone.revision,
    );
    expect((await revisions.read(sessionOf("guest"), cart)).follows).toBe(
      guest.revision,
    );
  });
});
