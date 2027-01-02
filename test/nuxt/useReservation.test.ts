import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { defineComponent, h, ref } from "vue";
import { useCustomer } from "~/composables/useCustomer";
import { useReservation } from "~/composables/useReservation";
import { forgetShopTime } from "~/utils/shopClock";
import type { Reservation, ReservationState } from "../../shared/domain";

/**
 * A reservation on an open page (#714).
 *
 * | state                      | event                    | then                             |
 * | -------------------------- | ------------------------ | -------------------------------- |
 * | no or a cut code           | open                     | "incomplete", nothing is asked   |
 * | open                       | the request's own answer | shown, asked again after 15 s    |
 * | open                       | without one              | asked at once                    |
 * | requested                  | waits                    | every 15 s, after 10 min 60 s    |
 * | expired                    | waits                    | every 60 s until the visit       |
 * | confirmed                  | waits                    | nothing                          |
 * | confirmed                  | comes back               | asked at once                    |
 * | declined, cancelled, over  | waits, comes back        | nothing                          |
 * | not yet final              | hidden                   | nothing                          |
 * | not yet final              | back within 15 s         | asked 15 s after the last        |
 * | known                      | failed 1, 2, 3 …         | stays shown; 30, 60, 60 … s      |
 * | not known                  | failed                   | "failed", tried again as above   |
 * | any                        | 404                      | "unknown", nothing more          |
 * | any                        | switched off for good    | "off", nothing more              |
 * | cancelling                 | an older read answers    | dropped                          |
 * | cancelling                 | done                     | cancelled                        |
 * | cancelling                 | lost, late               | "failed", stays; can be repeated |
 * | cancelling                 | too late (409)           | the new state, "tooLate"         |
 * | cancelling                 | tapped again             | nothing                          |
 * | another link in the tab    | an older read answers    | dropped                          |
 * | the id of a kept one       | open                     | asked by it, then has its code   |
 * | the id of a kept one       | failed                   | "failed", asked by it again      |
 * | the id of a kept one       | 404                      | "unknown", kept no more          |
 * | the request's own answer   | cookies are blocked      | not kept                         |
 * | kept                       | answered: still kept     | noted with its state and time    |
 * | kept                       | answered: not kept       | kept no more                     |
 * | kept                       | logout, asked before it  | shown, but not kept again        |
 *
 * And the guest's calendar (#747; the server's side is the table in
 * `test/unit/calendarEntry.spec.ts`). "Taken" is what the server says this
 * device has taken; without that the page knows only that it offered one:
 *
 * | state                      | event                    | the page                         |
 * | -------------------------- | ------------------------ | -------------------------------- |
 * | requested                  | confirmed                | offers the entry                 |
 * | confirmed                  | the answer has no entry  | says nothing (switched off)      |
 * | confirmed, not taken       | moved by the staff       | offers it, as if for the first   |
 * | confirmed, taken           | moved by the staff       | offers it and says why           |
 * | moved, taken again         | comes back               | offers it, says nothing more     |
 * | confirmed, offered         | cancelled by the guest   | to be deleted by hand            |
 * | confirmed, offered         | cancelled by the staff   | the same                         |
 * | confirmed, offered         | cancelled in another tab | the same, on the way back        |
 * | cancelled, taken           | opened anew              | the same                         |
 * | cancelled, not taken       | opened anew              | says nothing: no entry is known  |
 * | never confirmed            | cancelled                | says nothing                     |
 * | confirmed, offered         | over                     | offers nothing, says nothing     |
 * | confirmed, offered         | an older read, or none   | stays as it is                   |
 * | confirmed, offered         | another link in the tab  | begins anew                      |
 * | confirmed                  | the link is pressed      | asks after 1 s, then after 3 and |
 * |                            |                          | 10 s more, until it is taken     |
 * | pressed                    | the file comes late      | the next answer says so          |
 * | pressed                    | the file never comes     | after three answers it stays     |
 * | pressed                    | hidden, and back again   | asks at once                     |
 * | pressed                    | meanwhile cancelled      | to be deleted by hand            |
 * | pressed                    | meanwhile changed        | says so, and offers the new one  |
 */
const NOW = new Date("2027-01-08T12:00:00Z");
const CODE = "a".repeat(32);

const { fetched } = vi.hoisted(() => ({ fetched: vi.fn() }));
mockNuxtImport("$fetch", () => fetched);

