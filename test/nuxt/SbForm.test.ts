import { describe, expect, it, vi } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { createSSRApp, defineComponent, h, nextTick } from "vue";
import { renderToString } from "@vue/server-renderer";
import SbForm from "~/components/Sb/Form.vue";
import SbButton from "~/components/Sb/Button.vue";

/** A form as a page uses it: a field, a submit button, another button. */
const example = (onSubmit: (event: Event) => void) =>
  defineComponent({
    render: () =>
      h(SbForm, { class: "flex", "aria-labelledby": "title", onSubmit }, () => [
        h("input", { name: "password", type: "password" }),
        h(SbButton, { type: "submit" }, () => "Senden"),
        h(SbButton, () => "Abbrechen"),
      ]),
  });

const serverHtml = async (onSubmit = () => {}) => {
  const app = createSSRApp(example(onSubmit));
  app.config.globalProperties.$t = useI18n().t;
  return { app, html: await renderToString(app) };
};

describe("SbForm (#586)", () => {
  it("the server's form posts, cannot be sent yet and says why", async () => {
    const { html } = await serverHtml();
    const root = document.createElement("div");
    root.innerHTML = html;
    expect(root.querySelector("form")!.getAttribute("method")).toBe("post");
    const [submit, other] = root.querySelectorAll("button");
    expect(submit!.hasAttribute("disabled")).toBe(true);
    expect(other!.hasAttribute("disabled")).toBe(false);
    expect(html).toMatch(/<noscript[^>]*>[^<]*JavaScript[^<]*<\/noscript>/);
  });

  it("can be sent once hydrated, by its handler only", async () => {
    const onSubmit = vi.fn();
    const { html } = await serverHtml();
    const root = document.createElement("div");
    root.innerHTML = html;
    document.body.append(root);
    const app = createSSRApp(example(onSubmit));
    app.config.globalProperties.$t = useI18n().t;
    app.mount(root);
    await nextTick();

    const submit = root.querySelector<HTMLButtonElement>("button")!;
    expect(submit.disabled).toBe(false);
    const event = new Event("submit", { cancelable: true, bubbles: true });
    root.querySelector("form")!.dispatchEvent(event);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    app.unmount();
    root.remove();
  });

  it("passes class and label on and keeps a disabled button disabled", async () => {
    const wrapper = await mountSuspended(SbForm, {
      attrs: { class: "flex gap-2", "aria-labelledby": "title" },
      slots: {
        default: () => h(SbButton, { type: "submit", disabled: true }),
      },
    });
    const form = wrapper.find("form");
    expect(form.classes()).toEqual(["flex", "gap-2"]);
    expect(form.attributes("aria-labelledby")).toBe("title");
    expect(form.attributes("novalidate")).toBeDefined();
    expect(wrapper.find("button").attributes("disabled")).toBeDefined();
  });

  it("a submit button outside SbForm works as before", async () => {
    const wrapper = await mountSuspended(SbButton, {
      props: { type: "submit" },
    });
    expect(wrapper.find("button").attributes("disabled")).toBeUndefined();
  });
});
