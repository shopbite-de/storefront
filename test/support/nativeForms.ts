import { parse } from "vue/compiler-sfc";

type TemplateNode = {
  type: number;
  tag?: string;
  loc: { start: { line: number } };
  props?: {
    type: number;
    name: string;
    value?: { content: string };
    arg?: { content?: string };
  }[];
  children?: TemplateNode[];
};

const ELEMENT = 1;
const ATTRIBUTE = 6;

/**
 * The forms of a component the browser could submit itself with their
 * fields in the URL (#586), as "line: reason". A form is `SbForm`; a bare
 * `<form>` is only allowed for a search that says it is one
 * (`role="search" method="get"`, both static), because a search term may
 * stand in the URL.
 */
export function nativeGetForms(source: string): string[] {
  const { descriptor } = parse(source);
  const found: string[] = [];

  const visit = (node: TemplateNode) => {
    if (node.type === ELEMENT) {
      const report = (reason: string) =>
        found.push(`${node.loc.start.line}: ${reason}`);
      const fixed = (name: string) =>
        node.props?.find((p) => p.type === ATTRIBUTE && p.name === name)?.value
          ?.content;
      const has = (name: string) =>
        node.props?.some((p) =>
          p.type === ATTRIBUTE ? p.name === name : p.arg?.content === name,
        );

      if (node.tag === "form" || fixed("is") === "form") {
        const search = fixed("role") === "search" && fixed("method") === "get";
        if (!search) report("a bare <form>, use SbForm");
      }
      if (node.tag === "SbForm" && has("method")) {
        report("SbForm sets the method itself");
      }
      if (has("formmethod")) report("formmethod overrides the form's method");
    }
    node.children?.forEach(visit);
  };

  const root = descriptor.template?.ast as unknown as TemplateNode | undefined;
  if (root) visit(root);
  return found;
}
