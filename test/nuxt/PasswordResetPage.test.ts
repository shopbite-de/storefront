import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import PasswordReset from "~/pages/account/recover/password/index.vue";

// The reset link's hash is a one-time secret: the page takes it off the
// address bar and keeps it for the tab, so a reload (or a tab the phone
// restores) still sets the new password. Without one it says so instead of
// failing with an error page.
const mocks = vi.hoisted(() => ({ resetPassword: vi.fn() }));

mockNuxtImport("useCustomer", () => () => ({
  resetPassword: mocks.resetPassword,
}));

const KEY = "shopbite-password-reset";
const PAGE = "/account/recover/password";

async function setPassword(
  wrapper: Awaited<ReturnType<typeof mountSuspended>>,
) {
  await wrapper.find('input[name="newPassword"]').setValue("geheim123");
  await wrapper.find('input[name="newPasswordConfirm"]').setValue("geheim123");
  await wrapper.find("form").trigger("submit");
  await flushPromises();
}

/** The page's own console warnings. */
const pageWarnings = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.filter((call) => !String(call[0]).startsWith("[intlify]"));

describe("password reset page", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetPassword.mockReset().mockResolvedValue(undefined);
    sessionStorage.clear();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    error = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the link's token for the tab and takes it off the address bar", async () => {
    const replace = vi.spyOn(useRouter(), "replace");

    const wrapper = await mountSuspended(PasswordReset, {
      route: `${PAGE}?hash=token-from-link`,
    });

    expect(wrapper.find("form").exists()).toBe(true);
    expect(replace).toHaveBeenLastCalledWith({ query: {} });
    expect(sessionStorage.getItem(KEY)).toBe("token-from-link");
  });

  it("shows the form after a reload with the token this tab kept", async () => {
    sessionStorage.setItem(KEY, "kept-token");

    const wrapper = await mountSuspended(PasswordReset, { route: PAGE });
    await flushPromises();

    expect(wrapper.find("form").exists()).toBe(true);
    await setPassword(wrapper);
    expect(mocks.resetPassword).toHaveBeenCalledWith("kept-token", "geheim123");
    expect(wrapper.find('[role="status"]').text()).toContain(
      "Ihr Passwort ist geändert",
    );
    // the token served its purpose
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("prefers a new link's token over one kept from an earlier link", async () => {
    sessionStorage.setItem(KEY, "older-token");

    const wrapper = await mountSuspended(PasswordReset, {
      route: `${PAGE}?hash=newer-token`,
    });
    await setPassword(wrapper);

    expect(mocks.resetPassword).toHaveBeenCalledWith(
      "newer-token",
      "geheim123",
    );
  });

  it("says the link is incomplete when there is no token at all", async () => {
    const wrapper = await mountSuspended(PasswordReset, { route: PAGE });
    await flushPromises();

    expect(wrapper.find("form").exists()).toBe(false);
    const alert = wrapper.find('[role="alert"]');
    expect(alert.text()).toContain(
      "Der Link ist unvollständig oder abgelaufen.",
    );
    // a new mail is one click away, at the forgot-password page
    const link = alert
      .findAll("a")
      .find((a) => a.text() === "Neuen Link anfordern");
    expect(link?.attributes("href")).toBe("/passwort-vergessen");
    // one short warning: no stack, no address, nothing at error level
    // (the test environment's intlify notices left aside)
    expect(error).not.toHaveBeenCalled();
    const own = pageWarnings(warn);
    expect(own).toHaveLength(1);
    expect(own[0]!.every((arg) => typeof arg === "string")).toBe(true);
    expect(String(own[0])).not.toContain(PAGE);
  });

  it("treats an empty hash as no token, not as a reload", async () => {
    // a token kept from an earlier link in this tab
    sessionStorage.setItem(KEY, "older-token");

    const wrapper = await mountSuspended(PasswordReset, {
      route: `${PAGE}?hash=`,
    });
    await flushPromises();

    expect(wrapper.find("form").exists()).toBe(false);
    expect(wrapper.find('[role="alert"]').text()).toContain(
      "Der Link ist unvollständig oder abgelaufen.",
    );
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("says a mangled link is incomplete at once and keeps nothing of it", async () => {
    sessionStorage.setItem(KEY, "older-token");

    // a token the BFF would refuse (`>`): the form could never succeed
    const wrapper = await mountSuspended(PasswordReset, {
      route: `${PAGE}?hash=abc%3Edef`,
    });
    await flushPromises();

    expect(wrapper.find("form").exists()).toBe(false);
    expect(wrapper.find('[role="alert"]').text()).toContain(
      "Der Link ist unvollständig oder abgelaufen.",
    );
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(mocks.resetPassword).not.toHaveBeenCalled();
    for (const call of [...warn.mock.calls, ...error.mock.calls]) {
      expect(String(call)).not.toContain("abc>def");
    }
  });

  it.each([
    ["invalid_value", { field: "token" }],
    ["validation_failed", { field: "token" }],
    ["validation_failed", { fields: ["token"] }],
  ])(
    "drops the token when the backend refuses it as malformed (%s)",
    async (code, details) => {
      mocks.resetPassword.mockRejectedValue(
        createError({ statusCode: 400, data: { code, details } }),
      );
      const wrapper = await mountSuspended(PasswordReset, {
        route: `${PAGE}?hash=refused-token`,
      });

      await setPassword(wrapper);

      expect(wrapper.find("form").exists()).toBe(false);
      expect(wrapper.find('[role="alert"]').text()).toContain(
        "Der Link ist abgelaufen.",
      );
      expect(sessionStorage.getItem(KEY)).toBeNull();
    },
  );

  it("keeps the token when the backend refuses the new password", async () => {
    mocks.resetPassword.mockRejectedValue(
      createError({
        statusCode: 422,
        data: { code: "validation_failed", details: { field: "newPassword" } },
      }),
    );
    const wrapper = await mountSuspended(PasswordReset, {
      route: `${PAGE}?hash=good-token`,
    });

    await setPassword(wrapper);

    expect(wrapper.find("form").exists()).toBe(true);
    expect(sessionStorage.getItem(KEY)).toBe("good-token");
  });

  it("forgets the token when the visitor leaves the page", async () => {
    const wrapper = await mountSuspended(PasswordReset, {
      route: `${PAGE}?hash=token-from-link`,
    });
    await flushPromises();
    expect(sessionStorage.getItem(KEY)).toBe("token-from-link");

    // another page of the shop replaces this one (a reload unmounts nothing)
    wrapper.unmount();

    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("drops the token and asks for a new link when the backend refuses it", async () => {
    mocks.resetPassword.mockRejectedValue(
      createError({ statusCode: 404, data: { code: "not_found" } }),
    );
    const wrapper = await mountSuspended(PasswordReset, {
      route: `${PAGE}?hash=used-token`,
    });

    await setPassword(wrapper);

    expect(wrapper.find("form").exists()).toBe(false);
    expect(wrapper.find('[role="alert"]').text()).toContain(
      "Der Link ist abgelaufen.",
    );
    expect(sessionStorage.getItem(KEY)).toBeNull();
    // the token never reaches a log line
    for (const call of [...warn.mock.calls, ...error.mock.calls]) {
      expect(String(call)).not.toContain("used-token");
    }
  });

  it("keeps the token and the form when the backend cannot answer", async () => {
    mocks.resetPassword.mockRejectedValue(
      createError({ statusCode: 503, data: { code: "backend_unavailable" } }),
    );
    const wrapper = await mountSuspended(PasswordReset, {
      route: `${PAGE}?hash=good-token`,
    });

    await setPassword(wrapper);

    expect(wrapper.find("form").exists()).toBe(true);
    expect(wrapper.find('[role="alert"]').text()).toContain(
      "Das Passwort konnte nicht geändert werden.",
    );
    expect(sessionStorage.getItem(KEY)).toBe("good-token");
    for (const call of error.mock.calls) {
      expect(String(call)).not.toContain("good-token");
    }
  });

  it("still sets the password from the link when the tab keeps no storage", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    const wrapper = await mountSuspended(PasswordReset, {
      route: `${PAGE}?hash=token-from-link`,
    });
    await setPassword(wrapper);

    expect(mocks.resetPassword).toHaveBeenCalledWith(
      "token-from-link",
      "geheim123",
    );
  });
});
