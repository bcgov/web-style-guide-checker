"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname,"..");
const strict = process.env.REQUIRE_BROWSER_TESTS === "1";
let chromium;
try { ({chromium}=require("playwright")); }
catch(error) { if(strict) throw error; console.log("Word browser tests skipped: Playwright is not installed."); process.exit(0); }
(async()=>{
  const launchOptions={headless:true};
  if(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) launchOptions.executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const browser=await chromium.launch(launchOptions);
  try {
    const page=await browser.newPage();
    const html=fs.readFileSync(path.join(__dirname,"fixtures","word-editor.html"),"utf8");
    await page.route("https://cac-word-edit.officeapps.live.com/**",route=>route.fulfill({contentType:"text/html",body:html}));
    await page.goto("https://cac-word-edit.officeapps.live.com/editor");
    for(const file of ["review-exclusions.js","checker-core.js","word-online-adapter.js"]) await page.addScriptTag({path:path.join(root,file)});
    const result=await page.evaluate(()=>{
      const before=document.querySelector("[role='document']").outerHTML;
      const adapter=BCWordOnlineAdapter;
      const settings={pageUrlOverride:"https://bcgov-my.sharepoint.com/:w:/r/document-one.docx",wordTitle:"Draft guidance"};
      const report=adapter.scanWordContent(settings);
      const plain=report.issues.find(issue=>issue.ruleId==="complex-phrase"&&issue.evidence.includes("Please"));
      const located=adapter.locate([plain.selector],{matchText:plain.matchText,sourceMatchIndex:plain.wordMatchIndex});
      const during=document.querySelector("[role='document']").outerHTML;
      adapter.clearHighlights();
      const overlay=adapter.showOverlay("headings",report.pageDetails.headings);
      adapter.clearOverlays();
      const sections=adapter.listSections();
      const sectionReport=adapter.scanWordContent({...settings,sectionSelector:sections[0].selector});
      const next=adapter.scanWordContent({...settings,pageUrlOverride:"https://bcgov-my.sharepoint.com/:w:/r/document-two.docx"});
      const nextPlain=next.issues.find(issue=>issue.ruleId==="complex-phrase"&&issue.evidence.includes("Please"));
      document.querySelector("#plain").textContent="An edited paragraph.";
      const stale=adapter.locate([plain.selector]);
      return {report,located,overlay,sectionReport,stale,unchanged:before===during,afterClearLayers:document.querySelectorAll("[data-bc-word-review-layer]").length,differentFingerprint:plain.fingerprint!==nextPlain.fingerprint};
    });
    assert.equal(result.report.error,undefined);
    assert.equal(result.report.page.url,"https://bcgov-my.sharepoint.com/:w:/r/document-one.docx");
    assert.ok(result.report.stats.words>20);
    assert.equal(result.report.pageDetails.counts.lists,1);
    assert.equal(result.report.pageDetails.counts.tables,1);
    assert.equal(result.report.pageDetails.images.length,1);
    assert.equal(result.report.pageDetails.links.length,1);
    // Published-page-only checks should not run in Word.
    for (const rule of ["meta-description", "broken-image", "contrast", "contrast-unverified"]) {
      assert.equal(result.report.issues.some(issue => issue.ruleId === rule), false, rule);
    }

    // Word drafts can receive On this page guidance.
    assert.equal(
      result.report.issues.some(issue => issue.ruleId === "on-this-page-missing"),
      true,
      "Expected On this page guidance for this Word document"
    );
    assert.equal(result.located.status,"ok");assert.equal(result.located.exact,true);
    assert.equal(result.unchanged,true);assert.equal(result.overlay.status,"ok");assert.equal(result.afterClearLayers,0);
    assert.ok(result.sectionReport.settings.sectionSelector.startsWith("bc-word:"));assert.equal(result.sectionReport.settings.sectionLabel,"Before you apply");
    assert.equal(result.stale.status,"stale");assert.equal(result.differentFingerprint,true);

    // A real scrolling DOM fixture replaces its text layer as each view loads.
    const captured = await page.evaluate(async () => {
      document.body.replaceChildren();
      const host = document.createElement("div");
      host.setAttribute("role", "document");
      host.style.cssText = "height:200px;width:650px;overflow-y:auto;position:relative";
      const space = document.createElement("div");
      space.style.cssText = "height:1200px;position:relative";
      host.appendChild(space);document.body.appendChild(host);
      const render = () => {
        space.replaceChildren();
        const first = Math.max(0, Math.floor(host.scrollTop / 100) - 1);
        const end = Math.min(12, Math.ceil((host.scrollTop + 200) / 100) + 1);
        for (let index = first; index < end; index++) {
          const p = document.createElement("p");
          p.className = index % 2 ? "Paragraph" : "ParagraphTextContent";
          p.setAttribute("paraid", `logical-${index}`);p.setAttribute("paraeid", `instance-${index}`);
          p.style.cssText = `position:absolute;top:${index * 100}px;margin:0`;
          p.textContent = `Paragraph ${index} contains useful text.`;
          if (index === 0 || index === 5) {p.setAttribute("role", "heading");p.setAttribute("aria-level", index === 0 ? "1" : "2");}
          space.appendChild(p);
        }
        const image = document.createElement("img");
        image.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
        image.alt = "A sample image";
        image.style.cssText = "position:absolute;top:20px;width:20px;height:20px";
        space.appendChild(image);
      };
      host.addEventListener("scroll", render);host.scrollTop = 400;render();
      const settings = {pageUrlOverride:"https://bcgov.sharepoint.com/:w:/r/virtual.docx",wordTitle:"Virtual draft"};
      const report = await BCWordOnlineAdapter.scanWordDocument(settings);
      const start = host.scrollTop;
      const title = report.pageDetails?.headings.find(h => h.level === 1);
      const located = title && await BCWordOnlineAdapter.locateCollected([title.selector]);
      BCWordOnlineAdapter.clearHighlights();
      return {report,start,located};
    });
    assert.equal(captured.report.error,undefined);
    assert.equal(captured.report.settings.wordOnline.paragraphCount,12);
    assert.equal(captured.report.stats.words,60);
    assert.equal(captured.report.pageDetails.headings.length,2);
    assert.equal(captured.report.settings.wordOnline.capture.reachedEnd,true);
    assert.equal(captured.report.pageDetails.images.length,1);
    assert.equal(captured.report.settings.wordOnline.capture.unidentifiedElements.retained,1);
    assert.equal(captured.start,400);
    assert.equal(captured.located.status,"ok");

    const split = await page.evaluate(async () => {
      document.body.replaceChildren();
      const host = document.createElement("div");host.setAttribute("role", "document");
      host.style.cssText = "height:200px;width:650px;overflow-y:auto;position:relative";
      const space = document.createElement("div");space.style.cssText = "height:1000px;position:relative";
      host.appendChild(space);document.body.appendChild(host);
      const prefix = "a ".repeat(274) + "end", tail = "utilize " + "b ".repeat(100) + "next";
      const render = () => {
        space.replaceChildren();
        const continuation = host.scrollTop >= 400, paragraph = document.createElement("p");
        paragraph.className = "ParagraphTextContent";paragraph.setAttribute("paraid", "continued");paragraph.setAttribute("paraeid", "instance");
        paragraph.style.cssText = `position:absolute;top:${continuation ? 700 : 0}px;height:150px;width:600px;margin:0`;
        paragraph.textContent = continuation ? tail : prefix;space.appendChild(paragraph);
        const footer = document.createElement("p"), run = document.createElement("span");
        footer.className = "Paragraph";footer.setAttribute("paraid", "footer");footer.setAttribute("paraeid", "footer-instance");
        run.setAttribute("data-ccp-parastyle", "footer");run.textContent = `Content strategy ${Math.floor(host.scrollTop / 200) + 2} | Page`;
        footer.appendChild(run);space.appendChild(footer);
      };
      host.addEventListener("scroll", render);host.scrollTop = 400;render();
      const report = await BCWordOnlineAdapter.scanWordDocument({pageUrlOverride:"https://bcgov.sharepoint.com/:w:/r/continued.docx",wordTitle:"Continued draft"});
      const finding = report.issues?.find(item => item.ruleId === "complex-phrase" && item.matchText === "utilize");
      const located = finding && await BCWordOnlineAdapter.locateCollected([finding.selector], {matchText:finding.matchText,sourceMatchIndex:finding.wordMatchIndex});
      BCWordOnlineAdapter.clearHighlights();
      return {report,finding,located};
    });
    assert.equal(split.report.error,undefined);
    assert.equal(split.report.settings.wordOnline.capture.mode,"scroll-pass");
    assert.equal(split.report.settings.wordOnline.capture.continuedParagraphs,1);
    assert.equal(split.report.settings.wordOnline.paragraphCount,1);
    assert.equal(split.report.settings.wordOnline.pageFurnitureExcluded,true);
    assert.equal(split.report.stats.words,377);
    assert.ok(split.finding);assert.equal(split.finding.wordMatchIndex,0);
    assert.equal(split.located.status,"ok");assert.equal(split.located.exact,true);

    console.log("Word browser fixture tests passed with the real rule engine.");
  } finally {await browser.close();}
})().catch(error=>{
  if(!strict && /Executable doesn't exist/i.test(String(error?.message))) { console.log("Word browser tests skipped: Playwright Chromium is not installed."); return; }
  console.error(error);process.exitCode=1;
});
