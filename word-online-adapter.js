/* Interim Word browser support. No Office add-in or document writes required. */
(function (global) {
  "use strict";

  const VERSION = "word-browser-13";
  // Script injection happens before every action; retain live source references.
  if (global.BCWordOnlineAdapter?.version === VERSION) return;
  const snapshots = new Map();
  let sequence = 0;
  let highlightLayer = null;
  let overlayLayer = null;
  let captureRunning = false;
  let lastCapture = null;
  let readCache = null;
  let activeCapture = null;
  let visibilityWake = null;
  const PARAGRAPHS = ".ParagraphTextContent,p.Paragraph[paraid][paraeid]";
  const ROLES = { list: "ul", listitem: "li", table: "table", rowgroup: "tbody", row: "tr", cell: "td", columnheader: "th", rowheader: "th" };
  const STRUCTURE = new Set("ul ol li table thead tbody tfoot tr td th caption blockquote figure figcaption".split(" "));
  const INLINE = new Set("span a strong b em i u s strike del sub sup br code q cite small mark".split(" "));
  const EXCLUDED_RULES = new Set([
    "meta-description", "page-title-missing", "page-title-long", "page-title-punctuation",
    "page-update-age", "page-update-overdue", "moved-page-notice", "document-language",
    "main-landmark", "skip-link-target", "disclosure-state", "form-label",
    "on-this-page-links", "broken-anchor", "empty-fragment-link", "new-tab",
    "contrast", "contrast-unverified", "broken-image", "table-supplemental", "table-right-column"
  ]);
  const WORD_REVIEW_RULES = {
    "heading-skip": ["Check the heading levels in Word", "Check that the headings in Word follow Heading 1, Heading 2, then Heading 3. If a Heading 2 is already present here, keep it."],
    "table-headers": ["Check table headers in Word", "Confirm that row or column headers are identified in Word. Apply the appropriate header settings if needed."],
    "table-caption": ["Check the table caption in Word", "Confirm that this table has a clear, descriptive caption. Add one if needed."],
    "image-alt-missing": ["Check image alt text in Word", "Open the image's alternative text settings in Word. Add a useful description, or mark the image decorative if appropriate."],
    "image-alt-empty": ["Check whether the image is decorative", "Check the image's alternative text settings in Word. Confirm that it is decorative or provide a useful description."],
    "linked-image-alt": ["Check the linked image description in Word", "Check the image's alternative text and link settings in Word. The description should explain the destination or action."]
  };
  const normalize = value => String(value || "").replace(/\s+/g, " ").trim();
  // These do not alter the visible wording. Keep punctuation, word spaces and
  // script-joining characters meaningful; do not reconcile arbitrary text edits.
  const comparisonText = value => normalize(String(value || "").replace(/[\u00ad\u200b\ufeff]/g, "")).normalize("NFC");
  const hash = value => {
    let result = 2166136261;
    for (const char of String(value)) result = Math.imul(result ^ char.charCodeAt(0), 16777619);
    return (result >>> 0).toString(36);
  };

  function withReadCache(read) {
    if (readCache) return read();
    readCache = {};
    try { return read(); } finally { readCache = null; }
  }

  function memoRead(name, element, read) {
    if (!readCache || !element || typeof element !== "object") return read();
    const cache = readCache[name] ||= new WeakMap();
    if (!cache.has(element)) cache.set(element, read());
    return cache.get(element);
  }

  function isWordOnlineEditor(doc = document) {
    return /^(?:[a-z0-9-]+-)?word-(?:edit|view)\.officeapps\.live\.com$/i.test(doc.location?.hostname || "");
  }

  function styleOf(element) {
    return memoRead("styleOf", element, () => readStyleOf(element));
  }

  function readStyleOf(element) {
    try { return element.ownerDocument.defaultView.getComputedStyle(element); } catch (_) { return {}; }
  }

  function exposed(element) {
    if (element.closest("[hidden],[data-bc-word-review-layer]")) return false;
    for (let current = element; current && current.nodeType === 1; current = current.parentElement) {
      const style = styleOf(current);
      if (style.display === "none" || style.visibility === "hidden") return false;
    }
    return true;
  }

  function contentParagraphs(doc) {
    const allowed = element => exposed(element) && !isPageFurniture(element) && !element.closest("[role='toolbar'],[role='dialog'],[role='menu'],nav");
    const primary = Array.from(doc.querySelectorAll(PARAGRAPHS)).filter(allowed);
    const tracks = Array.from(doc.querySelectorAll(".ParagraphTrackItem"));
    const recovered = tracks.filter(track => {
      if (!allowed(track) || track.querySelector(PARAGRAPHS) || track.querySelector(".ParagraphTrackItem")) return false;
      // These containers are present in the supplied Word capture. Read their
      // actual text; canvas-only containers stay unavailable, with no guessing.
      const walker = doc.createTreeWalker(track, 4);
      let node;
      while ((node = walker.nextNode())) {
        if (allowed(node.parentElement) && !node.parentElement.closest("button,[role='button'],script,style,canvas") && /[\p{L}\p{N}]/u.test(node.nodeValue)) return true;
      }
      return false;
    });
    if (primary.length || tracks.length) {
      const chosen = new Map(), unkeyed = [], conflicts = [];
      for (const paragraph of [...primary, ...recovered]) {
        const key = paragraphIdentity(paragraph);
        if (!key) { unkeyed.push(paragraph); continue; }
        // Word can render a cache and an editable copy of the same paragraph.
        // Retain genuine repeated text with different IDs, and conflicting copies
        // for the capture validator. Never deduplicate by text alone.
        let identity = `${key}|${comparisonText(paragraphText(paragraph))}`;
        let previous = chosen.get(identity);
        if (previous && headingLevel(previous) === 0 && headingLevel(paragraph) === 0) {
          const firstBox = previous.getBoundingClientRect(), secondBox = paragraph.getBoundingClientRect();
          if (firstBox.height > 0 && secondBox.height > 0 && Math.max(firstBox.top, secondBox.top) - Math.min(firstBox.bottom, secondBox.bottom) >= 24) {
            identity += `@${Math.round(secondBox.top)}`;
            previous = chosen.get(identity);
          }
        }
        if (previous) {
          const firstLevel = headingLevel(previous), secondLevel = headingLevel(paragraph);
          const firstLinks = paragraphLinks(previous), secondLinks = paragraphLinks(paragraph);
          if (firstLevel && secondLevel && firstLevel !== secondLevel || firstLinks.length && secondLinks.length && JSON.stringify(firstLinks) !== JSON.stringify(secondLinks)) {
            conflicts.push(paragraph);
            continue;
          }
        }
        if (!previous || paragraphQuality(paragraph) > paragraphQuality(previous)) chosen.set(identity, paragraph);
      }
      return [...chosen.values(), ...unkeyed, ...conflicts]
        .sort((first, second) => first === second ? 0 : first.compareDocumentPosition(second) & 4 ? -1 : 1);
    }
    // Native document markup is a reading-mode fallback. Never scan Word's ribbon.
    return Array.from(doc.querySelectorAll(
      "[role='document'] p,[role='document'] h1,[role='document'] h2,[role='document'] h3,[role='document'] h4,[role='document'] h5,[role='document'] h6"
    )).filter(allowed);
  }

  function paragraphIdentity(element) {
    const id = element.getAttribute("paraid"), instance = element.getAttribute("paraeid");
    return id && instance ? JSON.stringify([id, instance]) : "";
  }

  function isPageFurniture(element) {
    return memoRead("pageFurniture", element, () => {
      for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
        if (["banner", "contentinfo"].includes(node.getAttribute("role"))) return true;
        for (const name of ["data-story-type", "data-part-type", "aria-roledescription"]) {
          if (/^(?:(?:page|document)\s*)?(?:header|footer)$/i.test(normalize(node.getAttribute(name)))) return true;
        }
        const classes = (node.getAttribute("class") || "").split(/\s+/);
        if (classes.some(token => /^(?:(?:page|document|section)?(?:header|footer)|headerfooter)(?:content|container|section|story|region)?$/i.test(token)) && !node.matches("table,tr,td,th,p,span")) return true;
      }
      const names = ["data-ccp-parastyle", "data-style-name", "data-paragraph-style", "data-para-style", "data-style"];
      const nodes = [element, ...element.querySelectorAll(names.map(name => `[${name}]`).join(","))];
      const styles = nodes.flatMap(node => names.map(name => normalize(node.getAttribute(name)).toLowerCase())).filter(Boolean);
      // Use declared Word paragraph styles only; never infer furniture from
      // words such as 'page', its position, font size or heading text.
      return styles.length > 0 && styles.every(style => /^(?:header|footer)$/.test(style));
    });
  }

  function tableCellIdentity(cell) {
    if (!cell) return "";
    const box = cell.getAttribute("data-box-id") || cell.getAttribute("box-id");
    if (box) return `box:${box}`;
    if (cell.id) return `id:${cell.id}`;
    const keys = Array.from(cell.querySelectorAll(PARAGRAPHS)).map(paragraphIdentity);
    return keys.length && keys.every(Boolean) ? `paragraphs:${JSON.stringify(keys)}` : "";
  }

  function paragraphLayout(paragraph, scroller) {
    const rect = paragraph.getBoundingClientRect(), viewport = scroller.getBoundingClientRect();
    const ancestors = [];
    for (let node = paragraph.parentElement, depth = 0; node && depth < 7; node = node.parentElement, depth++) {
      const box = node.getAttribute("box-id") || node.getAttribute("data-box-id") || "";
      ancestors.push({ tag: node.tagName, class: (node.getAttribute("class") || "").slice(0, 180), boxIdentity: box ? hash(box) : "" });
      if (node === scroller) break;
    }
    return { top: Math.round((Number(scroller.scrollTop) || 0) + rect.top - viewport.top),
      height: Math.round(rect.height), width: Math.round(rect.width), ancestors };
  }

  function paragraphText(paragraph) {
    return memoRead("paragraphText", paragraph, () => readParagraphText(paragraph));
  }

  function readParagraphText(paragraph) {
    const marker = markerFor(paragraph), walker = paragraph.ownerDocument.createTreeWalker(paragraph, 4);
    const text = []; let node;
    while ((node = walker.nextNode())) {
      if (!exposed(node.parentElement) || node.parentElement.closest("button,[role='button'],[role='tooltip'],script,style,canvas")) continue;
      if (marker?.element?.contains(node)) continue;
      text.push(node.nodeValue.slice(marker?.node === node ? marker.length : 0));
    }
    return normalize(text.join(""));
  }

  function paragraphQuality(element) {
    return (headingLevel(element) ? 1000 : 0) + element.querySelectorAll("a[href],[data-href],[data-hyperlink-url]").length * 10 +
      (element.matches("p.Paragraph") ? 1 : 0);
  }

  function paragraphLinks(paragraph) {
    return memoRead("paragraphLinks", paragraph, () => {
      const links = Array.from(paragraph.querySelectorAll("a[href],[data-href],[data-hyperlink-url]"))
        .filter(link => exposed(link) && !link.closest("button,[role='button'],[role='tooltip']"));
      const candidates = new Set(links);
      return links.filter(link => {
        const destination = linkDestination(link, paragraph.ownerDocument);
        if (destination === null) return false;
        for (let parent = link.parentElement; parent && parent !== paragraph; parent = parent.parentElement) {
          if (candidates.has(parent) && linkDestination(parent, paragraph.ownerDocument) === destination) return false;
        }
        return true;
      }).map(link => [linkDestination(link, paragraph.ownerDocument), comparisonText(link.textContent)]);
    });
  }

  function captureConflict(kind, key, previous, current) {
    const error = new Error("Word exposed inconsistent paragraph content across its browser views.");
    error.code = "WORD_CAPTURE_CONFLICT";
    const sample = text => String(text || "").replace(/https?:\/\/\S+/gi, "[web address]").slice(0, 60);
    error.details = { kind, paragraphIdentity: hash(key),
      previousCharacters: previous.text.length, currentCharacters: current.text.length,
      previousTextIdentity: hash(previous.text), currentTextIdentity: hash(current.text),
      previousSample: sample(previous.text), currentSample: sample(current.text),
      previousHeadingLevel: previous.level, currentHeadingLevel: current.level,
      previousLinks: previous.links.length, currentLinks: current.links.length,
      previousRenderClass: previous.renderClass, currentRenderClass: current.renderClass,
      previousLayout: previous.layout, currentLayout: current.layout,
      previousTable: previous.table || null, currentTable: current.table || null };
    return error;
  }

  function logicalSource(element) {
    return JSON.stringify([element.tagName, normalize(element.textContent), ...["href", "data-href", "data-hyperlink-url", "alt", "scope"].map(name => element.getAttribute(name))]);
  }

  function paragraphMeaning(paragraph) {
    return memoRead("paragraphMeaning", paragraph, () => readParagraphMeaning(paragraph));
  }

  function readParagraphMeaning(paragraph) {
    return JSON.stringify([comparisonText(paragraphText(paragraph)), headingLevel(paragraph), markerFor(paragraph)?.kind || "",
      paragraphLinks(paragraph), Array.from(paragraph.querySelectorAll("img,[role='img']")).map(logicalSource)]);
  }

  function headingLevel(element) {
    return memoRead("headingLevel", element, () => readHeadingLevel(element));
  }

  function readHeadingLevel(element) {
    const semantic = element.matches("h1,h2,h3,h4,h5,h6,[role='heading']") ? element
      : element.closest("h1,h2,h3,h4,h5,h6,[role='heading']") || element.querySelector("h1,h2,h3,h4,h5,h6,[role='heading']");
    if (semantic) {
      if (/^H[1-6]$/.test(semantic.tagName)) return Number(semantic.tagName.slice(1));
      const level = Number(semantic.getAttribute("aria-level"));
      if (Number.isInteger(level) && level >= 1 && level <= 6 && (semantic === element || element.contains(semantic) || semantic.querySelectorAll(PARAGRAPHS).length === 1)) return level;
    }
    const styleLevel = value => {
      const match = /^heading[ _-]?([1-6])$/i.exec(normalize(value));
      return match ? Number(match[1]) : 0;
    };
    const runStyles = Array.from(element.querySelectorAll("[data-ccp-parastyle]"))
      .filter(run => normalize(run.textContent))
      .map(run => styleLevel(run.getAttribute("data-ccp-parastyle")));
    if (runStyles.length && runStyles.every(level => level > 0 && level === runStyles[0])) return runStyles[0];
    // Use explicit style names only. Font size/bold are not proof of a heading.
    let current = element;
    for (let depth = 0; current && depth < 3; depth++, current = current.parentElement) {
      for (const name of ["data-style-name", "data-paragraph-style", "data-para-style", "data-style", "data-ccp-parastyle"]) {
        const match = /^heading[ _-]?([1-6])$/i.exec(normalize(current.getAttribute(name)));
        if (match) return Number(match[1]);
      }
      const styleClass = /(?:^|\s)(?:Heading|heading-)([1-6])(?:\s|$)/.exec(current.getAttribute("class") || "");
      if (styleClass) return Number(styleClass[1]);
    }
    return 0;
  }

  function markerFor(paragraph) {
    return memoRead("markerFor", paragraph, () => readMarkerFor(paragraph));
  }

  function readMarkerFor(paragraph) {
    const walker = paragraph.ownerDocument.createTreeWalker(paragraph, 4);
    let first;
    while ((first = walker.nextNode())) {
      if (!exposed(first.parentElement) || first.parentElement.closest("button,[role='button'],[role='tooltip'],script,style,canvas")) continue;
      if (normalize(first.nodeValue)) break;
    }
    if (!first) return null;
    const parent = first.parentElement;
    const token = normalize(parent?.textContent);
    const markerClass = parent?.closest("[data-list-marker],.Bullet,.BulletCharacter,.ListMarker,.ListBullet,.ListItemNumber,.NumberingLabel");
    const privateBullet = /^[\s\u00a0]*([\uf0b7\uf0a7\uf0d8\u2022\u25e6\u25aa\u25cf])\s*/u.exec(first.nodeValue);
    const generatedContext = Boolean(paragraph.closest("li,[role='listitem']") || paragraph.hasAttribute("data-list-id") || parseFloat(styleOf(paragraph).textIndent) < 0);
    const isolated = parent !== paragraph && /^(?:o|[•◦▪●\uf0b7\uf0a7]|\d{1,4}[.)]|[A-Za-z][.)])$/u.test(token);
    const symbolFont = /(?:Symbol|Wingdings)/i.test(styleOf(parent).fontFamily || "");
    if (markerClass && markerClass !== paragraph && paragraph.contains(markerClass) && /^(?:o|[•◦▪●\uf0b7\uf0a7]|\d{1,4}[.)]|[A-Za-z][.)])$/u.test(normalize(markerClass.textContent))) return { element: markerClass, kind: /^\d|^[A-Za-z][.)]/.test(normalize(markerClass.textContent)) ? "ol" : "ul" };
    if (isolated && (generatedContext || symbolFont)) return { element: parent, kind: /^\d|^[A-Za-z][.)]/.test(token) ? "ol" : "ul" };
    if (privateBullet) return { node: first, length: privateBullet[0].length, kind: "ul" };
    return null;
  }

  function linkDestination(element, sourceDoc) {
    for (const name of ["href", "data-href", "data-url", "data-hyperlink-url"]) {
      if (!element.hasAttribute(name)) continue;
      const value = element.getAttribute(name).trim();
      if (!value && name === "href") return "";
      try {
        const url = new URL(value, sourceDoc.baseURI);
        if (/^(?:https?:|mailto:|tel:)$/.test(url.protocol)) return value.startsWith("#") ? value : url.href;
      } catch (_) {}
    }
    return null;
  }

  function linkElement(element) {
    return element.tagName === "A" || element.getAttribute("role") === "link" ||
      element.hasAttribute("data-href") || element.hasAttribute("data-hyperlink-url") ||
      /(?:^|\s)Hyperlink(?:Text|Run)?(?:\s|$)/i.test(element.getAttribute("class") || "");
  }

  function sourceSignature(element) {
    return memoRead("sourceSignature", element, () => readSourceSignature(element));
  }

  function readSourceSignature(element) {
    const attributes = item => ["paraid", "paraeid", "href", "src", "alt", "lang", "role", "aria-level", "aria-label", "style", "class", "rowspan", "colspan", "scope", "data-ccp-parastyle", "data-ccp-charstyle", "data-href", "data-hyperlink-url", "data-url"]
      .map(name => {
        const value = item.getAttribute(name) || "";
        // Selecting or hovering a Word comment changes highlight classes only.
        // Keep those view-state changes from expiring an unchanged text location.
        return name === "class" ? value.split(/\s+/).filter(token => !/^Comment(?:Start|End|Highlight)/.test(token)).join(" ") : value;
      }).join("|");
    return hash([element.textContent, attributes(element), ...Array.from(element.querySelectorAll("a,img,[role='img'],[lang],[style],span,strong,b,em,i,u,s,del")).map(attributes)].join("\u001f"));
  }

  function contentRootFor(doc, paragraphs) {
    if (!paragraphs.length) return doc.body;
    let root = paragraphs[0];
    while (root && !paragraphs.every(item => root.contains(item))) root = root.parentElement;
    if (paragraphs.includes(root)) root = root.parentElement;
    root ||= doc.body;
    return root.closest("[role='document']") || root;
  }

  function currentSignature(doc = document) {
    return withReadCache(() => readCurrentSignature(doc));
  }

  function readCurrentSignature(doc) {
    const paragraphs = contentParagraphs(doc);
    return hash(paragraphs.map(element => {
      const context = element.closest("li,[role='listitem'],td,th,[role='cell'],[role='columnheader'],[role='rowheader']");
      return `${headingLevel(element)}|${sourceSignature(element)}|${context ? sourceSignature(context) : ""}`;
    }).concat(Array.from(contentRootFor(doc, paragraphs).querySelectorAll("img,[role='img']"))
      .filter(image => exposed(image) && !image.closest("button,[role='button'],[role='toolbar'],nav"))
      .map(sourceSignature)).join("\u001e"));
  }

  function currentViewParagraphs(candidates) {
    const groups = new Map(), chosen = new Set();
    let preferredGroups = 0, omittedGroups = 0;
    for (const paragraph of candidates) {
      const key = paragraphIdentity(paragraph);
      if (!key) { chosen.add(paragraph); continue; }
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(paragraph);
    }
    for (const group of groups.values()) {
      if (group.length === 1) { chosen.add(group[0]); continue; }
      // Keep a single editable representation when available. Do not assemble
      // fragments, prefer longer wording or merge conflicting cache copies.
      const editable = group.filter(paragraph => paragraph.matches("p.Paragraph"));
      if (editable.length === 1) { chosen.add(editable[0]); preferredGroups++; }
      else omittedGroups++;
    }
    return { paragraphs: candidates.filter(paragraph => chosen.has(paragraph)), preferredGroups, omittedGroups };
  }

  function extractWordContent(sourceDoc = document, options = {}) {
    return withReadCache(() => readExtractWordContent(sourceDoc, options));
  }

  function readExtractWordContent(sourceDoc, options) {
    if (!isWordOnlineEditor(sourceDoc)) return null;
    const selection = options.currentViewOnly ? currentViewParagraphs(contentParagraphs(sourceDoc)) : null;
    const paragraphs = selection ? selection.paragraphs : contentParagraphs(sourceDoc);
    if (!paragraphs.length) return null;
    const doc = sourceDoc.implementation.createHTMLDocument("Word document");
    doc.documentElement.lang = sourceDoc.documentElement.lang || "";
    const main = doc.createElement("main");
    doc.body.appendChild(main);
    const contentRoot = contentRootFor(sourceDoc, paragraphs);

    const paragraphSet = new Set(paragraphs);
    const markers = new Map(paragraphs.map(paragraph => [paragraph, markerFor(paragraph)]).filter(([, marker]) => marker));
    const skipElements = new Set(Array.from(markers.values()).map(marker => marker.element).filter(Boolean));
    const prefixes = new Map(Array.from(markers.values()).filter(marker => marker.node).map(marker => [marker.node, marker.length]));
    const skipText = node => { for (let current = node.parentElement; current; current = current.parentElement) if (skipElements.has(current)) return true; return false; };
    const analysisText = original => {
      const walker = sourceDoc.createTreeWalker(original, 4);
      const text = []; let node;
      while ((node = walker.nextNode())) if (!skipText(node) && exposed(node.parentElement) && !node.parentElement.closest("button,[role='button'],[role='tooltip'],script,style,noscript")) text.push(node.nodeValue.slice(prefixes.get(node) || 0));
      return normalize(text.join(""));
    };
    let unreadableLinks = 0;
    const selected = new Set(paragraphs);
    const images = Array.from(contentRoot.querySelectorAll("img,[role='img']")).filter(element =>
      exposed(element) && !element.closest("button,[role='button'],[role='toolbar'],nav") &&
      (contentRoot !== sourceDoc.body || paragraphs.some(p => p.contains(element)))
    ).filter(element => !element.parentElement?.closest("[role='img']"));
    images.forEach(element => selected.add(element));
    const wanted = new Set();
    for (const item of selected) {
      for (let current = item; current; current = current.parentElement) {
        wanted.add(current);
        if (current === sourceDoc.body) break;
      }
      const table = item.closest("table,[role='table']");
      if (table) for (const cell of table.querySelectorAll("caption,th,td,[role='cell'],[role='columnheader'],[role='rowheader']")) {
        selected.add(cell);
        for (let current = cell; current && current !== sourceDoc.body; current = current.parentElement) wanted.add(current);
      }
    }
    const sources = [];
    const bind = (target, original) => {
      const index = sources.length;
      target.id = `bc-word-source-${index}`;
      const paragraph = paragraphs.find(item => item === original || item.contains(original));
      sources.push({ original, signature: sourceSignature(original), text: analysisText(original), skipElements, prefixes,
        paragraph, paragraphKey: paragraph && paragraphIdentity(paragraph),
        paragraphText: paragraph && paragraphText(paragraph), paragraphLevel: paragraph && headingLevel(paragraph),
        paragraphMeaning: paragraph && paragraphMeaning(paragraph), leafMeaning: logicalSource(original) });
      return target;
    };
    // Whole-document findings refer to the document area, not an arbitrary paragraph.
    bind(main, contentRoot);
    const copyStyle = (original, target) => {
      const style = styleOf(original);
      // Deliberately omit Word's absolute positioning and application CSS.
      for (const property of ["fontWeight", "fontStyle", "fontSize", "fontFamily", "textDecorationLine", "textAlign", "verticalAlign", "whiteSpace", "textTransform"]) {
        if (style[property]) target.style[property] = style[property];
      }
      const lang = original.closest("[lang]")?.getAttribute("lang");
      if (lang) target.lang = lang;
      for (const name of ["aria-label", "title"]) if (original.hasAttribute(name)) target.setAttribute(name, original.getAttribute(name));
    };
    const copy = (node, parent, inside = false, insideHeading = false) => {
      if (node.nodeType === 3) {
        if (inside && !skipText(node)) parent.appendChild(doc.createTextNode(node.nodeValue.slice(prefixes.get(node) || 0)));
        return;
      }
      if (node.nodeType !== 1 || skipElements.has(node) || (!inside && !wanted.has(node))) return;
      if (node.matches(PARAGRAPHS) && !paragraphSet.has(node)) return;
      if (node.matches("script,style,noscript,iframe,object,embed,input,button,[role='button'],[role='tooltip'],textarea,select,svg,canvas,[data-bc-word-review-layer]")) return;
      if (inside && !exposed(node)) return;
      const originalTag = node.tagName.toLowerCase();
      const role = node.getAttribute("role") || "";
      const level = paragraphSet.has(node) ? headingLevel(node) : 0;
      let tag = level ? `h${level}` : paragraphSet.has(node) ? "p" : linkElement(node) ? "a" : ROLES[role] || originalTag;
      if (tag === "a" && parent.closest("a") && linkDestination(node, sourceDoc) === parent.closest("a").getAttribute("href")) tag = "span";
      const image = tag === "img" || role === "img";
      const keep = image || STRUCTURE.has(tag) || (inside && INLINE.has(tag)) || (linkElement(node) && wanted.has(node)) || paragraphSet.has(node);
      if (!keep) {
        Array.from(node.childNodes).forEach(child => copy(child, parent, inside || selected.has(node), insideHeading || Boolean(level)));
        return;
      }
      if (image) tag = "img";
      const target = bind(doc.createElement(tag), node);
      copyStyle(node, target);
      if (tag === "a") {
        const href = linkDestination(node, sourceDoc);
        if (href === null) unreadableLinks++;
        if (href !== null) target.setAttribute("href", href);
        if (node.hasAttribute("target")) target.setAttribute("target", node.getAttribute("target"));
      }
      if (image) {
        // Do not request document images again from the temporary scan frame.
        target.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
        if (node.hasAttribute("alt")) target.alt = node.getAttribute("alt");
        else if (node.hasAttribute("aria-label")) target.alt = node.getAttribute("aria-label");
        target.width = Math.max(2, Number(node.getAttribute("width")) || 32);
        target.height = Math.max(2, Number(node.getAttribute("height")) || 32);
      }
      for (const name of ["rowspan", "colspan", "scope", "headers", "start", "type", "reversed"]) {
        const value = node.getAttribute(name) ?? node.getAttribute(`aria-${name}`);
        if (value !== null) target.setAttribute(name, value);
      }
      if (role === "columnheader") target.setAttribute("scope", "col");
      if (role === "rowheader") target.setAttribute("scope", "row");
      parent.appendChild(target);
      if (image) return;
      let childParent = target;
      // Word frequently expresses emphasis through styled spans, not b/em tags.
      const style = styleOf(node), parentStyle = node.parentElement ? styleOf(node.parentElement) : {};
      const bold = value => value === "bold" || Number(value) >= 600;
      const wrappers = [];
      const headingContext = insideHeading || Boolean(level) || node.closest("[role='heading'],h1,h2,h3,h4,h5,h6");
      if (!headingContext) {
        if (!/^(?:strong|b|th)$/.test(tag) && bold(style.fontWeight) && !bold(parentStyle.fontWeight)) wrappers.push("strong");
        if (!/^(?:em|i)$/.test(tag) && style.fontStyle === "italic" && parentStyle.fontStyle !== "italic") wrappers.push("em");
      }
      if (!headingContext && tag !== "u" && !node.closest("a") && /underline/.test(style.textDecorationLine || "") && !/underline/.test(parentStyle.textDecorationLine || "")) wrappers.push("u");
      if (!headingContext && !/^(?:s|strike|del)$/.test(tag) && /line-through/.test(style.textDecorationLine || "") && !/line-through/.test(parentStyle.textDecorationLine || "")) wrappers.push("s");
      for (const wrapper of wrappers) {
        const element = bind(doc.createElement(wrapper), node);
        childParent.appendChild(element);
        childParent = element;
      }
      Array.from(node.childNodes).forEach(child => copy(child, childParent, inside || selected.has(node) || tag === "caption", Boolean(headingContext)));
    };
    Array.from(sourceDoc.body.childNodes).forEach(child => copy(child, main));
    for (const paragraph of Array.from(main.querySelectorAll("p"))) {
      const record = sources[Number(paragraph.id.replace("bc-word-source-", ""))];
      const marker = record && markers.get(record.original);
      if (!marker || paragraph.closest("li")) continue;
      const previous = paragraph.previousElementSibling;
      const list = previous?.tagName.toLowerCase() === marker.kind ? previous : bind(doc.createElement(marker.kind), record.original);
      if (list !== previous) paragraph.parentElement.insertBefore(list, paragraph);
      const item = bind(doc.createElement("li"), record.original);
      list.appendChild(item);
      item.appendChild(paragraph);
    }
    for (const cell of doc.querySelectorAll("[headers]")) {
      cell.setAttribute("headers", cell.getAttribute("headers").split(/\s+/).map(id => {
        const index = sources.findIndex(item => item.original.id === id);
        return index >= 0 ? `bc-word-source-${index}` : id;
      }).join(" "));
    }
    return {
      document: doc, sources, paragraphs, paragraphCount: paragraphs.length,
      pageFurnitureExcluded: Array.from(sourceDoc.querySelectorAll(PARAGRAPHS)).some(isPageFurniture),
      fallbackParagraphs: selection ? { preferredGroups: selection.preferredGroups, omittedGroups: selection.omittedGroups } : null,
      headingCount: main.querySelectorAll("h1,h2,h3,h4,h5,h6").length,
      linkCount: main.querySelectorAll("a[href]").length, unreadableLinks,
      markerCount: markers.size,
      signature: currentSignature(sourceDoc)
    };
  }

  function documentWordCounts(doc, sectionSelector, tokenize, sources = []) {
    const selector = "h1,h2,h3,h4,h5,h6,p,li,td,th,caption";
    const root = doc.querySelector("main");
    let start = null, boundary = null;
    if (sectionSelector) {
      start = doc.querySelector(sectionSelector);
      if (start) boundary = Array.from(root.querySelectorAll("h1,h2,h3,h4,h5,h6"))
        .find(item => item !== start && (start.compareDocumentPosition(item) & 4) && Number(item.tagName.slice(1)) <= Number(start.tagName.slice(1)));
    }
    const blocks = Array.from(root.querySelectorAll(selector)).filter(item => !item.querySelector(selector))
      .filter(item => !start || item === start || ((start.compareDocumentPosition(item) & 4) && (!boundary || (item.compareDocumentPosition(boundary) & 4))));
    // A display estimate, separate from the unchanged language/readability
    // tokenizer. Preserve compounds, dotted IDs, abbreviations and slashes.
    // This is not a reimplementation of Microsoft's word-count algorithm.
    const displayCount = text => (comparisonText(text).replace(/[\u2013\u2014]/g, " ").match(/\S+/gu) || []).filter(token => /[\p{L}\p{N}]/u.test(token)).length;
    const analysisCount = text => tokenize ? tokenize(text).length : (text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu) || []).length;
    const redact = text => normalize(text).replace(/https?:\/\/\S+/gi, "[web address]").slice(0, 60);
    let capturedWords = 0, analysisWords = 0;
    const punctuationExamples = [], identities = new Map();
    for (const block of blocks) {
      const text = normalize(block.textContent), words = displayCount(text), analysis = analysisCount(text);
      capturedWords += words;analysisWords += analysis;
      if (analysis > words && punctuationExamples.length < 12) punctuationExamples.push({ sample: redact(text), capturedWords: words, analysisWords: analysis });
      const index = /^bc-word-source-(\d+)$/.exec(block.id || "")?.[1], source = index !== undefined && sources[Number(index)];
      if (!source?.paragraphKey || !words) continue;
      // Audit the final counted blocks. Never remove equal wording, or merge
      // distinct paragraph IDs, simply to make the total agree with Word.
      const key = JSON.stringify([source.paragraphKey, comparisonText(text)]);
      if (!identities.has(key)) identities.set(key, { paragraphIdentity: hash(source.paragraphKey), textIdentity: hash(comparisonText(text)), sample: redact(text), wordsEach: words, copies: 0, locations: [] });
      const group = identities.get(key);group.copies++;
      if (group.locations.length < 6) group.locations.push({ tableCellIdentity: source.tableCellIdentity ? hash(source.tableCellIdentity) : "", scrollTop: Number.isFinite(source.scrollTop) ? source.scrollTop : null });
    }
    const duplicates = Array.from(identities.values()).filter(group => group.copies > 1);
    return { model: "space-separated-words-v1", approximate: true, capturedWords, analysisWords, blocks: blocks.length,
      punctuationDifference: analysisWords - capturedWords, punctuationExamples,
      possibleDuplicateGroups: duplicates.length,
      possibleExtraWords: duplicates.reduce((total, group) => total + group.wordsEach * (group.copies - 1), 0),
      duplicateExamples: duplicates.slice(0, 20) };
  }

  function countDocumentWords(doc, sectionSelector, tokenize) {
    return documentWordCounts(doc, sectionSelector, tokenize).capturedWords;
  }

  function wordCountInWord(doc = document) {
    const counts = new Set(), totals = new Set();
    for (const element of doc.querySelectorAll("button,[role='button'],[role='status']")) {
      if (!exposed(element) || element.closest("[role='document']")) continue;
      for (const value of [element.getAttribute("aria-label"), element.textContent]) {
        const label = normalize(value);
        const selection = /^(?:word count\s*[:：]?\s*)?([\d,]+)\s+of\s+([\d,]+)\s+words?$/i.exec(label);
        if (selection) {
          const selected = Number(selection[1].replace(/,/g, "")), total = Number(selection[2].replace(/,/g, ""));
          if (Number.isSafeInteger(total) && total >= selected && total <= 10000000) totals.add(total);
          continue;
        }
        const match = /^(?:word count\s*[:：]?\s*)?([\d,]+)\s+words?$/i.exec(label) || /^words?\s*[:：]\s*([\d,]+)$/i.exec(label);
        if (match) {
          const count = Number(match[1].replace(/,/g, ""));
          if (Number.isSafeInteger(count) && count >= 0 && count <= 10000000) counts.add(count);
        }
      }
    }
    if (totals.size) return totals.size === 1 ? Array.from(totals)[0] : null;
    return counts.size === 1 ? Array.from(counts)[0] : null;
  }

  function wordCoverageText(report) {
    const words = Number(report.stats?.words) || 0;
    const info = report.settings?.wordOnline || {};
    const estimated = info.counting?.approximate ? "about " : "";
    if (info.capture?.conflict) return `Only the current view was checked (${estimated}${words} words). Treat this review as incomplete.${info.capture?.fallbackParagraphs?.omittedGroups ? " Some paragraphs were omitted." : ""}`;
    if (info.counting?.possibleDuplicateGroups) return "Some captured paragraphs may be repeated. Treat this review as incomplete.";
    if (report.settings?.sectionSelector) return "";
    const expected = info.wordCountInWord;
    if (Number.isFinite(expected) && Math.abs(words - expected) > Math.max(20, expected * .03)) return `The checker read ${estimated}${words} words; Word shows ${expected}. Treat this review as incomplete.`;
    if (info.capture?.mode !== "scroll-pass") return `Only the current view was checked (${estimated}${words} words). Other parts of the document may be missing. Treat this review as incomplete.`;
    if (info.capture?.structureUnverified) return "Some paragraphs were checked as separate blocks. Review their grouping before relying on these findings.";
    return "";

  }

  function addWordNavigationFindings(report, doc, checker, pageUrl) {
    const blocks = Array.from(doc.querySelectorAll("main h1,main h2,main h3,main h4,main h5,main h6,main p"));
    const label = blocks.find(item => /^on this page:?$/i.test(normalize(item.textContent)));
    if (!label || !checker.createExternalFinding) return;
    const append = (ruleId, data) => {
      if (report.issues.some(issue => issue.ruleId === ruleId)) return;
      const finding = checker.createExternalFinding(ruleId, pageUrl, { selector: `#${label.id}`, evidence: normalize(label.textContent), ...data });
      if (!finding) return;
      Object.assign(finding, data);
      report.issues.push(finding);
      report.totals[ruleId] = (report.totals[ruleId] || 0) + 1;
    };
    if (label.tagName !== "H2" || /:$/.test(normalize(label.textContent))) append("on-this-page-format", {
      title: "Use an H2 for ‘On this page’", severity: "check",
      why: "The ‘On this page’ label should be a Heading 2 without a colon.",
      suggestion: "In Word, check that ‘On this page’ uses Heading 2 and remove any colon."
    });
    const headings = blocks.filter(item => item.tagName === "H2" && item !== label);
    if (!headings.length) {
      append("on-this-page-links", { title: "Check ‘On this page’ against your headings", severity: "review",
        why: "The checker could not identify the H2 headings needed to compare this list.",
        suggestion: "Compare each ‘On this page’ entry with your Heading 2 sections in Word. Check the words and order." });
      return;
    }
    const after = blocks.slice(blocks.indexOf(label) + 1);
    const entries = [];
    for (const block of after) {
      if (/^H[1-6]$/.test(block.tagName)) break;
      const text = normalize(block.textContent);
      if (text) entries.push(text);
    }
    if (!entries.length) return;
    const expected = headings.map(item => normalize(item.textContent));
    if (expected.length === entries.length && expected.every((text, index) => text === entries[index])) return;
    const diagnostics = [];
    expected.filter(text => !entries.includes(text)).forEach(text => diagnostics.push(`Add the section “${text}” to the list.`));
    entries.filter(text => !expected.includes(text)).forEach(text => diagnostics.push(`Check “${text}”: it does not match an H2 heading the checker could read.`));
    if (!diagnostics.length) diagnostics.push("Put the entries in the same order as the H2 sections.");
    append("on-this-page-links", { title: "Match ‘On this page’ to the section headings", severity: "review",
      evidence: entries.join(" · "), diagnostics,
      why: "Readers use this list to find sections. Its words and order should match the main section headings.",
      suggestion: "Compare the list with your Heading 2 sections and update any differences. Word bookmark destinations still need a manual check." });
  }

  function pageHidden() { return document.hidden === true || document.visibilityState === "hidden"; }

  async function waitUntilVisible(check) {
    if (!pageHidden()) return;
    const previousPhase = activeCapture?.phase;
    if (activeCapture) activeCapture.phase = "paused";
    try {
      while (pageHidden()) {
        check();
        await new Promise(resolve => {
          const wake = () => { document.removeEventListener?.("visibilitychange", wake);if (visibilityWake === wake) visibilityWake = null;resolve(); };
          visibilityWake = wake;
          if (document.addEventListener) document.addEventListener("visibilitychange", wake);
          else global.setTimeout(wake, 100);
          if (!pageHidden()) wake();
        });
      }
      check();
    } finally { if (activeCapture && !activeCapture.cancelled) activeCapture.phase = previousPhase || "starting"; }
  }

  function captureKeydown(event) {
    const key = event.key || "";
    if (["Alt", "Control", "Meta", "Shift", "AltGraph"].includes(key)) return false;
    if (key === "Tab" && (event.altKey || event.ctrlKey || event.metaKey)) return false;
    if (!event.altKey && (event.ctrlKey || event.metaKey) && /^(?:[1-9]|[clntw])$/i.test(key)) return false;
    return true;
  }

  async function waitForContent({ timeoutMs = 8000, intervalMs = 250, stableSamples = 3 } = {}) {
    const started = Date.now();
    let previous = "", stable = 0;
    do {
      if (activeCapture?.cancelled) return { ready: false, cancelled: true };
      if (pageHidden()) return { ready: false, hidden: true };
      const signature = withReadCache(() => contentParagraphs(document).length ? currentSignature(document) : "");
      stable = signature && signature === previous ? stable + 1 : 0;
      if (signature && stable >= stableSamples) return { ready: true };
      previous = signature;
      await new Promise(resolve => global.setTimeout(resolve, intervalMs));
    } while (Date.now() - started < timeoutMs);
    return { ready: false };
  }

  function documentScroller(doc = document) {
    const paragraphs = contentParagraphs(doc), candidates = new Map();
    for (const paragraph of paragraphs) for (let node = paragraph.parentElement; node; node = node.parentElement) {
      if (node.clientHeight > 80 && node.scrollHeight > node.clientHeight + 4 &&
          (/auto|scroll/.test(styleOf(node).overflowY || styleOf(node).overflow || "") || node === doc.scrollingElement)) {
        candidates.set(node, (candidates.get(node) || 0) + 1);
      }
    }
    return Array.from(candidates).sort((a, b) => b[1] - a[1] || a[0].clientHeight - b[0].clientHeight)[0]?.[0] || null;
  }

  function captureUnits(extracted, scroller) {
    const main = extracted.document.querySelector("main"), units = [];
    const make = (node, list = null, ordinal = 0) => {
      // Empty structural wrappers do not need a document identity. Word can
      // expose these alongside its readable paragraph layer.
      if (!normalize(node.textContent) && !node.matches("img,table,h1,h2,h3,h4,h5,h6") && !node.querySelector("img,a[href],table,h1,h2,h3,h4,h5,h6")) return null;
      const nodes = [node, ...node.querySelectorAll("[id^='bc-word-source-']")];
      const indices = nodes.map(item => /^bc-word-source-(\d+)$/.exec(item.id || ""))
        .filter(Boolean).map(match => Number(match[1])).filter(index => extracted.sources[index]);
      const records = indices.map(index => extracted.sources[index]);
      const paragraphs = Array.from(new Set(records.map(item => item.paragraph).filter(Boolean)));
      const keys = paragraphs.map(paragraphIdentity);
      if (keys.some(key => !key)) {
        const error = new Error("Word did not provide paragraph identifiers needed to combine its views.");
        error.code = "WORD_CAPTURE_UNAVAILABLE";
        throw error;
      }
      // Anonymous non-paragraph content is retained from the first view only.
      // It must not prevent identified paragraphs from being reviewed, or be
      // merged across views by matching its wording or image URL.
      const original = records[0]?.original;
      const key = keys.length ? JSON.stringify(keys) : original?.id ? `element:${original.id}` : "";
      const rect = paragraphs[0]?.getBoundingClientRect() || original?.getBoundingClientRect() || scroller.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      const position = (Number(scroller.scrollTop) || 0) + rect.top - viewport.top;
      const listSource = list && extracted.sources[Number(list.id.replace("bc-word-source-", ""))]?.original;
      const generatedList = listSource && extracted.paragraphs.includes(listSource);
      const listKey = !list ? null : generatedList ? `generated:${list.tagName}` : listSource?.id ? `native:${listSource.id}` : listSource;
      return { node, list, listKey, ordinal, key, keys, paragraphs, records, extracted, position,
        score: paragraphs.reduce((sum, paragraph) => sum + paragraphQuality(paragraph), 0),
        markerCount: paragraphs.filter(paragraph => markerFor(paragraph)).length,
        scrollTop: Number(scroller.scrollTop) || 0 };
    };
    for (const node of main.children) {
      if (node.matches("table")) {
        const rows = Array.from(node.querySelectorAll("tr")).filter(row => row.closest("table") === node);
        const frame = { node, extracted, cellKeys: new Set(), cellBySourceId: new Map(), cellByParagraph: new Map(), rowUnits: [], caption: Array.from(node.children).find(child => child.tagName === "CAPTION") };
        let supported = rows.length > 0;
        for (const row of rows) {
          const cells = Array.from(row.children).filter(cell => cell.matches("td,th")), keys = [];
          for (const cell of cells) {
            const index = /^bc-word-source-(\d+)$/.exec(cell.id || "")?.[1];
            const source = index !== undefined && extracted.sources[Number(index)];
            const key = tableCellIdentity(source?.original);
            if (!key) { supported = false;break; }
            keys.push(key);frame.cellKeys.add(key);frame.cellBySourceId.set(cell.id, key);
            for (const record of extracted.sources) if (record.paragraph && source.original.contains(record.paragraph)) frame.cellByParagraph.set(record.paragraph, key);
          }
          if (!supported || !cells.length) { supported = false;break; }
          const unit = make(row);
          if (unit) { unit.tableFrame = frame;unit.rowIdentity = JSON.stringify(keys);unit.rowSection = row.parentElement.matches("thead,tbody,tfoot") ? row.parentElement.tagName.toLowerCase() : "tbody";frame.rowUnits.push(unit); }
        }
        if (supported) units.push(...frame.rowUnits);
        else units.push(make(node));
      } else if (node.matches("ul,ol")) {
        let ordinal = Number(node.getAttribute("start")) || 1;
        for (const item of node.children) units.push(make(item, node, ordinal++));
      } else units.push(make(node));
    }
    return units.filter(Boolean);
  }

  function createCaptureAccumulator(scroller) {
    const units = new Map(), paragraphs = new Map();
    const cellGroups = new Map();let tableSequence = 0;
    let observed = 0, duplicateUnits = 0, views = 0, anonymousViews = 0, anonymousRetained = 0, pageFurnitureExcluded = false;
    const add = extracted => {
      const stagedParagraphs = new Map(paragraphs), stagedUnits = new Map(units), byLogical = new Map();
      const stagedCellGroups = new Map(cellGroups), frameGroups = new Map();let nextTableSequence = tableSequence;
      for (const [partKey, record] of stagedParagraphs) {
        if (!byLogical.has(record.logicalKey)) byLogical.set(record.logicalKey, []);
        byLogical.get(record.logicalKey).push(partKey);
      }
      let nextObserved = observed, nextDuplicates = duplicateUnits, nextAnonymous = anonymousRetained;
      let hasAnonymous = false;
      for (const unit of captureUnits(extracted, scroller)) {
        if (unit.tableFrame) {
          const frame = unit.tableFrame;
          if (!frameGroups.has(frame)) {
            const shared = Array.from(new Set(Array.from(frame.cellKeys, key => stagedCellGroups.get(key)).filter(Boolean)));
            const group = shared[0] || `table-${++nextTableSequence}`;
            if (shared.length > 1) {
              const rekey = new Map();
              for (const [key, old] of stagedUnits) if (shared.slice(1).includes(old.tableGroup)) {
                const nextKey = `${group}:row:${old.rowIdentity}`;rekey.set(key, nextKey);stagedUnits.delete(key);stagedUnits.set(nextKey, { ...old, key: nextKey, tableGroup: group });
              }
              for (const [key, record] of stagedParagraphs) if (rekey.has(record.unitKey)) stagedParagraphs.set(key, { ...record, unitKey: rekey.get(record.unitKey) });
              for (const [key, oldGroup] of stagedCellGroups) if (shared.includes(oldGroup)) stagedCellGroups.set(key, group);
            }
            for (const key of frame.cellKeys) stagedCellGroups.set(key, group);
            frameGroups.set(frame, group);
          }
          unit.tableGroup = frameGroups.get(frame);unit.key = `${unit.tableGroup}:row:${unit.rowIdentity}`;
        }
        if (!unit.key) {
          hasAnonymous = true;
          if (views > 0) continue;
          unit.key = `anonymous-first-view:${++nextAnonymous}`;
        }
        nextObserved += unit.paragraphs.length;
        unit.partRecords = new Map();
        const canContinue = unit.paragraphs.length === 1 && (unit.node.matches("p") || unit.node.matches("li") && !unit.node.querySelector("table,ul,ol"));
        for (let index = 0; index < unit.paragraphs.length; index++) {
          const paragraph = unit.paragraphs[index], originalKey = unit.keys[index];
          const cellKey = unit.tableFrame?.cellByParagraph.get(paragraph);
          const key = cellKey ? JSON.stringify(["cell", cellKey, originalKey]) : originalKey;
          const text = comparisonText(paragraphText(paragraph)), level = headingLevel(paragraph), links = paragraphLinks(paragraph);
          const current = { text, level, links, logicalKey: key, renderClass: paragraph.getAttribute("class") || "", layout: paragraphLayout(paragraph, scroller), canContinue,
            table: unit.tableFrame ? { strategy: "identified-cells", rowCells: JSON.parse(unit.rowIdentity).map(hash), section: unit.rowSection, cellIdentity: cellKey ? hash(cellKey) : "" } : unit.node.matches("table") ? { strategy: "whole-table" } : null };
          const partKeys = byLogical.get(key) || [], siblings = partKeys.map(partKey => stagedParagraphs.get(partKey));
          const samePosition = record => Math.abs(record.layout.top - current.layout.top) <= 3 ||
            record.layout.height > 0 && current.layout.height > 0 && record.layout.top < current.layout.top + current.layout.height - 2 && current.layout.top < record.layout.top + record.layout.height - 2;
          let previous = siblings.find(samePosition), partKey = previous?.partKey || key;
          if (!previous && siblings.length) {
            const separated = siblings.every(record => record.canContinue && canContinue && record.level === 0 && level === 0 &&
              record.layout.height > 0 && current.layout.height > 0 && record.layout.width > 0 && current.layout.width > 0 &&
              Math.max(record.layout.top, current.layout.top) - Math.min(record.layout.top + record.layout.height, current.layout.top + current.layout.height) >= 24);
            if (separated) partKey = `${key}@${Math.round(current.layout.top)}`;
            else previous = siblings[0];
          }
          if (previous) partKey = previous.partKey;
          if (canContinue) unit.key = JSON.stringify([partKey]);
          const difference = !previous ? "" : previous.text !== text ? "text"
            : previous.level && level && previous.level !== level ? "heading"
            : previous.links.length && links.length && JSON.stringify(previous.links) !== JSON.stringify(links) ? "links"
            : previous.unitKey !== unit.key ? "structure" : "";
          if (difference) throw captureConflict(difference, key, previous, current);
          const record = { ...current, partKey, unitKey: unit.key, level: level || previous?.level || 0, links: links.length ? links : previous?.links || [] };
          stagedParagraphs.set(partKey, record);unit.partRecords.set(originalKey, record);
          if (!partKeys.includes(partKey)) { partKeys.push(partKey);byLogical.set(key, partKeys); }
          if (canContinue) unit.logicalParagraphKey = key;
        }
        const previous = stagedUnits.get(unit.key);
        if (previous) nextDuplicates++;
        const oldKeys = previous && new Set(Array.from(previous.partRecords.values(), record => record.logicalKey));
        const newKeys = new Set(Array.from(unit.partRecords.values(), record => record.logicalKey));
        const oldContainsNew = oldKeys && Array.from(newKeys).every(key => oldKeys.has(key));
        const newContainsOld = oldKeys && Array.from(oldKeys).every(key => newKeys.has(key));
        if (previous && unit.tableFrame && !oldContainsNew && !newContainsOld) {
          const error = new Error("Word exposed incompatible partial table rows.");error.code = "WORD_CAPTURE_CONFLICT";error.details = { kind: "table-row" };throw error;
        }
        if (!previous || newContainsOld && !oldContainsNew || newKeys.size === oldKeys?.size && unit.score > previous.score) {
          if (previous) unit.position = previous.position;
          stagedUnits.set(unit.key, unit);
        }
      }
      paragraphs.clear();for (const [key, value] of stagedParagraphs) paragraphs.set(key, value);
      units.clear();for (const [key, value] of stagedUnits) units.set(key, value);
      cellGroups.clear();for (const [key, value] of stagedCellGroups) cellGroups.set(key, value);tableSequence = nextTableSequence;
      observed = nextObserved;duplicateUnits = nextDuplicates;anonymousRetained = nextAnonymous;
      pageFurnitureExcluded ||= extracted.pageFurnitureExcluded;
      if (hasAnonymous) anonymousViews++;
      views++;
    };
    const finish = capture => {
      if (!units.size) throw new Error("No readable document content was collected while scrolling Word.");
      const doc = document.implementation.createHTMLDocument("Word document"), main = doc.createElement("main"), sources = [];
      doc.documentElement.lang = document.documentElement.lang || "";
      doc.body.appendChild(main);
      sources.push({ original: scroller, signature: sourceSignature(scroller), text: "", skipElements: new Set(), prefixes: new Map() });
      main.id = "bc-word-source-0";
      const ordered = Array.from(units.values()).sort((a, b) => a.position - b.position), groups = new Map(), separateGroups = [], multipleFragments = new Set();
      const tables = new Map(), canonicalCells = new Map(), pendingHeaders = [];
      for (const unit of ordered) if (unit.logicalParagraphKey) {
        if (!groups.has(unit.logicalParagraphKey)) groups.set(unit.logicalParagraphKey, []);
        groups.get(unit.logicalParagraphKey).push(unit);
      }
      for (const [key, group] of groups) if (group.length > 1) {
        multipleFragments.add(key);
        const start = ordered.indexOf(group[0]);
        if (group.some((unit, index) => ordered[start + index] !== unit)) {
          separateGroups.push({ paragraphIdentity: hash(key), fragments: group.length,
            sample: normalize(group[0].node.textContent).replace(/https?:\/\/\S+/gi, "[web address]").slice(0, 60) });
          groups.delete(key);
        }
      }
      const cloneUnit = (unit, continuedFragment = false) => {
        const copied = doc.importNode(unit.node, true);
        const ids = new Map();
        const remap = node => {
          if (node.id?.startsWith("bc-word-source-")) {
            const source = unit.extracted.sources[Number(node.id.replace("bc-word-source-", ""))];
            if (source) {
              const oldId = node.id;
              node.id = `bc-word-source-${sources.length}`;
              ids.set(oldId, node.id);
              const part = unit.partRecords.get(source.paragraphKey);
              sources.push({ ...source, scroller, scrollTop: unit.scrollTop, fragmentIdentity: part?.partKey, fragmentLayout: part?.layout, continuedFragment,
                tableCellIdentity: unit.tableFrame?.cellByParagraph.get(source.paragraph) });
              const cellKey = unit.tableFrame?.cellBySourceId.get(oldId);
              if (cellKey && !canonicalCells.has(`${unit.tableGroup}|${cellKey}`)) canonicalCells.set(`${unit.tableGroup}|${cellKey}`, node.id);
            }
          }
          Array.from(node.children).forEach(remap);
        };
        remap(copied);
        for (const cell of [copied, ...copied.querySelectorAll("[headers]")]) if (cell.hasAttribute("headers")) {
          if (unit.tableFrame) pendingHeaders.push({ node: cell, group: unit.tableGroup, headers: cell.getAttribute("headers").split(/\s+/).map(id => ({ id, key: unit.tableFrame.cellBySourceId.get(id) })) });
          cell.setAttribute("headers", cell.getAttribute("headers").split(/\s+/).map(id => ids.get(id) || id).join(" "));
        }
        return copied;
      };
      let previousList = null, listTarget = null;
      const consumed = new Set();
      for (const unit of ordered) {
        if (consumed.has(unit)) continue;
        const group = groups.get(unit.logicalParagraphKey) || [unit], copied = cloneUnit(unit, multipleFragments.has(unit.logicalParagraphKey));
        if (unit.tableFrame) {
          if (!tables.has(unit.tableGroup)) {
            const table = doc.importNode(unit.tableFrame.node, false);
            const oldId = table.id, index = /^bc-word-source-(\d+)$/.exec(oldId || "")?.[1], source = index !== undefined && unit.extracted.sources[Number(index)];
            table.id = `bc-word-source-${sources.length}`;sources.push({ ...source, scroller, scrollTop: unit.scrollTop });
            if (unit.tableFrame.caption) table.appendChild(cloneUnit({ ...unit, node: unit.tableFrame.caption }));
            main.appendChild(table);tables.set(unit.tableGroup, { table, sections: new Map() });
          }
          const target = tables.get(unit.tableGroup), section = unit.rowSection;
          if (!target.sections.has(section)) { const container = doc.createElement(section);target.table.appendChild(container);target.sections.set(section, container); }
          target.sections.get(section).appendChild(copied);previousList = null;continue;
        }
        if (group.length > 1) {
          const paragraph = copied.matches("p") ? copied : copied.querySelector("p");
          const fragments = [], offsets = [];
          let combinedText = "";
          const appendFragment = fragment => {
            const sourceIndex = Number(fragment.id.replace("bc-word-source-", ""));
            const wrapper = doc.createElement("span");wrapper.id = fragment.id;
            for (const property of ["fontWeight", "fontStyle", "fontSize", "fontFamily", "textDecorationLine"]) if (fragment.style[property]) wrapper.style[property] = fragment.style[property];
            while (fragment.childNodes.length) wrapper.appendChild(fragment.childNodes[0]);
            const walker = doc.createTreeWalker(wrapper, 4), textNodes = [];let textNode;
            while ((textNode = walker.nextNode())) textNodes.push(textNode);
            for (const node of textNodes) { node.nodeValue = node.nodeValue.replace(/^\s+/, "");if (node.nodeValue) break; }
            for (const node of textNodes.slice().reverse()) { node.nodeValue = node.nodeValue.replace(/\s+$/, "");if (node.nodeValue) break; }
            const text = normalize(wrapper.textContent);
            const separator = !combinedText || /[-\u00ad][\u200b\ufeff]*$/.test(combinedText) || /^[.,;:!?)\]]/.test(text) ? "" : " ";
            if (separator) paragraph.appendChild(doc.createTextNode(separator));
            offsets.push({ sourceIndex, start: combinedText.length + separator.length, length: text.length });
            paragraph.appendChild(wrapper);fragments.push(sourceIndex);combinedText += separator + text;
          };
          appendFragment(paragraph);
          for (const continuation of group.slice(1)) {
            const fragmentCopy = cloneUnit(continuation, true), fragment = fragmentCopy.matches("p") ? fragmentCopy : fragmentCopy.querySelector("p");
            appendFragment(fragment);consumed.add(continuation);
          }
          paragraph.id = `bc-word-source-${sources.length}`;
          sources.push({ fragmentSources: fragments, fragmentOffsets: offsets, text: combinedText, paragraphKey: unit.logicalParagraphKey });
        }
        if (unit.list) {
          if (previousList !== unit.listKey) {
            listTarget = doc.createElement(unit.list.tagName.toLowerCase());
            for (const name of ["type", "reversed"]) if (unit.list.hasAttribute(name)) listTarget.setAttribute(name, unit.list.getAttribute(name));
            if (unit.list.tagName === "OL") listTarget.setAttribute("start", String(unit.ordinal));
            main.appendChild(listTarget);
          }
          listTarget.appendChild(copied);
        } else main.appendChild(copied);
        previousList = unit.listKey;
      }
      for (const item of pendingHeaders) item.node.setAttribute("headers", item.headers.map(header => header.key ? canonicalCells.get(`${item.group}|${header.key}`) || header.id : header.id).join(" "));
      return { document: doc, sources, paragraphCount: new Set(Array.from(paragraphs.values(), record => record.logicalKey)).size, pageFurnitureExcluded,
        headingCount: main.querySelectorAll("h1,h2,h3,h4,h5,h6").length,
        linkCount: main.querySelectorAll("a[href]").length,
        unreadableLinks: main.querySelectorAll("a").length - main.querySelectorAll("a[href]").length,
        markerCount: Array.from(units.values()).reduce((total, unit) => total + unit.markerCount, 0),
        capture: { ...capture, observedParagraphs: observed, uniqueParagraphs: new Set(Array.from(paragraphs.values(), record => record.logicalKey)).size, continuedParagraphs: Array.from(groups.values()).filter(group => group.length > 1).length, reconstructedTables: tables.size, structureUnverified: separateGroups.length > 0, separateGroups, duplicateUnitsRemoved: duplicateUnits,
          unidentifiedElements: anonymousViews ? { coverage: "first-view-only", retained: anonymousRetained } : null } };
    };
    return { add, finish };
  }

  async function collectDocument({ timeoutMs = 120000, maxSteps = 400, settleMs = 200, intervalMs = 80, stableSamples = 2, stepFraction = .85 } = {}) {
    const scroller = documentScroller();
    if (!scroller) {
      const extracted = extractWordContent(document, { currentViewOnly: true });
      if (extracted) extracted.capture = { mode: "current-view", reason: "No document scroll area was found.", positions: 1,
        conflict: extracted.fallbackParagraphs.preferredGroups || extracted.fallbackParagraphs.omittedGroups ? { kind: "same-view" } : null,
        fallbackParagraphs: extracted.fallbackParagraphs };
      return extracted;
    }
    const accumulator = createCaptureAccumulator(scroller), started = Date.now();
    const originalTop = scroller.scrollTop, originalLeft = scroller.scrollLeft;
    const initialWordCount = wordCountInWord();
    let pausedMs = 0, hiddenAt = pageHidden() ? Date.now() : null, visibilityEpoch = 0;
    const trackVisibility = () => {
      if (pageHidden() && hiddenAt === null) { hiddenAt = Date.now();visibilityEpoch++; }
      else if (!pageHidden() && hiddenAt !== null) { pausedMs += Date.now() - hiddenAt;hiddenAt = null; }
    };
    const activeElapsed = () => Date.now() - started - pausedMs - (hiddenAt === null ? 0 : Date.now() - hiddenAt);
    document.addEventListener?.("visibilitychange", trackVisibility);
    let interrupted = false, positions = 0, reachedEnd = false, fallbackReason = "", conflict = null;
    const retries = [];
    const stop = () => { interrupted = true; };
    const events = ["beforeinput", "input", "paste", "cut", "compositionstart", "pointerdown", "wheel", "touchstart"];
    events.forEach(name => global.addEventListener(name, stop, true));
    const keydown = event => { if (captureKeydown(event)) stop(); };
    global.addEventListener("keydown", keydown, true);
    const check = () => {
      if (activeCapture?.cancelled) {
        const error = new Error("Word scan cancelled. Start a new scan when you are ready.");
        error.code = "WORD_SCAN_CANCELLED";
        throw error;
      }
      if (interrupted) throw new Error("The Word scan stopped because the document was used while it was being read. Leave it idle during the scan and try again.");
      if (!scroller.isConnected) throw new Error("Word replaced its document view during the scan. Try again after the document finishes loading.");
      if (activeElapsed() >= timeoutMs) throw new Error("The Word scan reached its time limit before reading to the end. This document cannot be reviewed reliably across browser views yet.");
      const count = wordCountInWord();
      if (initialWordCount !== null && count !== null && count !== initialWordCount) throw new Error("Word's document count changed during the scan. Leave the document idle and try again.");
    };
    try {
      let requestedTop = 0;scroller.scrollTop = requestedTop;
      for (let step = 0; step < maxSteps; step++) {
        await waitUntilVisible(check);check();
        if (Math.abs(scroller.scrollTop - requestedTop) > 2) scroller.scrollTop = requestedTop;
        const epoch = visibilityEpoch;
        await new Promise(resolve => global.setTimeout(resolve, settleMs));
        if (pageHidden() || epoch !== visibilityEpoch) { step--;continue; }
        const ready = await waitForContent({ timeoutMs: Math.min(2500, Math.max(1, timeoutMs - activeElapsed())), intervalMs, stableSamples });
        if (ready.hidden || epoch !== visibilityEpoch) { step--;continue; }
        check();
        if (!ready.ready) throw new Error("Word's text did not settle while reading this view. Leave the document idle and try again.");
        let extracted = extractWordContent();
        if (!extracted) throw new Error("Word did not expose readable text in one of its views. This scan could not finish.");
        try { accumulator.add(extracted); }
        catch (error) {
          // Retry a rendering/structure disagreement once per scan. The failed
          // view is atomic, so none of its paragraphs entered the accumulator.
          // Keep real text, heading and destination conflicts explicit.
          if (error.code !== "WORD_CAPTURE_CONFLICT" || !["structure", "table-row"].includes(error.details?.kind) || retries.length) throw error;
          const retry = { kind: error.details.kind, atPercent: activeCapture?.percent || 0, conflict: error.details, recovered: false };
          retries.push(retry);
          if (activeCapture) activeCapture.phase = "retrying";
          let stable;
          do {
            await waitUntilVisible(check);check();
            if (Math.abs(scroller.scrollTop - requestedTop) > 2) scroller.scrollTop = requestedTop;
            const retryEpoch = visibilityEpoch;
            await new Promise(resolve => global.setTimeout(resolve, Math.max(500, settleMs)));
            if (pageHidden() || retryEpoch !== visibilityEpoch) continue;
            stable = await waitForContent({ timeoutMs: Math.min(2500, Math.max(1, timeoutMs - activeElapsed())), intervalMs, stableSamples: Math.max(2, stableSamples) });
            if (stable.hidden || retryEpoch !== visibilityEpoch) stable = null;
          } while (!stable);
          check();
          if (!stable.ready) throw error;
          extracted = extractWordContent();
          if (!extracted) throw error;
          accumulator.add(extracted);
          retry.recovered = true;
        }
        positions++;
        const bottom = Math.max(0, scroller.scrollHeight - scroller.clientHeight), top = scroller.scrollTop;
        if (activeCapture) Object.assign(activeCapture, { phase: "reading", views: positions, percent: bottom ? Math.min(99, Math.round(top / bottom * 100)) : 99 });
        if (top >= bottom - 2) {
          // Collect the end twice: Word can extend its scroll area lazily.
          if (reachedEnd) {
            const collected = accumulator.finish({ mode: "scroll-pass", positions, reachedEnd: true, collectionMs: activeElapsed(), pausedMs, elapsedMs: Date.now() - started, retries });
            // The current viewport is sampled again after restoration below.
            return collected;
          }
          reachedEnd = true;
        } else {
          reachedEnd = false;
          const next = Math.min(bottom, top + Math.max(40, scroller.clientHeight * Math.min(.9, Math.max(.5, stepFraction))));
          requestedTop = next;scroller.scrollTop = requestedTop;
          if (scroller.scrollTop <= top + 1) throw new Error("Word's document view could not be scrolled. This scan could not finish.");
        }
      }
      throw new Error("The Word scan reached its view limit before reading to the end. This document cannot be reviewed reliably across browser views yet.");
    } catch (error) {
      if (!["WORD_CAPTURE_UNAVAILABLE", "WORD_CAPTURE_CONFLICT"].includes(error.code)) throw error;
      fallbackReason = error.message;
      conflict = error.details || null;
    } finally {
      events.forEach(name => global.removeEventListener(name, stop, true));
      global.removeEventListener("keydown", keydown, true);
      document.removeEventListener?.("visibilitychange", trackVisibility);
      // A user's deliberate interaction wins; do not pull their viewport back.
      if (!interrupted && scroller.isConnected) {
        scroller.scrollTop = originalTop;
        scroller.scrollLeft = originalLeft;
        if (!pageHidden()) await new Promise(resolve => global.setTimeout(resolve, settleMs));
      }
    }
    await waitUntilVisible(() => { if (activeCapture?.cancelled) { const error = new Error("Word scan cancelled.");error.code = "WORD_SCAN_CANCELLED";throw error; } });
    // Unsupported identities should reduce coverage, not disable the existing
    // current-view reader. Extract only after restoring the original viewport.
    const extracted = extractWordContent(document, { currentViewOnly: true });
    if (extracted) extracted.capture = { mode: "current-view", reason: fallbackReason, conflict, positions: 1, retries, fallbackParagraphs: extracted.fallbackParagraphs };
    return extracted;
  }

  async function scanWordDocument(options = {}, captureOptions = {}) {
    if (captureRunning) return { error: "A Word scan is already running. Wait for it to finish." };
    captureRunning = true;
    activeCapture = { phase: "starting", cancelled: false, views: 0, percent: 0, startedAt: Date.now() };
    try {
      lastCapture = null;
      let ready;
      do {
        await waitUntilVisible(() => { if (activeCapture?.cancelled) { const error = new Error("Word scan cancelled.");error.code = "WORD_SCAN_CANCELLED";throw error; } });
        ready = await waitForContent({ intervalMs: 80, stableSamples: 2 });
      } while (ready.hidden);
      if (ready.cancelled) return { error: "Word scan cancelled. Start a new scan when you are ready.", cancelled: true };
      if (!ready.ready) return { error: "Word is still loading or changing. Wait a moment, then select Check page again." };
      const extracted = await collectDocument(captureOptions);
      if (!extracted) {
        const selection = currentViewParagraphs(contentParagraphs(document));
        if (selection.omittedGroups) {
          const reason = "Word is exposing conflicting copies of all the available text. The checker cannot produce a consistent review of this view.";
          lastCapture = { mode: "unavailable", reason, conflict: { kind: "same-view" }, fallbackParagraphs: { preferredGroups: selection.preferredGroups, omittedGroups: selection.omittedGroups } };
          return { error: reason };
        }
      }
      if (extracted) {
        extracted.signature = currentSignature();
        if (extracted.sources[0]?.original?.isConnected) extracted.sources[0].signature = sourceSignature(extracted.sources[0].original);
      }
      const report = scanWordContent(options, extracted);
      lastCapture = extracted ? { ...extracted.capture, pageFurnitureExcluded: Boolean(extracted.pageFurnitureExcluded), words: report.stats?.words ?? null,
        wordCountInWord: report.settings?.wordOnline?.wordCountInWord ?? null,
        headings: report.pageDetails?.headings?.length ?? null, links: report.pageDetails?.links?.length ?? null, counting: report.settings?.wordOnline?.counting || null } : null;
      return report;
    } catch (error) {
      lastCapture = { mode: "stopped", reason: String(error.message || error) };
      return { error: lastCapture.reason, cancelled: error.code === "WORD_SCAN_CANCELLED" };
    } finally { captureRunning = false; if (activeCapture) activeCapture.phase = activeCapture.cancelled ? "cancelled" : "done"; }
  }

  function snapshotSource(selector) {
    const match = /^bc-word:([a-z0-9-]+):(\d+)$/.exec(String(selector || ""));
    return match ? snapshots.get(match[1])?.sources[Number(match[2])] || null : null;
  }

  function refreshedLocation(item, target, paragraph) {
    const marker = paragraph && markerFor(paragraph);
    const skipElements = new Set(marker?.element ? [marker.element] : []), prefixes = new Map(marker?.node ? [[marker.node, marker.length]] : []);
    return { ...item, original: target, signature: sourceSignature(target), skipElements, prefixes };
  }

  function sameFragmentLocation(item, paragraph) {
    if (item.tableCellIdentity && tableCellIdentity(paragraph?.closest("td,th,[role='cell'],[role='columnheader'],[role='rowheader']")) !== item.tableCellIdentity) return false;
    if (!item.continuedFragment) return true;
    if (!item.scroller?.isConnected || !item.fragmentLayout || !paragraph) return false;
    const current = paragraphLayout(paragraph, item.scroller), expected = item.fragmentLayout;
    return Math.abs(current.top - expected.top) <= 3 || current.top < expected.top + expected.height - 2 && expected.top < current.top + current.height - 2;
  }

  function reconnectSource(item, context = {}) {
    if (!item?.paragraphKey || !item.paragraphText) return null;
    const currentParagraph = item.original.closest(PARAGRAPHS) || item.original.closest(".ParagraphTrackItem");
    if (item.original.isConnected && currentParagraph && paragraphIdentity(currentParagraph) === item.paragraphKey && sameFragmentLocation(item, currentParagraph)) return null;
    const candidates = (context.paragraphs ||= contentParagraphs(document)).filter(paragraph => paragraphIdentity(paragraph) === item.paragraphKey && comparisonText(paragraphText(paragraph)) === comparisonText(item.paragraphText) &&
      paragraphMeaning(paragraph) === item.paragraphMeaning && sameFragmentLocation(item, paragraph));
    if (candidates.length !== 1) return null;
    const paragraph = candidates[0];
    // Reuse the exact leaf only if its semantics still match. Otherwise find a
    // unique matching descendant. Do not highlight a new link after an edit.
    const original = item.original === item.paragraph ? paragraph :
      Array.from(paragraph.querySelectorAll("*")).filter(node => logicalSource(node) === item.leafMeaning);
    const target = Array.isArray(original) ? original.length === 1 ? original[0] : null : original;
    if (!target) return null;
    return refreshedLocation(item, target, paragraph);
  }

  async function locateCollected(selectors, finding = null) {
    clearHighlights();
    const first = selectors.find(selector => snapshotSource(selector)?.paragraphKey) || selectors[0];
    const item = snapshotSource(first);
    if (first && !resolveSource(first) && item?.scroller?.isConnected && item.paragraphKey) {
      // Seek once to the section's start. Its other paragraphs need not all be
      // mounted at the same time; their boxes refresh as the user scrolls.
      item.scroller.scrollTop = item.scrollTop;
      const deadline = Date.now() + 1200;
      while (!withReadCache(() => { const context = {}; return selectors.some(selector => resolveSource(selector, context)); }) && Date.now() < deadline) {
        await new Promise(resolve => global.setTimeout(resolve, 40));
      }
    }
    return locate(selectors, finding);
  }

  function diagnostics() {
    const known = Array.from(document.querySelectorAll(PARAGRAPHS));
    const selected = contentParagraphs(document);
    const tracks = Array.from(document.querySelectorAll(".ParagraphTrackItem"));
    const samples = [...known, ...tracks.filter(track => !track.querySelector(PARAGRAPHS))];
    const otherRuns = Array.from(document.querySelectorAll(".NormalTextRun,.TextRun"))
      .filter(run => !run.querySelector(".NormalTextRun") && normalize(run.textContent) && !isPageFurniture(run.closest(PARAGRAPHS) || run) && !selected.some(paragraph => paragraph.contains(run)));
    const extracted = extractWordContent();
    const scroller = documentScroller();
    const describe = element => {
      const attributes = {};
      for (const name of ["class", "role", "aria-level", "aria-hidden", "aria-roledescription", "data-story-type", "data-part-type", "data-style-name", "data-style", "data-paragraph-style", "data-para-style", "data-ccp-props", "data-ccp-parastyle", "data-ccp-charstyle", "data-paragraph-properties", "data-para-props"]) {
        const value = element.getAttribute(name);
        if (value !== null) attributes[name] = value.replace(/https?:\/\/\S+/gi, "[web address]").slice(0, 400);
      }
      const style = styleOf(element);
      return { tag: element.tagName, attributes,
        otherAttributeNames: element.getAttributeNames().filter(name => !Object.hasOwn(attributes, name) && !/^on/i.test(name)),
        font: style.fontFamily || "", fontSize: style.fontSize || "", textIndent: style.textIndent || "", display: style.display || "", visibility: style.visibility || "" };
    };
    const identityCounts = new Map();
    for (const paragraph of known) { const key = paragraphIdentity(paragraph);if (key) identityCounts.set(key, (identityCounts.get(key) || 0) + 1); }
    const storyContext = paragraph => {
      if ((identityCounts.get(paragraphIdentity(paragraph)) || 0) < 2) return undefined;
      const ancestors = [];
      for (let node = paragraph.parentElement, depth = 0; node && depth < 7; node = node.parentElement, depth++) ancestors.push(describe(node));
      return ancestors;
    };
    return {
      version: VERSION, editorHost: document.location.hostname,
      summary: { wordCountInWord: wordCountInWord(), paragraphCandidates: known.length, paragraphsRead: selected.length,
        paragraphTrackItems: tracks.length, otherTextRunCount: otherRuns.length,
        lastScanCapture: lastCapture,
        pageFurnitureParagraphsExcluded: known.filter(isPageFurniture).length,
        scrollArea: scroller ? { top: scroller.scrollTop, height: scroller.clientHeight, fullHeight: scroller.scrollHeight } : null,
        standardTextParagraphs: document.querySelectorAll(".ParagraphTextContent").length,
        alternateWordParagraphs: document.querySelectorAll("p.Paragraph[paraid][paraeid]").length,
        commentHighlightedParagraphs: selected.filter(paragraph => paragraph.querySelector(".CommentStart,.CommentHighlightRest,.CommentHighlightPipeRest")).length,
        recoveredTrackParagraphs: selected.filter(item => item.matches(".ParagraphTrackItem")).length,
        tracksWithoutParagraphMarkup: tracks.filter(track => !track.querySelector(PARAGRAPHS)).length,
        emptyTextTracks: tracks.filter(track => !/[\p{L}\p{N}]/u.test(track.textContent)).length,
        canvasElements: document.querySelectorAll("canvas").length,
        paragraphStyleValues: Array.from(new Set(Array.from(document.querySelectorAll("[data-ccp-parastyle]")).map(item => normalize(item.getAttribute("data-ccp-parastyle")).slice(0, 80)))).slice(0, 50),
        headingsRead: extracted?.headingCount || 0, linkDestinationsRead: extracted?.linkCount || 0,
        unreadableLinks: extracted?.unreadableLinks || 0, listMarkersRemoved: extracted?.markerCount || 0 },
      // Raw paragraph identifiers remain private; hashed identities help detect duplicate renders.
      // Deliberately omit document URLs, IDs, href values, event handlers and HTML.
      // Short document excerpts let an editor identify a missing heading or link.
      otherTextRuns: otherRuns.slice(0, 20).map(run => ({ sample: normalize(run.textContent).replace(/https?:\/\/\S+/gi, "[web address]").slice(0, 60), element: describe(run), parents: [run.parentElement, run.parentElement?.parentElement].filter(Boolean).map(describe) })),
      paragraphs: samples.slice(0, 200).map(paragraph => ({
        paragraphIdentity: paragraphIdentity(paragraph) ? hash(paragraphIdentity(paragraph)) : "",
        textIdentity: hash(paragraphText(paragraph)),
        rectangle: (() => { const rect = paragraph.getBoundingClientRect(); return { top: Math.round(rect.top), left: Math.round(rect.left), width: Math.round(rect.width), height: Math.round(rect.height) }; })(),
        canvasCount: paragraph.querySelectorAll("canvas").length,
        sample: normalize(paragraph.textContent).replace(/https?:\/\/\S+/gi, "[web address]").slice(0, 60), included: selected.includes(paragraph),
        element: describe(paragraph),
        storyContext: storyContext(paragraph),
        parents: [paragraph.parentElement, paragraph.parentElement?.parentElement].filter(Boolean).map(describe),
        children: Array.from(paragraph.querySelectorAll("span,a,[role='heading'],[role='link']")).slice(0, 8).map(describe)
      }))
    };
  }

  function scanWordContent(options = {}, extracted = extractWordContent()) {
    if (!extracted) return { error: "Word has not exposed readable document paragraphs. Wait for the document to load, or switch to editing view, and try again." };
    const identities = (extracted.paragraphs || []).map(paragraphIdentity).filter(Boolean);
    if (new Set(identities).size !== identities.length) return { error: "Word exposed conflicting paragraph copies in this view. Its browser content could not be reviewed consistently." };
    const checker = global.BCWebStyleGuideChecker;
    if (!checker?.scanPage) return { error: "Style checker is not loaded." };
    if (!/^https?:\/\//i.test(options.pageUrlOverride || "")) return { error: "The Word document address is missing. Start the scan again from its browser tab." };
    const scanId = `${Date.now().toString(36)}-${++sequence}`;
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;pointer-events:none;";
    document.documentElement.appendChild(frame);
    try {
      const scanDoc = frame.contentDocument;
      if (!scanDoc) return { error: "Could not create the scan document." };
      scanDoc.documentElement.lang = extracted.document.documentElement.lang;
      // The browser tab title is a filename/interface label, not authored prose.
      scanDoc.title = "";
      scanDoc.body.appendChild(scanDoc.importNode(extracted.document.querySelector("main"), true));
      const wantedSection = options.sectionSelector;
      let sectionSelector = "";
      if (wantedSection) {
        // Section choices come from the same adapter, never from SharePoint UI.
        const source = snapshotSource(wantedSection);
        const index = source && extracted.sources.findIndex((item, index) =>
          (item.original === source.original || item.paragraphKey && item.paragraphKey === source.paragraphKey && item.paragraphMeaning === source.paragraphMeaning) &&
          /^H[1-6]$/.test(scanDoc.getElementById(`bc-word-source-${index}`)?.tagName || ""));
        if (!source || index < 0 || !/^H[1-6]$/.test(scanDoc.getElementById(`bc-word-source-${index}`)?.tagName || "")) {
          if (extracted.capture?.conflict) return { error: "Word's views could not be combined, and the selected section is outside the current view. Choose Check page to review the available text." };
          return { error: "The selected Word section changed. Choose the section again." };
        }
        sectionSelector = `#bc-word-source-${index}`;
      }
      const report = checker.scanPage(scanDoc, {
        ...options, scope: "content", profile: "standard", canControlColour: false,
        contentRootSelector: "main", sectionSelector, exclusions: [], reviewStateCandidates: []
      });
      snapshots.set(scanId, { sources: extracted.sources, signature: extracted.signature });
      while (snapshots.size > 4) snapshots.delete(snapshots.keys().next().value);
      const sourceTokens = index => extracted.sources[index]?.fragmentSources
        ? extracted.sources[index].fragmentSources.flatMap(sourceTokens) : [`bc-word:${scanId}:${index}`];
      const mapSelectors = selector => {
        if (!selector) return [];
        let element;
        try { element = scanDoc.querySelector(selector); } catch (_) { return []; }
        if (!element) return [];
        // Rebuilt list wrappers have no live Word element. Expand structural
        // targets to their real paragraphs, rather than inheriting main's ID.
        if (element.matches("main,ul,ol,li,table,blockquote,figure")) {
          const paragraphs = Array.from(element.querySelectorAll("h1,h2,h3,h4,h5,h6,p"));
          const mapped = [], seen = new Set();
          for (const paragraph of paragraphs) {
            const index = /^bc-word-source-(\d+)$/.exec(paragraph.id || "")?.[1];
            const source = index !== undefined && extracted.sources[Number(index)];
            if (source?.fragmentSources) {
              for (const token of sourceTokens(Number(index))) if (!seen.has(token)) { seen.add(token);mapped.push(token); }
              continue;
            }
            const identity = source?.fragmentIdentity || source?.paragraphKey || source?.paragraph;
            if (!source?.paragraph || source.original !== source.paragraph || seen.has(identity)) continue;
            seen.add(identity);
            mapped.push(...sourceTokens(Number(index)));
          }
          if (mapped.length) return mapped;
        }
        const sourceId = element?.closest("[id^='bc-word-source-']")?.id;
        const index = sourceId ? Number(sourceId.replace("bc-word-source-", "")) : -1;
        return index > 0 && extracted.sources[index] ? sourceTokens(index) : [];
      };
      const mapSelector = selector => mapSelectors(selector)[0] || "";
      const mapItem = item => {
        if (!item || typeof item !== "object") return;
        const originalGroup = Array.isArray(item.selectors) && item.selectors.length ? item.selectors : null;
        let primaryGroup = [], matchedFragment = false;
        if (typeof item.selector === "string") {
          // Core match indexes can be relative to a text run or a paragraph.
          // Anchor the evidence in the mapped source before trusting an offset.
          let element;
          try { element = scanDoc.querySelector(item.selector); } catch (_) {}
          const text = normalize(element?.textContent);
          const match = String(item.matchText || item.flaggedToken || "");
          let evidence = String(item.evidence || "");
          let index = item.evidenceMatchIndex;
          if (evidence.startsWith("…")) { evidence = evidence.slice(1); index -= 1; }
          if (evidence.endsWith("…")) evidence = evidence.slice(0, -1);
          const start = evidence ? text.indexOf(evidence) : -1;
          if (match && Number.isInteger(index) && index >= 0 && start >= 0 && start === text.lastIndexOf(evidence) && text.slice(start + index, start + index + match.length) === match) {
            item.wordMatchIndex = start + index;
          }
          item.wordStableSelector = item.selector;
          primaryGroup = mapSelectors(item.selector);
          let sourceText = text;
          const groupId = element?.closest("[id^='bc-word-source-']")?.id;
          const groupSource = groupId && extracted.sources[Number(groupId.replace("bc-word-source-", ""))];
          if (groupSource?.fragmentOffsets && Number.isInteger(item.wordMatchIndex)) {
            const fragment = groupSource.fragmentOffsets.find(part => item.wordMatchIndex >= part.start && item.wordMatchIndex + match.length <= part.start + part.length);
            if (fragment) {
              item.wordMatchIndex -= fragment.start;
              primaryGroup = sourceTokens(fragment.sourceIndex);
              matchedFragment = true;
              sourceText = extracted.sources[fragment.sourceIndex].text;
              if (sourceText.slice(item.wordMatchIndex, item.wordMatchIndex + match.length) !== match) delete item.wordMatchIndex;
            }
          }
          item.selector = primaryGroup[0] || "";
          const source = snapshotSource(item.selector);
          if (!source || source.text !== sourceText) delete item.wordMatchIndex;
        }
        if (matchedFragment && originalGroup?.every(selector => selector === item.wordStableSelector)) item.selectors = primaryGroup;
        else if (originalGroup || primaryGroup.length > 1) item.selectors = Array.from(new Set(originalGroup ? originalGroup.flatMap(mapSelectors) : primaryGroup));
        else if (Array.isArray(item.selectors)) item.selectors = [];
        if (Array.isArray(item.diagnosticItems)) item.diagnosticItems.forEach(mapItem);
      };
      const calloutTables = Array.from(scanDoc.querySelectorAll("table")).filter(table => table.querySelectorAll("td,th").length === 1);
      report.issues = report.issues.filter(issue => {
        if (EXCLUDED_RULES.has(issue.ruleId)) return false;
        if (!["table-layout", "table-headers", "table-caption"].includes(issue.ruleId)) return true;
        let target; try { target = scanDoc.querySelector(issue.selector); } catch (_) {}
        return !calloutTables.some(table => table === target || table.contains(target));
      });
      if (!sectionSelector) addWordNavigationFindings(report, scanDoc, checker, options.pageUrlOverride);
      // The generic word total counts prose blocks. Word review totals include
      // headings and table cells once, and apply the selected section boundary.
      const counting = documentWordCounts(scanDoc, sectionSelector, checker.helpers?.words, extracted.sources);
      report.stats ||= {};
      report.stats.words = counting.capturedWords;
      report.stats.wordAnalysisUnits = counting.analysisWords;
      const retainedRules = new Set(report.issues.map(issue => issue.ruleId));
      for (const ruleId of ["table-layout", "table-headers", "table-caption"]) {
        if (!retainedRules.has(ruleId)) delete report.totals[ruleId];
        else report.totals[ruleId] = report.issues.filter(issue => issue.ruleId === ruleId).reduce((sum, issue) => sum + (issue.occurrenceCount || 1), 0);
      }
      report.issues.forEach(issue => {
        const review = WORD_REVIEW_RULES[issue.ruleId] || (issue.ruleId === "h1-count" && /No H1/.test(issue.evidence) ? ["Check the document heading styles", "Confirm that the draft has a main heading using the appropriate heading style in Word."] : null);
        if (review) {
          issue.severity = "review";
          issue.responsibility = "Editorial review";
          issue.title = review[0];
          issue.why = ["h1-count", "heading-skip"].includes(issue.ruleId) ? "The checker could not identify all the expected heading levels in Word."
            : issue.ruleId.startsWith("table-") ? "The checker could not tell whether this table has the right headers or caption in Word."
            : "The checker could not read this image's alt text settings from Word.";
          issue.suggestion = review[1];
        }
        if (issue.ruleId === "table-layout") {
          issue.title = "Check how this table will be published";
          issue.why = "Tables work best for rows and columns of related information.";
          issue.suggestion = "When publishing, use a data table for related information and a callout or alert component for a boxed message. You can keep a table as a callout placeholder in this Word draft.";
        }
        if (["main", "Page"].includes(issue.location)) issue.location = "Document content";
        mapItem(issue);
      });
      report.assets.forEach(mapItem);
      for (const key of ["headings", "links", "images"]) (report.pageDetails[key] || []).forEach(item => {
        mapItem(item);
        if (key === "headings" && Array.isArray(item.flags)) item.flags = item.flags.map(flag => /^Skipped /.test(flag) ? "Check heading levels" : flag);
        if (key === "images") {
          const source = snapshotSource(item.selector);
          item.src = source?.original.getAttribute("src") || "[Image source not exposed by Word]";
        }
      });
      for (const ruleId of EXCLUDED_RULES) delete report.totals[ruleId];
      report.severityCounts = { fix: 0, check: 0, review: 0 };
      report.issues.filter(issue => issue.automaticStatus === "open").forEach(issue => { report.severityCounts[issue.severity] += issue.occurrenceCount || 1; });
      report.findingLimits.truncatedRules = report.findingLimits.truncatedRules.filter(item => !EXCLUDED_RULES.has(item.ruleId));
      report.findingLimits.truncatedRules.forEach(item => { if (WORD_REVIEW_RULES[item.ruleId]) item.severity = "review"; });
      report.findingLimits.complete = report.findingLimits.truncatedRules.length === 0;
      report.page.title = options.wordTitle || report.page.title;
      report.page.instanceId = String(document.defaultView.performance.timeOrigin || "");
      report.page.wordSignature = extracted.signature;
      report.settings.sectionSelector = sectionSelector ? mapSelector(sectionSelector) : "";
      report.settings.rootSelector = "Word document content";
      report.settings.profileLabel = "Word in browser";
      report.settings.wordOnline = { scanId, paragraphCount: extracted.paragraphCount, coverage: "available-content", counting, pageFurnitureExcluded: Boolean(extracted.pageFurnitureExcluded), capture: extracted.capture || { mode: "current-view", positions: 1 }, wordCountInWord: wordCountInWord(), unreadableLinks: extracted.unreadableLinks, markerCount: extracted.markerCount };
      report.settings.unsupportedChecks = ["Published-page metadata and navigation", "Colour contrast", "Word bookmark destinations", "Saved excluded areas", "Complete-file coverage", "Word page headers and footers"];
      report.pageDetails.metadata = { unavailable: true, reason: "Published-page metadata is not checked in Word." };
      report.manualChecks = report.manualChecks.filter(item => !["Mobile use", "Colour contrast in other states", "Site-wide uniqueness"].includes(item.title));
      if (calloutTables.length) report.manualChecks.push({ id: "word-callout-publishing", title: "Callout boxes when publishing", question: "If this draft uses a one-cell table as a callout, use the website's callout or alert component when publishing.", sourceUrl: "https://www2.gov.bc.ca/gov/content/governments/services-for-government/service-experience-digital-delivery/web-content-development-guides/web-style-guide/writing-guide/formatting" });
      report.notes = wordCoverageText(report);
      return report;
    } finally { frame.remove(); }
  }

  function resolveSource(selector, context = {}) {
    const item = snapshotSource(selector);
    const paragraph = item?.original?.closest(PARAGRAPHS) || item?.original?.closest(".ParagraphTrackItem");
    const sameParagraph = !item?.paragraphKey || paragraph && paragraphIdentity(paragraph) === item.paragraphKey && paragraphMeaning(paragraph) === item.paragraphMeaning && sameFragmentLocation(item, paragraph);
    if (item?.original?.isConnected && item.original.ownerDocument === document && sameParagraph && exposed(item.original)) {
      if (item.paragraphKey && (item.original === item.paragraph || logicalSource(item.original) === item.leafMeaning)) return refreshedLocation(item, item.original, paragraph);
      if (sourceSignature(item.original) === item.signature) return item;
    }
    return reconnectSource(item, context);
  }

  function textRange(item, finding) {
    const match = String(finding?.matchText || finding?.flaggedToken || "");
    if (!match) return null;
    const walker = document.createTreeWalker(item.original, 4);
    const positions = [];
    let text = "", node;
    while ((node = walker.nextNode())) {
      if (!exposed(node.parentElement) || node.parentElement.closest("button,[role='button'],[role='tooltip'],script,style,noscript")) continue;
      let ignored = false;
      for (let current = node.parentElement; current; current = current.parentElement) if (item.skipElements?.has(current)) ignored = true;
      if (ignored) continue;
      for (let offset = item.prefixes?.get(node) || 0; offset < node.nodeValue.length; offset++) {
        const char = node.nodeValue[offset];
        if (/\s/.test(char)) {
          if (!text || text.endsWith(" ")) continue;
          text += " ";
        } else text += char;
        positions.push({ node, offset });
      }
    }
    text = text.trimEnd();
    let start = Number.isInteger(finding.sourceMatchIndex) && text.slice(finding.sourceMatchIndex, finding.sourceMatchIndex + match.length) === match ? finding.sourceMatchIndex : -1;
    if (start < 0 && text.indexOf(match) === text.lastIndexOf(match)) start = text.indexOf(match);
    if (start < 0 || !positions[start] || !positions[start + match.length - 1]) return null;
    const range = document.createRange();
    range.setStart(positions[start].node, positions[start].offset);
    const end = positions[start + match.length - 1];
    range.setEnd(end.node, end.offset + 1);
    return range;
  }

  function removeLayer(layer) { if (layer) layer.cleanup(); }
  function clearHighlights() { removeLayer(highlightLayer); highlightLayer = null; }
  function clearOverlays() { removeLayer(overlayLayer); overlayLayer = null; }

  function drawLayer(entries, type) {
    const host = document.createElement("div");
    host.setAttribute("data-bc-word-review-layer", type);
    host.setAttribute("aria-hidden", "true");
    host.setAttribute("contenteditable", "false");
    host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
    const shadow = host.attachShadow({ mode: "closed" });
    document.documentElement.appendChild(host);
    let pending = 0;
    const draw = () => withReadCache(() => {
      pending = 0;
      shadow.replaceChildren();
      // Stop at a bounded number of boxes even on very large documents.
      let count = 0;
      const context = {};
      for (const entry of entries) {
        const current = entry.selector ? resolveSource(entry.selector, context) : entry.item;
        if (!current?.original?.isConnected) continue;
        entry.item = current;
        if (entry.finding) entry.range = textRange(current, entry.finding);
        if (sourceSignature(entry.item.original) !== entry.item.signature) continue;
        const boxes = entry.range ? Array.from(entry.range.getClientRects()) : [entry.item.original.getBoundingClientRect()];
        for (const box of boxes) {
          if (box.width < 1 || box.height < 1 || box.bottom < 0 || box.top > global.innerHeight || box.right < 0 || box.left > global.innerWidth) continue;
          if (count++ >= 500) break;
          const mark = document.createElement("div");
          Object.assign(mark.style, { position: "fixed", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, boxSizing: "border-box", border: "3px solid #fcba19", background: type === "highlight" ? "rgba(252,186,25,.18)" : "transparent", pointerEvents: "none" });
          if (entry.label) {
            const label = document.createElement("span");
            label.textContent = entry.label;
            Object.assign(label.style, { position: "absolute", left: "0", top: "0", maxWidth: "min(70vw,600px)", color: "#fff", background: "#013366", padding: "2px 5px", font: "bold 12px/1.3 Arial,sans-serif", overflowWrap: "anywhere" });
            mark.appendChild(label);
          }
          shadow.appendChild(mark);
        }
      }
    });
    const schedule = () => { if (!pending) pending = global.requestAnimationFrame(draw); };
    global.addEventListener("scroll", schedule, true);
    global.addEventListener("resize", schedule);
    const observer = typeof MutationObserver === "function" ? new MutationObserver(schedule) : null;
    observer?.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    draw();
    return { cleanup() { if (pending) global.cancelAnimationFrame(pending); observer?.disconnect(); global.removeEventListener("scroll", schedule, true); global.removeEventListener("resize", schedule); host.remove(); } };
  }

  function locate(selectors, finding = null) {
    clearHighlights();
    const context = {};
    const targets = Array.from(new Set(selectors)).map(selector => ({ selector, item: resolveSource(selector, context) }));
    // Never outline the document viewport alongside its actual paragraphs.
    const available = targets.filter(entry => entry.item && !/:0$/.test(entry.selector));
    if (!available.length) return { status: "stale" };
    // Scrolling changes the view, never the editor selection or document contents.
    available[0].item.original.scrollIntoView({ behavior: "auto", block: "center", inline: "nearest" });
    const entries = targets.filter(entry => !/:0$/.test(entry.selector)).map(entry => ({ ...entry,
      finding: targets.length === 1 ? finding : null, range: targets.length === 1 && entry.item ? textRange(entry.item, finding) : null }));
    highlightLayer = drawLayer(entries, "highlight");
    return { status: "ok", exact: Boolean(entries[0]?.range), loaded: available.length, total: entries.length };
  }

  function showOverlay(mode, items) {
    clearOverlays();
    const entries = items.map(item => {
      const source = resolveSource(item.selector);
      if (!source) return null;
      const label = mode === "headings" ? `H${item.level}` : mode === "alts" ? (item.altState === "missing" ? "Alt text not exposed" : `Alt: ${item.alt || "[empty]"}`) : item.href;
      return { item: source, selector: item.selector, label };
    }).filter(Boolean);
    if (!entries.length) return { status: items.length ? "stale" : "empty" };
    overlayLayer = drawLayer(entries, "overlay");
    return { status: "ok", count: entries.length, skipped: items.length - entries.length };
  }

  function listSections() {
    const extracted = extractWordContent();
    if (!extracted) return { error: "No readable Word content is available." };
    const id = `${Date.now().toString(36)}-${++sequence}`;
    snapshots.set(id, { sources: extracted.sources, signature: extracted.signature });
    while (snapshots.size > 4) snapshots.delete(snapshots.keys().next().value);
    return Array.from(extracted.document.querySelectorAll("h2,h3,h4")).map(heading => ({ selector: `bc-word:${id}:${Number(heading.id.replace("bc-word-source-", ""))}`, level: heading.tagName, text: normalize(heading.textContent) || "[No heading text]" }));
  }

  global.BCWordOnlineAdapter = {
    version: VERSION, isWordOnlineEditor, extractWordContent, scanWordContent, scanWordDocument,
    getScanProgress: () => activeCapture ? { ...activeCapture, running: captureRunning } : { running: false },
    cancelScan: () => { if (captureRunning && activeCapture) { activeCapture.cancelled = true;visibilityWake?.(); } return { cancelled: Boolean(activeCapture?.cancelled) }; },
    locate, locateCollected, clearHighlights, clearOverlays, showOverlay, listSections, waitForContent, diagnostics,
    getState: () => ({ instanceId: String(document.defaultView.performance.timeOrigin || ""), signature: currentSignature() }),
    // Pure helpers support fixtures without a signed-in Office session.
    helpers: { headingLevel, currentSignature, sourceSignature, textRange, markerFor, countDocumentWords, documentWordCounts, wordCoverageText, wordCountInWord, paragraphIdentity, paragraphText, documentScroller, createCaptureAccumulator, collectDocument, comparisonText, paragraphLinks, captureKeydown }
  };
})(globalThis);
