"use strict";
// A small DOM double for adapter contracts. Layout/Office behaviour is covered
// separately by word-online-browser.test.js and the manual Word checklist.
const inherited = new Set(["fontWeight", "fontStyle", "fontSize", "fontFamily", "whiteSpace", "textAlign", "visibility"]);
const defaults = { fontWeight: "400", fontStyle: "normal", fontSize: "16px", whiteSpace: "normal", textAlign: "left", display: "block", visibility: "visible", textDecorationLine: "none" };
const camel = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
function computed(element) {
  const parent = element.parentElement ? computed(element.parentElement) : defaults;
  const result = { ...defaults };
  for (const key of inherited) result[key] = parent[key] || defaults[key];
  for (const part of (element.attrs.style || "").split(";")) {
    const index = part.indexOf(":");
    if (index >= 0) result[camel(part.slice(0, index).trim())] = part.slice(index + 1).trim();
  }
  return { ...result, ...element.style };
}
function simpleMatch(element, selector) {
  if (!element.tagName) return false;
  let rest = selector.trim();
  const tag = /^(\*|[\w-]+)/.exec(rest);
  if (tag) { if (tag[0] !== "*" && tag[0].toUpperCase() !== element.tagName) return false; rest = rest.slice(tag[0].length); }
  while (rest) {
    const id = /^#([\w-]+)/.exec(rest);
    if (id) { if (element.id !== id[1]) return false; rest = rest.slice(id[0].length); continue; }
    const cls = /^\.([\w-]+)/.exec(rest);
    if (cls) { if (!(element.attrs.class || "").split(/\s+/).includes(cls[1])) return false; rest = rest.slice(cls[0].length); continue; }
    const attr = /^\[([\w-]+)(?:(\^=|=)['"]?([^'"\]]*)['"]?)?\]/.exec(rest);
    if (attr) {
      const value = element.getAttribute(attr[1]);
      if (value === null || attr[2] === "=" && value !== attr[3] || attr[2] === "^=" && !value.startsWith(attr[3])) return false;
      rest = rest.slice(attr[0].length); continue;
    }
    throw new Error(`Unsupported fixture selector: ${selector}`);
  }
  return true;
}
function matches(element, selector) {
  return selector.split(",").some(part => {
    const pieces = part.trim().split(/\s+(?![^\[]*\])/);
    let cursor = element;
    if (!simpleMatch(cursor, pieces.pop())) return false;
    while (pieces.length) {
      const next = pieces.pop(); cursor = cursor.parentElement;
      while (cursor && !simpleMatch(cursor, next)) cursor = cursor.parentElement;
      if (!cursor) return false;
    }
    return true;
  });
}
class Node {
  constructor(type, doc) { this.nodeType = type; this.ownerDocument = doc; this.childNodes = []; this.parentNode = null; }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get isConnected() { return this.nodeType === 9 || Boolean(this.parentNode?.isConnected); }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(node => node.textContent).join(""); }
  set textContent(value) { this.replaceChildren(); if (value) this.appendChild(this.ownerDocument.createTextNode(value)); }
  appendChild(node) { if (node.parentNode) node.remove(); this.childNodes.push(node); node.parentNode = this; return node; }
  replaceChildren(...nodes) { for (const node of this.childNodes) node.parentNode = null; this.childNodes = []; nodes.forEach(node => this.appendChild(node)); }
  insertBefore(node, reference) { if(node.parentNode)node.remove();const index=this.childNodes.indexOf(reference);if(index<0)throw new Error("Reference not found");this.childNodes.splice(index,0,node);node.parentNode=this;return node; }
  get previousElementSibling() { const siblings=this.parentElement?.children||[];return siblings[siblings.indexOf(this)-1]||null; }
  compareDocumentPosition(other) {const order=[];let root=this;while(root.parentNode)root=root.parentNode;const visit=n=>{order.push(n);n.childNodes.forEach(visit);};visit(root);return order.indexOf(this)<order.indexOf(other)?4:2;}
  remove() { if (this.parentNode) { this.parentNode.childNodes = this.parentNode.childNodes.filter(node => node !== this); this.parentNode = null; } }
  contains(node) { return node === this || this.childNodes.some(child => child.contains(node)); }
  querySelectorAll(selector) { const result = []; const visit = node => { for (const child of node.childNodes) { if (child.nodeType === 1 && matches(child, selector)) result.push(child); visit(child); } }; visit(this); return result; }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
