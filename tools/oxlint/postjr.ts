import { defineRule, eslintCompatPlugin } from "@oxlint/plugins";

// A whole class, after its variant prefixes (`md:`, `max-md:`) and the `!` important marker.
const RAW_SIZE = /^!?(?:text-(?:xs|sm|base|lg|xl|[2-5]xl)|text-\[[\d.]+(?:px|rem)\]|leading-none|leading-\[.*\])!?$/;

const hasRawSize = (value: string) =>
  value.split(/\s+/).some((cls) => RAW_SIZE.test(cls.slice(cls.lastIndexOf(":") + 1)));

/** DESIGN.md › Typography: pages name a type role, never a raw size. */
const noRawTextSizeRule = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow raw Tailwind text sizes and line heights; use a type role." },
    messages: {
      rawSize:
        "Name a type role (title, t-head, t-task, t-post, t-body, t-meta, t-control, t-micro, t-input, t-field) instead of a raw size. See DESIGN.md › Typography.",
    },
  },
  createOnce(context) {
    return {
      Literal(node) {
        if (hasRawSize(String(node.value))) context.report({ node, messageId: "rawSize" });
      },
      TemplateElement(node) {
        if (hasRawSize(node.value.cooked ?? node.value.raw)) context.report({ node, messageId: "rawSize" });
      },
    };
  },
});

export default eslintCompatPlugin({
  meta: { name: "postjr" },
  rules: { "no-raw-text-size": noRawTextSizeRule },
});
