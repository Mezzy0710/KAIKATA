// A saved Cardmarket page as a document for the content scripts: the parser's own tree, with what they use.
// onClick(id or tag, element) hears every press, so a test can answer like Cardmarket.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const parserOnly = { URL };
vm.runInNewContext(await readFile(new URL("../../extension/cartforge-wants-parser.js", import.meta.url), "utf8"), parserOnly);
const { parseHtml } = parserOnly.CartforgeWantsParser;

export function fakeDom(html, { onClick = () => {} } = {}) {
  const log = { scrolled: [], clicks: [], events: [] };
  const wrapped = new WeakMap();
  const wrap = (node) => {
    if (!node) return null;
    if (!wrapped.has(node)) wrapped.set(node, element(node));
    return wrapped.get(node);
  };
  const textOf = (node) => (node.tag === "#text" ? node.text : (node.children || []).map(textOf).join(""));
  const descendants = (node) => (node.children || []).filter((child) => child.tag !== "#text").flatMap((child) => [child, ...descendants(child)]);
  // tag, #id, .class and [attr], [attr="v"], [attr^="v"]; a space means "somewhere below".
  const fitsOne = (node, selector) => {
    const parts = selector.match(/^[a-z0-9-]+|[#.][\w-]+|\[[\w-]+(?:\^?="[^"]*")?\]/gi);
    assert.equal(parts?.join(""), selector, `this fake DOM cannot read the selector ${selector}`);
    return parts.every((part) => {
      if (part.startsWith("#")) return node.attrs.id === part.slice(1);
      if (part.startsWith(".")) return ` ${node.attrs.class || ""} `.includes(` ${part.slice(1)} `);
      if (!part.startsWith("[")) return node.tag === part;
      const [, name, how, value] = part.match(/^\[([\w-]+)(?:(\^?=)"(.*)")?\]$/);
      const has = node.attrs[name];
      return has !== undefined && (!how || (how === "=" ? has === value : has.startsWith(value)));
    });
  };
  const find = (root, selector) => selector.split(/\s+/).reduce((nodes, step) => [...new Set(nodes.flatMap((node) => descendants(node).filter((one) => fitsOne(one, step))))], [root]);
  function element(node) {
    return {
      node,
      style: {},
      get id() { return node.attrs.id || ""; },
      get value() {
        if (node.tag !== "select") return node.attrs.value ?? "";
        const options = descendants(node).filter((one) => one.tag === "option");
        return (options.find((one) => one.picked) || options.find((one) => "selected" in one.attrs) || options[0])?.attrs.value ?? "";
      },
      set value(value) { if (node.tag === "select") for (const one of descendants(node)) one.picked = one.attrs.value === String(value); else node.attrs.value = String(value); },
      get disabled() { return "disabled" in node.attrs; },
      getAttribute(name) { return node.attrs[name] ?? null; },
      get textContent() { return textOf(node); },
      set textContent(value) { node.children = [{ tag: "#text", text: String(value), parent: node }]; },
      setAttribute(name, value) { node.attrs[name] = String(value); },
      querySelector: (selector) => wrap(find(node, selector)[0]),
      querySelectorAll: (selector) => find(node, selector).map(wrap),
      prepend(child) { child.node.parent = node; node.children.unshift(child.node); },
      remove() { node.parent.children = node.parent.children.filter((one) => one !== node); },
      addEventListener() {},
      scrollIntoView() { log.scrolled.push(node.attrs.id); },
      click() { log.clicks.push(node.attrs.id || node.tag); onClick(node.attrs.id || node.tag, this); },
      submit() { log.clicks.push("submit"); },
      requestSubmit() { log.clicks.push("submit"); },
      dispatchEvent(event) { log.events.push(event.type); }
    };
  }
  const root = parseHtml(html);
  const document = {
    documentElement: { outerHTML: html },
    body: {},
    querySelector: (selector) => wrap(find(root, selector)[0]),
    querySelectorAll: (selector) => find(root, selector).map(wrap),
    getElementById: (id) => wrap(descendants(root).find((node) => node.attrs.id === id)),
    createElement: (tag) => wrap({ tag, attrs: {}, children: [] }),
    addEventListener() {}
  };
  return { document, log, root };
}

