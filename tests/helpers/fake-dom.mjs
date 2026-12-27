// A tiny document for smoke runs of the panel views (no browser). fakeDocument() installs it.
class Node {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), children: [], dataset: {}, attributes: {}, listeners: {}, style: {}, className: '', value: '' }); }
  append(...nodes) { for (const node of nodes) { if (node?.parent) node.parent.children = node.parent.children.filter(child => child !== node); if (node instanceof Node) node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  get parentElement() { return this.parent || null; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  async fire(type) { for (const listener of this.listeners[type] || []) await listener({ preventDefault() {}, target: this }); }
  matches(selector) { return selector.split(',').some(one => { if (one[0] === ".") return this.className.split(" ").includes(one.slice(1)); const [, tag, data, tab] = one.match(/^([a-z][a-z0-9]*|)(?:\[data-([a-z-]+)\]|(\[tabindex\]))?$/); return (!tag || this.tagName === tag.toUpperCase()) && (!tab || this.tabIndex !== undefined) && (!data || data.replace(/-(.)/g, (_, c) => c.toUpperCase()) in this.dataset); }); }
  all() { return this.children.filter(child => child instanceof Node).flatMap(child => [child, ...child.all()]); }
  querySelectorAll(selector) { return this.all().filter(node => node.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  contains(node) { return this === node || this.all().includes(node); }
  focus() { document.activeElement = this; }
  requestSubmit() { this.submitted = this.fire('submit'); }
  get lastElementChild() { return this.children.findLast(child => child instanceof Node) ?? null; }
  get text() { return this.children.map(child => child instanceof Node ? child.text : String(child)).join(''); }
  set textContent(value) { this.children = [String(value)]; }
  get textContent() { return this.text; }
}

export function fakeDocument() {
  globalThis.document = { createElement: tag => new Node(tag), createElementNS: (_, tag) => new Node(tag), activeElement: null };
  return { Node };
}