class Element extends Node {
  constructor(tag, doc) { super(1, doc); this.tagName = tag.toUpperCase(); this.attrs = {}; this.style = {}; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
  hasAttribute(name) { return name in this.attrs; }
  getAttributeNames() { return Object.keys(this.attrs); }
  matches(selector) { return matches(this, selector); }
  closest(selector) { for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node; return null; }
  get id() { return this.attrs.id || ""; }
  set id(value) { this.setAttribute("id", value); }
  get lang() { return this.attrs.lang || ""; }
  set lang(value) { this.setAttribute("lang", value); }
  get src() { return this.attrs.src || ""; }
  set src(value) { this.setAttribute("src", value); }
  get alt() { return this.attrs.alt || ""; }
  set alt(value) { this.setAttribute("alt", value); }
  get innerText() { return this.textContent; }
  scrollIntoView() { this.scrolled = true; }
  getBoundingClientRect() { return {left: 20, top: 100, right: 320, bottom: 125, width: 300, height: 25}; }
  attachShadow() { this.shadow = new Element("shadow", this.ownerDocument); this.shadow.parentNode = this; return this.shadow; }
}
class Document extends Node {
  constructor(hostname = "cac-word-edit.officeapps.live.com") {
    super(9, null); this.ownerDocument = this;
    this.location = {hostname, href: hostname ? `https://${hostname}/editor` : "about:blank"};
    this.baseURI = this.location.href; this.title = "Example document";
    this.documentElement = new Element("html", this); this.appendChild(this.documentElement);
    this.body = new Element("body", this); this.documentElement.appendChild(this.body);
    this.defaultView = {getComputedStyle: computed, performance:{timeOrigin:42}};
    this.implementation = {createHTMLDocument: () => new Document("")};
  }
  createTextNode(value) { const node = new Node(3, this); node.nodeValue = String(value); return node; }
  createElement(tag) { const element = new Element(tag, this); if (tag === "iframe") element.contentDocument = new Document(""); return element; }
  importNode(node, deep) { if (node.nodeType === 3) return this.createTextNode(node.nodeValue); const result = this.createElement(node.tagName.toLowerCase()); result.attrs={...node.attrs}; result.style={...node.style}; if (deep) node.childNodes.forEach(child => result.appendChild(this.importNode(child, true))); return result; }
  getElementById(id) { return this.querySelector(`#${id}`); }
  createTreeWalker(root) { const nodes=[]; const visit=node=>{for(const child of node.childNodes){if(child.nodeType===3)nodes.push(child);visit(child);}};visit(root);let index=0;return {nextNode:()=>nodes[index++]||null}; }
  createRange() { return {setStart(node,offset){this.startContainer=node;this.startOffset=offset;},setEnd(node,offset){this.endContainer=node;this.endOffset=offset;},getClientRects(){return [{left:20,top:100,right:80,bottom:125,width:60,height:25}];}}; }
}
function element(doc, tag, attrs = {}, ...children) { const node=doc.createElement(tag);for(const [key,value]of Object.entries(attrs))node.setAttribute(key,value);for(const child of children)node.appendChild(typeof child==='string'?doc.createTextNode(child):child);return node; }
function serialize(node) { return node.nodeType===3 ? node.nodeValue : [node.tagName||'document', {...node.attrs}, {...node.style}, node.childNodes.map(serialize)]; }
module.exports = {Document, element, serialize};