const reservation = (state: ReservationState): Reservation =>
  ({
    state,
    timeZone: "Europe/Berlin",
    day: "2027-01-08",
    startsAt: "2027-01-08T19:00:00+01:00",
    endsAt: "2027-01-08T21:00:00+01:00",
    people: 2,
    tables: [{ name: "4", room: "Terrasse" }],
    answerBy: null,
    canCancel: state === "requested" || state === "confirmed",
  }) as Reservation;
const ID = "k".repeat(16);
const kept = () =>
  (useState<{ id: string; state: string }[]>("kept-reservations").value ?? [])
    .map(({ id, state }) => `${id} ${state}`)
    .join();
const failure = (code: string, details = {}, statusCode = 409) =>
  Object.assign(new Error(code), {
    statusCode,
    data: { data: { code, details } },
  });

let visibility: DocumentVisibilityState = "visible";
const look = (at: DocumentVisibilityState) => {
  visibility = at;
  document.dispatchEvent(new Event("visibilitychange"));
};
const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1_000);

let page: Awaited<ReturnType<typeof mountSuspended>> | undefined;
async function opened(code = CODE, known?: Reservation) {
  const link = ref(code);
  let status!: ReturnType<typeof useReservation>;
  page = await mountSuspended(
    defineComponent({
      setup() {
        status = useReservation(link);
        return () => h("p");
      },
    }),
  );
  status.open(known);
  await wait(0);
  return { status, link };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  forgetShopTime();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetched.mockReset();
  useState("kept-reservations").value = undefined;
});
afterEach(() => {
  page?.unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the link", () => {
  it.each(["", "short", "a b".repeat(12)])(
    "asks nothing for %j",
    async (code) => {
      const { status } = await opened(code);
      expect(status.problem.value).toBe("incomplete");
      expect(fetched).not.toHaveBeenCalled();
    },
  );

  it("sends the code in the body only", async () => {
    fetched.mockResolvedValue(reservation("requested"));
    await opened();
    const [path, init] = fetched.mock.calls[0]!;
    expect(path).toBe("/api/reservations/status");
    expect(init).toMatchObject({ method: "POST", body: { code: CODE } });
  });

  it("starts with the answer to the request itself", async () => {
    fetched.mockResolvedValue(reservation("confirmed"));
    const { status } = await opened(CODE, reservation("requested"));
    expect(status.reservation.value?.state).toBe("requested");
    expect(fetched).not.toHaveBeenCalled();
    await wait(15);
    expect(status.reservation.value?.state).toBe("confirmed");
  });

  it("drops what it hears about the link before", async () => {
    let first!: (value: Reservation) => void;
    fetched.mockReturnValueOnce(new Promise((resolve) => (first = resolve)));
    const { status, link } = await opened();
    link.value = "b".repeat(32);
    fetched.mockResolvedValue(reservation("confirmed"));
    status.open();
    await wait(0);
    first(reservation("declined"));
    await wait(0);
    expect(status.reservation.value?.state).toBe("confirmed");
  });
});

describe("asking again", () => {
  it.each([
    ["requested", 60, 4],
    ["expired", 120, 2],
    ["confirmed", 600, 0],
    ["declined", 600, 0],
    ["cancelled", 600, 0],
    ["over", 600, 0],
  ] as const)("%s: in %i s %i times", async (state, seconds, times) => {
    fetched.mockResolvedValue(reservation(state));
    await opened();
    fetched.mockClear();
    await wait(seconds);
    expect(fetched).toHaveBeenCalledTimes(times);
  });

  it("gets calmer after ten minutes", async () => {
    fetched.mockResolvedValue(reservation("requested"));
    await opened();
    await wait(601);
    fetched.mockClear();
    await wait(180);
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it("stops for an expired one when the visit would begin", async () => {
    fetched.mockResolvedValue(reservation("expired"));
    await opened();
    await wait(6 * 3_600 + 120);
    fetched.mockClear();
    await wait(600);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("rests while hidden and asks on the way back", async () => {
    fetched.mockResolvedValue(reservation("confirmed"));
    await opened();
    look("hidden");
    await wait(5);
    look("visible");
    expect(fetched).toHaveBeenCalledTimes(1);
    await wait(10);
    expect(fetched).toHaveBeenCalledTimes(2);
    look("hidden");
    await wait(600);
    expect(fetched).toHaveBeenCalledTimes(2);
    look("visible");
    await wait(0);
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it.each(["declined", "cancelled", "over"] as const)(
    "does not ask on the way back when %s",
    async (state) => {
      fetched.mockResolvedValue(reservation(state));
      await opened();
      look("hidden");
      await wait(600);
      look("visible");
      await wait(60);
      expect(fetched).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps the last state through failures, ever more seldom", async () => {
    fetched.mockResolvedValueOnce(reservation("requested"));
    const { status } = await opened();
    fetched.mockRejectedValue(new TypeError("Failed to fetch"));
    await wait(15);
    fetched.mockClear();
    await wait(29);
    expect(fetched).not.toHaveBeenCalled();
    await wait(1);
    expect(fetched).toHaveBeenCalledTimes(1);
    await wait(60);
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(status.reservation.value?.state).toBe("requested");
    expect(status.problem.value).toBeNull();
  });

  it("says when the first answer fails, and recovers by itself", async () => {
    fetched.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { status } = await opened();
    expect(status.problem.value).toBe("failed");
    fetched.mockResolvedValue(reservation("requested"));
    await wait(30);
    expect(status.problem.value).toBeNull();
  });

  it.each([
    ["not_found", "unknown", 404],
    ["reservations_off", "off", 409],
  ] as const)("ends with %s", async (code, problem, statusCode) => {
    fetched.mockRejectedValue(failure(code, {}, statusCode));
    const { status } = await opened();
    expect(status.problem.value).toBe(problem);
    await wait(600);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});

describe("cancelling", () => {
  it("is asked once and beats an older read", async () => {
    fetched.mockResolvedValueOnce(reservation("requested"));
    const { status } = await opened();
    let read!: (value: Reservation) => void;
    fetched.mockReturnValueOnce(new Promise((resolve) => (read = resolve)));
    await wait(15);
    fetched.mockResolvedValueOnce(reservation("cancelled"));
    const [first, second] = await Promise.all([
      status.cancel(),
      status.cancel(),
    ]);
    expect([first, second]).toEqual([true, false]);
    read(reservation("requested"));
    await wait(600);
    expect(status.reservation.value?.state).toBe("cancelled");
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it("can be repeated when its answer was lost", async () => {
    fetched.mockResolvedValueOnce(reservation("confirmed"));
    const { status } = await opened();
    fetched.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await status.cancel()).toBe(false);
    expect(status.cancelProblem.value).toBe("failed");
    expect(status.reservation.value?.state).toBe("confirmed");
    fetched.mockResolvedValueOnce(reservation("cancelled"));
    expect(await status.cancel()).toBe(true);
    expect(status.cancelProblem.value).toBeNull();
  });

  it("gives up waiting after 20 seconds", async () => {
    fetched.mockResolvedValueOnce(reservation("confirmed"));
    const { status } = await opened();
    fetched.mockReturnValueOnce(new Promise(() => {}));
    const done = status.cancel();
    await wait(20);
    expect(await done).toBe(false);
    expect(status.isCancelling.value).toBe(false);
  });

  it("shows the state that made it too late", async () => {
    fetched.mockResolvedValueOnce(reservation("confirmed"));
    const { status } = await opened();
    fetched.mockRejectedValueOnce(
      failure("reservation_not_cancellable", {
        reservation: reservation("over"),
      }),
    );
    expect(await status.cancel()).toBe(true);
    expect(status.cancelProblem.value).toBe("tooLate");
    expect(status.reservation.value?.state).toBe("over");
  });
});

describe("one this device keeps", () => {
  const isKept = (state: ReservationState) => ({
    ...reservation(state),
    kept: ID,
  });

  it("is asked for by its id, and tells its code once", async () => {
    fetched.mockResolvedValueOnce({ ...isKept("requested"), code: CODE });
    const { status, link } = await opened(`~${ID}`);
    expect(fetched.mock.calls[0]![1].body).toEqual({ kept: ID });
    expect(status.keptCode.value).toBe(CODE);
    expect(status.reservation.value).not.toHaveProperty("code");
    expect(kept()).toBe(`${ID} requested`);
    // the page puts it into the address
    link.value = CODE;
    fetched.mockResolvedValue(isKept("confirmed"));
    await wait(15);
    expect(fetched.mock.lastCall![1].body).toEqual({ code: CODE });
    expect(kept()).toBe(`${ID} confirmed`);
  });

  it("can be tried again when the shop did not answer", async () => {
    fetched.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { status } = await opened(`~${ID}`);
    expect(status.problem.value).toBe("failed");
    fetched.mockResolvedValue({ ...isKept("confirmed"), code: CODE });
    await status.reload();
    expect(status.problem.value).toBeNull();
    expect(status.keptCode.value).toBe(CODE);
  });

  it("is kept no more when there is none", async () => {
    useState("kept-reservations").value = [{ id: ID, state: "confirmed" }];
    fetched.mockRejectedValue(failure("not_found", {}, 404));
    const { status } = await opened(`~${ID}`);
    expect(status.problem.value).toBe("unknown");
    expect(kept()).toBe("");
  });

  it("is kept with the request's own answer, unless cookies are blocked", async () => {
    await opened(CODE, isKept("requested"));
    expect(kept()).toBe(`${ID} requested`);
    page!.unmount();
    useState("kept-reservations").value = undefined;
    vi.spyOn(navigator, "cookieEnabled", "get").mockReturnValue(false);
    const { status } = await opened(CODE, isKept("requested"));
    expect(kept()).toBe("");
    expect(status.keptId.value).toBeNull();
  });

  it("goes with a cookie that did not stay, and when it is cancelled", async () => {
    await opened(CODE, isKept("requested"));
    fetched.mockResolvedValue(reservation("requested"));
    await wait(15);
    expect(kept()).toBe("");
    page!.unmount();
    const { status } = await opened(CODE, isKept("confirmed"));
    expect(kept()).toBe(`${ID} confirmed`);
    fetched.mockResolvedValue(reservation("cancelled"));
    await status.cancel();
    expect(kept()).toBe("");
    expect(status.keptId.value).toBeNull();
  });

  it("is not kept again by an answer from before the logout", async () => {
    let answer!: (value: unknown) => void;
    fetched.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { status } = await opened(`~${ID}`);
    fetched.mockResolvedValue(null);
    await useCustomer().logout();
    answer({ ...isKept("confirmed"), code: CODE });
    await wait(0);
    expect(status.reservation.value?.state).toBe("confirmed");
    expect(kept()).toBe("");
    expect(status.keptId.value).toBeNull();
  });
});

describe("the guest's calendar", () => {
  const FILE = "/api/reservations/calendar/v1.a.b.c";
  const withEntry = (
    state: ReservationState,
    taken: "same" | "other" | null = null,
  ) => ({
    ...reservation(state),
    calendar: { file: state === "confirmed" ? FILE : null, taken },
  });
  const nothing = {
    hasRoom: false,
    file: null,
    isChanged: false,
    isLeft: false,
  };
  const offered = { ...nothing, hasRoom: true, file: FILE };
  const left = { ...nothing, hasRoom: true, isLeft: true };
  const comeBack = async () => {
    look("hidden");
    await wait(60);
    look("visible");
    await wait(0);
  };

  it("offers an entry once the table is confirmed", async () => {
    fetched.mockResolvedValueOnce(reservation("requested"));
    const { status } = await opened();
    expect(status.calendar.value).toEqual(nothing);
    fetched.mockResolvedValueOnce(withEntry("confirmed"));
    await wait(15);
    expect(status.calendar.value).toEqual(offered);
    expect(status.reservation.value).not.toHaveProperty("calendar");
    // no answer: as it was
    fetched.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await comeBack();
    expect(status.calendar.value).toEqual(offered);
    fetched.mockResolvedValueOnce(reservation("over"));
    await comeBack();
    expect(status.calendar.value).toEqual(nothing);
  });

  it("says nothing while the shop has it switched off", async () => {
    fetched.mockResolvedValueOnce(reservation("confirmed"));
    const { status } = await opened();
    expect(status.calendar.value).toEqual(nothing);
    fetched.mockResolvedValueOnce(reservation("cancelled"));
    await status.cancel();
    expect(status.calendar.value).toEqual(nothing);
  });

  it("says that the table was moved until the new time is taken", async () => {
    fetched.mockResolvedValueOnce(withEntry("confirmed"));
    const { status } = await opened();
    for (const [taken, isChanged] of [
      [null, false],
      ["same", false],
      ["other", true],
      ["same", false],
    ] as const) {
      fetched.mockResolvedValueOnce(withEntry("confirmed", taken));
      await comeBack();
      expect(status.calendar.value).toEqual({ ...offered, isChanged });
    }
  });

  it("says what to delete after a cancel, by whoever it was", async () => {
    fetched.mockResolvedValueOnce(withEntry("confirmed"));
    const { status } = await opened();
    fetched.mockResolvedValueOnce(reservation("cancelled"));
    await status.cancel();
    expect(status.calendar.value).toEqual(left);
    page!.unmount();

    fetched.mockResolvedValueOnce(withEntry("confirmed"));
    const { status: other } = await opened();
    fetched.mockResolvedValueOnce(reservation("cancelled"));
    await comeBack();
    expect(other.calendar.value).toEqual(left);
  });

  it("knows after a reload only what this device has taken", async () => {
    fetched.mockResolvedValueOnce(withEntry("cancelled", "same"));
    const { status } = await opened();
    expect(status.calendar.value).toEqual(left);
    page!.unmount();
    fetched.mockResolvedValueOnce(reservation("cancelled"));
    const { status: other } = await opened();
    expect(other.calendar.value).toEqual(nothing);
  });

  it("says nothing about a request that was never confirmed", async () => {
    fetched.mockResolvedValueOnce(reservation("requested"));
    const { status } = await opened();
    fetched.mockResolvedValueOnce(reservation("cancelled"));
    await status.cancel();
    expect(status.calendar.value).toEqual(nothing);
  });

  it("takes nothing over to another link", async () => {
    fetched.mockResolvedValueOnce(withEntry("confirmed"));
    const { status, link } = await opened();
    link.value = "b".repeat(32);
    fetched.mockResolvedValueOnce(reservation("cancelled"));
    status.open();
    expect(status.calendar.value).toEqual(nothing);
    await wait(0);
    expect(status.calendar.value).toEqual(nothing);
  });

  it("is not offered by an answer older than a cancel", async () => {
    fetched.mockResolvedValueOnce(withEntry("confirmed"));
    const { status } = await opened();
    let read!: (value: unknown) => void;
    fetched.mockReturnValueOnce(new Promise((resolve) => (read = resolve)));
    await comeBack();
    fetched.mockResolvedValueOnce(reservation("cancelled"));
    await status.cancel();
    read(withEntry("confirmed"));
    await wait(0);
    expect(status.calendar.value).toEqual(left);
  });

  describe("after the link is pressed", () => {
    const pressed = async (...answers: unknown[]) => {
      fetched.mockResolvedValueOnce(withEntry("confirmed", "other"));
      const { status } = await opened();
      fetched.mockClear();
      for (const answer of answers) fetched.mockResolvedValueOnce(answer);
      status.entryAsked();
      return status;
    };

    it("stops saying so as soon as the file has gone out", async () => {
      const status = await pressed(
        withEntry("confirmed", "other"),
        withEntry("confirmed", "same"),
      );
      await wait(1);
      expect(fetched).toHaveBeenCalledTimes(1);
      expect(status.calendar.value.isChanged).toBe(true);
      await wait(3);
      expect(status.calendar.value).toEqual(offered);
      await wait(120);
      expect(fetched).toHaveBeenCalledTimes(2);
    });

    it("asks three times when the file never comes", async () => {
      const status = await pressed();
      fetched.mockResolvedValue(withEntry("confirmed", "other"));
      await wait(300);
      expect(fetched).toHaveBeenCalledTimes(3);
      expect(status.calendar.value.isChanged).toBe(true);
      // and a second press asks again
      fetched.mockClear();
      fetched.mockResolvedValue(withEntry("confirmed", "same"));
      status.entryAsked();
      await wait(300);
      expect(fetched).toHaveBeenCalledTimes(1);
      expect(status.calendar.value).toEqual(offered);
    });

    it("learns that the table was cancelled meanwhile", async () => {
      const status = await pressed(withEntry("cancelled", "other"));
      await wait(1);
      expect(status.reservation.value?.state).toBe("cancelled");
      expect(status.calendar.value).toEqual(left);
      await wait(120);
      expect(fetched).toHaveBeenCalledTimes(1);
    });

    it("asks at once when the guest is back from the calendar", async () => {
      const status = await pressed(withEntry("confirmed", "same"));
      look("hidden");
      await wait(5);
      expect(fetched).not.toHaveBeenCalled();
      look("visible");
      await wait(0);
      expect(fetched).toHaveBeenCalledTimes(1);
      expect(status.calendar.value).toEqual(offered);
    });
  });
});
