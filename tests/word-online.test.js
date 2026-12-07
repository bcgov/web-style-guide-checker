"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { Document, element: el, serialize } = require("./fixtures/word-dom");
const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "word-online-adapter.js"), "utf8");
const panel = fs.readFileSync(path.join(root, "sidepanel.js"), "utf8");
function shipped(name) {
  const start = new RegExp(`^(?:async )?function ${name}\\(`,"m").exec(panel);
  assert.ok(start, name);
  const tail = panel.slice(start.index + start[0].length);
  const next = /\n(?:async )?function \w+\(/.exec(tail);
  return panel.slice(start.index, start.index + start[0].length + next.index);
}
function fixture() {
  const doc = new Document();
  const p = (text, attrs={}) => el(doc,"p",{class:"ParagraphTextContent",...attrs},text);
  const title=p("Draft guidance",{role:"heading","aria-level":"1",lang:"en-CA"});
  const para=p("Please utilize this form and utilize it again.");
  const heading=p("How to apply",{role:"heading","aria-level":"2"});
  const list=el(doc,"ol",{start:"2"},el(doc,"li",{},p("First step")),el(doc,"li",{},p("Next step")));
  const table=el(doc,"table",{},el(doc,"caption",{},"Processing times"),el(doc,"tr",{},el(doc,"th",{scope:"col"},p("Task")),el(doc,"td",{},p("Apply"))));
  const link=el(doc,"a",{href:"https://example.com/form.pdf"},"Application form");
  const linked=p("");linked.appendChild(link);
  const image=el(doc,"img",{src:"https://example.com/diagram.png",alt:"A process diagram"});
  const area=el(doc,"div",{role:"document"},title,para,heading,list,table,linked,image);
  doc.body.appendChild(el(doc,"div",{role:"toolbar"},el(doc,"p",{},"Ribbon text must not be scanned")));
  doc.body.appendChild(area);
  const events = new Set();
  const context=vm.createContext({document:doc,URL,Date,Map,Set,Number,String,Array,Math,innerHeight:900,innerWidth:1200,
    setTimeout,requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},addEventListener:n=>events.add(n),removeEventListener:n=>events.delete(n)});
  vm.runInContext(source,context);
  let scanOptions, scannedDoc;
  context.BCWebStyleGuideChecker={createExternalFinding:(ruleId,url,data)=>({ruleId,severity:"review",automaticStatus:"open",occurrenceCount:1,...data}),scanPage:(scanDoc,options)=>{
    scanOptions=options;scannedDoc=scanDoc;
    const copied=(scanDoc.querySelectorAll("p").find(p=>p.textContent.includes("utilize")) || scanDoc.querySelector("p"));
    const selector=`#${copied.id}`;
    const headings=scanDoc.querySelectorAll("h1,h2,h3,h4,h5,h6").map(h=>({selector:`#${h.id}`,level:Number(h.tagName.slice(1)),text:h.textContent}));
    const links=scanDoc.querySelectorAll("a[href]").map(a=>({selector:`#${a.id}`,href:a.getAttribute("href"),text:a.textContent}));
    const images=scanDoc.querySelectorAll("img").map(img=>({selector:`#${img.id}`,src:img.src,alt:img.alt,altState:"provided"}));
    const issues=[{ruleId:"complex-phrase",selector,severity:"check",automaticStatus:"open",occurrenceCount:1,matchText:"utilize",matchIndex:12,evidence:copied.textContent,evidenceMatchIndex:copied.textContent.indexOf("utilize"),fingerprint:`${options.pageUrlOverride}|${selector}|utilize`,selectors:[selector],diagnosticItems:[{selector}]} ,{ruleId:"contrast",selector,severity:"check",automaticStatus:"open"},{ruleId:"meta-description",selector,severity:"check",automaticStatus:"open"}];
    return {page:{url:options.pageUrlOverride,instanceId:"temporary"},settings:{sectionSelector:options.sectionSelector},issues,assets:links.map(x=>({...x})),totals:{"complex-phrase":1,contrast:1,"meta-description":1},severityCounts:{check:3,fix:0,review:0},findingLimits:{perRule:500,complete:false,truncatedRules:[{ruleId:"contrast"}]},pageDetails:{headings,links,images,metadata:{},counts:{lists:scanDoc.querySelectorAll("ul,ol").length,tables:scanDoc.querySelectorAll("table").length}},manualChecks:[{title:"Mobile use"},{title:"Purpose and audience"}]};
  }};
  return {doc,context,adapter:context.BCWordOnlineAdapter,title,para,heading,area,list,table,image,events,get scanOptions(){return scanOptions;},get scannedDoc(){return scannedDoc;}};
}
const options={pageUrlOverride:"https://bcgov-my.sharepoint.com/:w:/r/test.docx",wordTitle:"Draft guidance"};
test("Extracts document structures, language and images outside paragraphs without ribbon text",()=>{
  const f=fixture(); const extracted=f.adapter.extractWordContent(); const doc=extracted.document;
  assert.equal(doc.querySelectorAll("h1").length,1);assert.equal(doc.querySelector("h1").lang,"en-CA");
  assert.equal(doc.querySelectorAll("ol").length,1);assert.equal(doc.querySelector("ol").getAttribute("start"),"2");
  assert.equal(doc.querySelectorAll("table").length,1);assert.equal(doc.querySelector("th").getAttribute("scope"),"col");
  assert.equal(doc.querySelector("caption").textContent,"Processing times");assert.equal(doc.querySelectorAll("img").length,1);
  assert.doesNotMatch(doc.body.textContent,/Ribbon/);assert.match(doc.querySelector("img").src,/^data:/);
});
test("Sanitizes active content, event handlers and script links without mutating the source",()=>{
  const f=fixture();const unsafe=el(f.doc,"span",{onclick:"alert(1)"},el(f.doc,"script",{},"bad script"),el(f.doc,"a",{href:"javascript:alert(1)"},"bad link"));f.para.appendChild(unsafe);
  const before=serialize(f.doc.body);const extracted=f.adapter.extractWordContent();
  assert.equal(extracted.document.querySelectorAll("script,[onclick],a[href='javascript:alert(1)']").length,0);
  assert.deepEqual(serialize(f.doc.body),before);
});
test("Recognizes semantic heading wrappers and skips hidden duplicate content",()=>{
  const f=fixture();f.heading.attrs={class:"ParagraphTextContent"};
  const wrapper=el(f.doc,"div",{role:"heading","aria-level":"3"});f.heading.remove();wrapper.appendChild(f.heading);f.area.appendChild(wrapper);
  f.area.appendChild(el(f.doc,"div",{hidden:""},el(f.doc,"p",{class:"ParagraphTextContent"},"Hidden duplicate")));
  const extracted=f.adapter.extractWordContent();assert.equal(extracted.document.querySelector("h3").textContent,"How to apply");assert.doesNotMatch(extracted.document.body.textContent,/Hidden duplicate/);
});
test("Converts exposed ARIA lists and tables and preserves styled emphasis",()=>{
  const f=fixture();f.list.remove();f.table.remove();
  const p=el(f.doc,"p",{class:"ParagraphTextContent",style:"font-weight:700"},"Bold paragraph");
  f.area.appendChild(el(f.doc,"div",{role:"list"},el(f.doc,"div",{role:"listitem"},p)));
  f.area.appendChild(el(f.doc,"div",{role:"table"},el(f.doc,"div",{role:"row"},el(f.doc,"div",{role:"columnheader"},el(f.doc,"p",{class:"ParagraphTextContent"},"Header")))));
  const extracted=f.adapter.extractWordContent();assert.equal(extracted.document.querySelectorAll("ul li").length,1);assert.equal(extracted.document.querySelector("th").getAttribute("scope"),"col");assert.equal(extracted.document.querySelector("strong").textContent,"Bold paragraph");
});
test("Scans with real identity, consistent aggregates and mapped nested locations",()=>{
  const f=fixture();const report=f.adapter.scanWordContent({...options,scope:"whole",exclusions:[{id:"ignored"}]});
  assert.equal(report.page.url,options.pageUrlOverride);assert.equal(report.page.instanceId,"42");assert.ok(report.page.wordSignature);
  assert.equal(f.scanOptions.scope,"content");assert.equal(f.scanOptions.canControlColour,false);assert.equal(f.scanOptions.exclusions.length,0);
  assert.deepEqual(Array.from(report.issues,x=>x.ruleId),["complex-phrase"]);assert.equal(report.totals.contrast,undefined);assert.equal(report.severityCounts.check,1);assert.equal(report.findingLimits.complete,true);
  assert.match(report.issues[0].selector,/^bc-word:/);assert.equal(report.issues[0].diagnosticItems[0].selector,report.issues[0].selector);
  assert.equal(report.issues[0].selectors[0],report.issues[0].selector);assert.match(report.assets[0].selector,/^bc-word:/);assert.match(report.pageDetails.headings[0].selector,/^bc-word:/);
  assert.equal(report.pageDetails.images[0].src,"https://example.com/diagram.png");assert.equal(report.pageDetails.metadata.unavailable,true);
  assert.equal(f.doc.querySelectorAll("iframe").length,0);assert.equal(report.manualChecks.length,1);
});
test("Separate documents have different finding identities; rescans retain stable fingerprints",()=>{
  const f=fixture();const first=f.adapter.scanWordContent(options);const second=f.adapter.scanWordContent(options);
  const third=f.adapter.scanWordContent({...options,pageUrlOverride:options.pageUrlOverride+"?document=two"});
  assert.equal(first.issues[0].fingerprint,second.issues[0].fingerprint);assert.notEqual(second.issues[0].selector,first.issues[0].selector);assert.notEqual(third.issues[0].fingerprint,first.issues[0].fingerprint);
});
test("Locating and clearing an exact repeated occurrence preserve editor DOM and styles",()=>{
  const f=fixture();const before=serialize(f.doc.body);const report=f.adapter.scanWordContent(options);
  const finding=report.issues[0];const result=f.adapter.locate([finding.selector],{matchText:"utilize",sourceMatchIndex:f.para.textContent.lastIndexOf("utilize")});
  assert.equal(result.status,"ok");assert.equal(result.exact,true);assert.equal(f.para.scrolled,true);
  assert.equal(f.doc.querySelectorAll("[data-bc-word-review-layer]").length,1);assert.deepEqual(serialize(f.doc.body),before);
  f.adapter.clearHighlights();assert.equal(f.doc.querySelectorAll("[data-bc-word-review-layer]").length,0);assert.equal(f.events.size,0);assert.deepEqual(serialize(f.doc.body),before);
});
test("Ambiguous wording falls back to the source area; edits and detached sources fail safely",()=>{
  const f=fixture();const report=f.adapter.scanWordContent(options);const selector=report.issues[0].selector;
  assert.equal(f.adapter.locate([selector],{matchText:"utilize",sourceMatchIndex:999}).exact,false);
  f.para.textContent="Changed wording";assert.equal(f.adapter.locate([selector]).status,"stale");assert.equal(f.doc.querySelectorAll("[data-bc-word-review-layer]").length,0);
  const fresh=f.adapter.scanWordContent(options);f.para.remove();assert.equal(f.adapter.locate([fresh.issues[0].selector]).status,"stale");
});
test("A section can be selected from the first exposed H2 and passed back to the scanner",()=>{
  const f=fixture();f.title.remove();f.para.remove();f.heading.remove();f.area.childNodes.unshift(f.heading);f.heading.parentNode=f.area;
  const choices=f.adapter.listSections();assert.equal(choices.length,1);
  const report=f.adapter.scanWordContent({...options,sectionSelector:choices[0].selector});
  assert.equal(report.error,undefined);assert.match(f.scanOptions.sectionSelector,/^#bc-word-source-/);assert.match(report.settings.sectionSelector,/^bc-word:/);
});
test("Reinjection keeps source references; editor reload requires a rescan",()=>{
  const f=fixture();const report=f.adapter.scanWordContent(options);const adapter=f.adapter;
  vm.runInContext(source,f.context);assert.equal(f.context.BCWordOnlineAdapter,adapter);assert.equal(adapter.locate([report.issues[0].selector]).status,"ok");
  const fresh=fixture();assert.equal(fresh.adapter.locate([report.issues[0].selector]).status,"stale");
});
test("Overlays stay outside the editor content and stale sources are skipped",()=>{
  const f=fixture();const report=f.adapter.scanWordContent(options);const before=serialize(f.doc.body);
  const result=f.adapter.showOverlay("headings",report.pageDetails.headings);assert.equal(result.status,"ok");assert.equal(result.count,2);assert.deepEqual(serialize(f.doc.body),before);
  f.adapter.clearOverlays();assert.equal(f.doc.querySelectorAll("[data-bc-word-review-layer]").length,0);
});
test("Missing identity or readable content returns an actionable failure",()=>{
  const f=fixture();assert.match(f.adapter.scanWordContent().error,/address/);f.area.remove();assert.match(f.adapter.scanWordContent(options).error,/readable document paragraphs/);
});
function panelContext(extra={}) {const ctx=vm.createContext({URL,...extra});for(const name of ["isWordOnlineTab","wordEditorFrame","scanWordOnlineTab","runWordAction","highlightSelector","cachedPageChanged"])vm.runInContext(shipped(name),ctx);return ctx;}
test("Recognizes Word URL routes and rejects lookalike domains and known Excel documents",()=>{
  const ctx=panelContext();for(const url of [options.pageUrlOverride,"https://bcgov.sharepoint.com/sites/test/_layouts/15/Doc.aspx?sourcedoc=one&file=Draft.docx","https://eur-word-edit.officeapps.live.com/editor","https://word.cloud.microsoft/"])assert.equal(ctx.isWordOnlineTab(url),true,url);
  for(const url of ["https://bcgov.sharepoint.com.evil.invalid/:w:/file","https://bcgov.sharepoint.com/_layouts/15/Doc.aspx?file=Book.xlsx","https://example.com/report.docx","https://bcgov.sharepoint.com/sites/home"])assert.equal(ctx.isWordOnlineTab(url),false,url);
});
test("Word scanning passes real tab identity and targets the discovered editor frame",async()=>{
  const calls=[];const report={settings:{wordOnline:{}}};
  const ctx=panelContext({chrome:{tabs:{get:async()=>({url:options.pageUrlOverride,title:"Draft"})},scripting:{executeScript:async call=>{calls.push(call);return call.target.allFrames?[{frameId:17,result:{paragraphs:4}}]:call.files?[]:[{result:report}];}}}});
  assert.equal(await ctx.scanWordOnlineTab(4,{}),report);assert.equal(calls[1].target.frameIds[0],17);assert.equal(calls[2].args[0].pageUrlOverride,options.pageUrlOverride);assert.equal(report.settings.wordOnline.frameId,17);
});
test("Locating a Word finding routes to the adapter and preserves the exact occurrence hint",async()=>{
  const calls=[],messages=[];const ctx=panelContext({state:{activeReport:{page:{url:options.pageUrlOverride}}},currentReviewTab:async()=>({id:4,url:options.pageUrlOverride}),canonicalUrl:x=>x,showToast:x=>messages.push(x)});
  ctx.runWordAction=async(...args)=>{calls.push(args);return {status:"ok"};};
  await ctx.highlightSelector("bc-word:abc-1:2",true,false,null,null,{matchText:"utilize",wordMatchIndex:32});
  assert.equal(calls[0][1],"locate");assert.equal(calls[0][2].finding.sourceMatchIndex,32);assert.equal(messages.length,0);
});
test("Cached Word reports detect content changes and failed reconnection",async()=>{
  const report={page:{url:options.pageUrlOverride,instanceId:"42",wordSignature:"one"},settings:{wordOnline:{frameId:17}}};const tab={id:4,url:options.pageUrlOverride};
  const ctx=panelContext({canonicalUrl:x=>x});ctx.runWordAction=async()=>({instanceId:"42",signature:"one"});assert.equal(await ctx.cachedPageChanged(tab,report),false);
  ctx.runWordAction=async()=>({instanceId:"42",signature:"two"});assert.equal(await ctx.cachedPageChanged(tab,report),true);
  ctx.runWordAction=async()=>{throw new Error("frame gone");};assert.equal(await ctx.cachedPageChanged(tab,report),true);
});
test("Multiple editor frames are rejected unless the report identifies the source frame",async()=>{
  const ctx=panelContext({chrome:{scripting:{executeScript:async()=>[{frameId:17,result:{paragraphs:4}},{frameId:19,result:{paragraphs:5}}]}}});
  await assert.rejects(ctx.wordEditorFrame(4),/More than one Word document/);assert.equal((await ctx.wordEditorFrame(4,19)).frameId,19);
});
test("Document signature detects image alt edits and table header changes",()=>{
  const f=fixture();const first=f.adapter.getState().signature;
  f.image.setAttribute("alt","A different description");const second=f.adapter.getState().signature;assert.notEqual(first,second);
  f.table.querySelector("th").setAttribute("scope","row");assert.notEqual(f.adapter.getState().signature,second);
});
test("Native empty table cells and header references survive extraction",()=>{
  const f=fixture();const header=f.table.querySelector("th");header.id="task-header";
  const cell=f.table.querySelector("td");cell.setAttribute("headers","task-header");cell.textContent="";
  const extracted=f.adapter.extractWordContent();const target=extracted.document.querySelector("td");
  assert.ok(target);assert.equal(extracted.document.getElementById(target.getAttribute("headers")).tagName,"TH");
});
test("Empty links stay empty, and named anchors do not become phantom hyperlinks",()=>{
  const f=fixture();f.para.appendChild(el(f.doc,"a",{name:"bookmark"},""));f.para.appendChild(el(f.doc,"a",{href:""},"Empty destination"));
  const doc=f.adapter.extractWordContent().document;
  assert.equal(doc.querySelectorAll("a[href]").length,2);assert.equal(doc.querySelector("a[href='']").textContent,"Empty destination");
});
test("Match offsets are anchored to evidence, not guessed from a text-run index",()=>{
  const f=fixture();const report=f.adapter.scanWordContent(options);
  assert.equal(report.issues[0].wordMatchIndex,f.para.textContent.indexOf("utilize"));
  // Untrusted raw offsets do not choose an arbitrary repeated occurrence.
  assert.equal(f.adapter.locate([report.issues[0].selector],{matchText:"utilize",matchIndex:7}).exact,false);
});
test("Findings from later link checks retain identities across Word rescans",()=>{
  const f=fixture();const first=f.adapter.scanWordContent(options),second=f.adapter.scanWordContent(options);
  vm.runInContext(fs.readFileSync(path.join(root,"checker-core.js"),"utf8"),f.context);
  f.context.editorSourceKey=()=>"";vm.runInContext(shipped("appendUniqueFinding"),f.context);
  const make=report=>{const finding=f.context.BCWebStyleGuideChecker.createExternalFinding("broken-http-link",report.page.url,{selector:report.assets[0].selector,evidence:"Form returned 404"});f.context.appendUniqueFinding(report,finding);return finding;};
  assert.equal(make(first).fingerprint,make(second).fingerprint);
});
test("Unavailable Word source properties ask for review instead of asserting missing settings",()=>{
  const f=fixture();const scan=f.context.BCWebStyleGuideChecker.scanPage;
  f.context.BCWebStyleGuideChecker.scanPage=(...args)=>{
    const report=scan(...args);
    report.issues.push({ruleId:"table-headers",selector:report.issues[0].selector,severity:"fix",automaticStatus:"open",evidence:"No headers exposed"});
    report.totals["table-headers"]=1;
    return report;
  };
  const report=f.adapter.scanWordContent(options);const finding=report.issues.find(issue=>issue.ruleId==="table-headers");
  assert.equal(finding.severity,"review");assert.match(finding.suggestion,/Confirm/);assert.equal(report.severityCounts.fix,0);assert.equal(report.severityCounts.review,1);
});
test("Generated bullet and numbering labels are excluded without trimming real initial letters",()=>{
  const f=fixture();
  const first=el(f.doc,"p",{class:"ParagraphTextContent"},el(f.doc,"span",{class:"Bullet"},"o"),"AskMyHR taxonomy");
  const second=el(f.doc,"p",{class:"ParagraphTextContent"},"\uf0b7Our work helps clients");
  const third=el(f.doc,"p",{class:"ParagraphTextContent"},el(f.doc,"span",{class:"NumberingLabel"},"1."),"Review your claims");
  const fourth=el(f.doc,"p",{class:"ParagraphTextContent"},"organization and October remain unchanged");
  [first,second,third,fourth].forEach(p=>f.area.appendChild(p));
  const before=serialize(f.doc.body),extracted=f.adapter.extractWordContent();
  assert.match(extracted.document.body.textContent,/AskMyHR taxonomy/);assert.doesNotMatch(extracted.document.body.textContent,/oAskMyHR|\uf0b7|1\.Review/);
  assert.match(extracted.document.body.textContent,/organization and October/);assert.equal(extracted.markerCount,3);assert.equal(extracted.document.querySelectorAll("ul").length,1);
  assert.deepEqual(serialize(f.doc.body),before);
});
test("Heading recognition includes explicit Word style names and visible comment wrappers",()=>{
  const f=fixture();f.heading.attrs={class:"ParagraphTextContent","data-style-name":"Heading 2"};
  const wrapper=el(f.doc,"div",{"aria-hidden":"true"});f.heading.remove();wrapper.appendChild(f.heading);f.area.appendChild(wrapper);
  assert.equal(f.adapter.extractWordContent().document.querySelector("h2").textContent,"How to apply");
  f.heading.attrs={class:"ParagraphTextContent",style:"font-size:22px;font-weight:700"};
  assert.equal(f.adapter.helpers.headingLevel(f.heading),0,"Visual styling alone must not be guessed as a heading");
});
test("Word totals include headings and table text exactly once",()=>{
  const f=fixture();const report=f.adapter.scanWordContent(options);
  assert.equal(report.stats.words,23);assert.match(report.notes,/Only the current view was checked/);assert.doesNotMatch(report.notes,/exposed paragraphs|Whole-file coverage/);
});
test("Word link spans use explicit destinations and diagnostic samples omit URL values",()=>{
  const f=fixture();f.para.appendChild(el(f.doc,"span",{role:"link","data-href":"https://example.com/private?access_token=secret"},"Benefits guide"));
  f.para.appendChild(el(f.doc,"span",{role:"link"},"Address not available"));
  const extracted=f.adapter.extractWordContent();assert.equal(extracted.linkCount,2);assert.equal(extracted.unreadableLinks,1);
  const details=JSON.stringify(f.adapter.diagnostics());assert.doesNotMatch(details,/access_token=secret|https:\/\/example.com\/private/);assert.match(details,/data-href/);
});
test("One-cell draft callouts do not ask for data-table headers, captions or replacements",()=>{
  const f=fixture();f.table.querySelector("th").remove();const scan=f.context.BCWebStyleGuideChecker.scanPage;
  f.context.BCWebStyleGuideChecker.scanPage=(...args)=>{
    const report=scan(...args),selector=`#${args[0].querySelector("table").id}`;
    for(const ruleId of ["table-layout","table-headers","table-caption"]){report.issues.push({ruleId,selector,severity:"fix",automaticStatus:"open"});report.totals[ruleId]=1;}
    return report;
  };
  const report=f.adapter.scanWordContent(options);assert.equal(report.issues.some(i=>/^table-/.test(i.ruleId)),false);assert.equal(report.totals["table-layout"],undefined);
  assert.equal(report.manualChecks.some(i=>i.id==="word-callout-publishing"),true);
});
test("On this page text and heading checks are restored without pretending to verify bookmarks",()=>{
  const f=fixture();f.area.appendChild(el(f.doc,"p",{class:"ParagraphTextContent"},"On this page:"));
  f.area.appendChild(el(f.doc,"p",{class:"ParagraphTextContent"},"A different heading"));
  const report=f.adapter.scanWordContent(options);
  assert.equal(report.issues.some(i=>i.ruleId==="on-this-page-format"),true);assert.equal(report.issues.some(i=>i.ruleId==="on-this-page-links"),true);
  assert.doesNotMatch(report.issues.find(i=>i.ruleId==="on-this-page-links").suggestion,/fix.*bookmark/i);
});
test("Readiness waits for stable content and returns a bounded failure if no text appears",async()=>{
  const f=fixture();assert.equal((await f.adapter.waitForContent({timeoutMs:100,intervalMs:1,stableSamples:1})).ready,true);
  f.area.remove();assert.equal((await f.adapter.waitForContent({timeoutMs:5,intervalMs:1,stableSamples:1})).ready,false);
});
test("Scanning can wait through an initially empty editor frame",async()=>{
  let attempts=0;
  const ctx=panelContext({setTimeout:resolve=>resolve(),chrome:{scripting:{executeScript:async()=>++attempts===1?[]:[{frameId:17,result:{paragraphs:2}}]}}});
  assert.equal((await ctx.wordEditorFrame(4,null,100)).frameId,17);assert.equal(attempts,2);
});
test("An empty Word link scan is reported as unavailable rather than a completed zero-link check",async()=>{
  const report={settings:{wordOnline:{}},pageDetails:{links:[]}},messages=[];
  const ctx=vm.createContext({state:{activeReport:report,linkCheckRunning:false},ensurePreviewCanRun:async()=>true,remoteLinksForReport:()=>[],
    summarizeLinkCheck:()=>({totalFound:0,completed:0}),storeReport:async()=>{},renderCurrentReport:()=>{},showToast:message=>messages.push(message)});
  vm.runInContext(shipped("checkHttpLinks"),ctx);
  assert.equal((await ctx.checkHttpLinks()).state,"unavailable");assert.match(messages[0],/Open the links in Word/);
});
test("A readable Word count produces a specific incomplete-review warning",()=>{
  const f=fixture();f.doc.body.appendChild(el(f.doc,"button",{"aria-label":"871 words"},"871 words"));
  const report=f.adapter.scanWordContent(options);assert.equal(report.settings.wordOnline.wordCountInWord,871);assert.match(report.notes,/Word shows 871/);assert.match(report.notes,/Treat this review as incomplete/);
});
test("Reads additional Word paragraph tracks even while standard paragraphs are present",()=>{
  const f=fixture();
  const headingTrack=el(f.doc,"div",{class:"ParagraphTrackItem"},el(f.doc,"span",{class:"TextRun"},el(f.doc,"span",{class:"NormalTextRun","data-ccp-parastyle":"Heading 2"},"New staff")));
  const bodyTrack=el(f.doc,"div",{class:"ParagraphTrackItem"},el(f.doc,"div",{},el(f.doc,"span",{class:"NormalTextRun"},"Read the "),el(f.doc,"a",{href:"https://example.com/new-guide"},"new guide")));
  f.area.insertBefore(headingTrack,f.para);f.area.insertBefore(bodyTrack,f.para);
  const before=f.adapter.extractWordContent();
  assert.equal(before.document.querySelectorAll("h2").some(h=>h.textContent==="New staff"),true);
  assert.match(before.document.body.textContent,/Read the new guide/);assert.equal(before.linkCount,2);
  const headings=before.document.querySelectorAll("h1,h2").map(h=>h.textContent);assert.deepEqual(Array.from(headings),["Draft guidance","New staff","How to apply"]);
  assert.equal(f.adapter.diagnostics().summary.recoveredTrackParagraphs,2);
});
test("A track containing a standard Word paragraph is not read twice",()=>{
  const f=fixture();const original=f.adapter.extractWordContent();
  f.para.remove();f.area.appendChild(el(f.doc,"div",{class:"ParagraphTrackItem"},f.para));
  const extracted=f.adapter.extractWordContent();assert.equal(extracted.paragraphCount,original.paragraphCount);
  assert.equal(extracted.document.querySelectorAll("p").filter(p=>p.textContent.includes("Please utilize")).length,1);
  assert.equal(f.adapter.diagnostics().summary.recoveredTrackParagraphs,0);
});
test("Paragraph text markup can use a non-P element",()=>{
  const f=fixture();f.area.appendChild(el(f.doc,"div",{class:"ParagraphTextContent"},el(f.doc,"span",{"data-ccp-parastyle":"Heading2"},"Another section")));
  assert.equal(f.adapter.extractWordContent().document.querySelectorAll("h2").some(h=>h.textContent==="Another section"),true);
});
test("Conflicting run styles do not manufacture a heading",()=>{
  const f=fixture();const track=el(f.doc,"div",{class:"ParagraphTrackItem"},el(f.doc,"span",{"data-ccp-parastyle":"Heading2"},"First"),el(f.doc,"span",{"data-ccp-parastyle":"Heading3"},"Second"));
  f.area.appendChild(track);assert.equal(f.adapter.helpers.headingLevel(track),0);
});
test("Heading-style text runs do not create extra explicit bold formatting",()=>{
  const f=fixture();const track=el(f.doc,"div",{class:"ParagraphTrackItem"},el(f.doc,"span",{"data-ccp-parastyle":"Heading2",style:"font-weight:700"},"Styled section"));
  f.area.appendChild(track);const heading=f.adapter.extractWordContent().document.querySelectorAll("h2").find(h=>h.textContent==="Styled section");
  assert.ok(heading);assert.equal(heading.querySelector("strong"),null);
});
test("Canvas-only tracks stay unreadable and are reported in Word details",()=>{
  const f=fixture();const count=f.adapter.extractWordContent().paragraphCount;
  f.area.appendChild(el(f.doc,"div",{class:"ParagraphTrackItem"},el(f.doc,"canvas",{})));
  const details=f.adapter.diagnostics();assert.equal(details.summary.paragraphsRead,count);assert.equal(details.summary.emptyTextTracks,1);assert.equal(details.summary.canvasElements,1);
  assert.equal(details.paragraphs.some(p=>p.canvasCount===1&&p.included===false),true);
});
test("Explicit Word link destination changes invalidate saved source signatures",()=>{
  const f=fixture();const link=el(f.doc,"span",{role:"link","data-href":"https://example.com/one"},"A guide");f.para.appendChild(link);
  const before=f.adapter.getState().signature;link.setAttribute("data-href","https://example.com/two");assert.notEqual(f.adapter.getState().signature,before);
});
test("Comment-highlighted Word Paragraph elements retain their declared H2 level",()=>{
  const f=fixture();
  const heading=el(f.doc,"p",{class:"Paragraph",paraid:"heading-a",paraeid:"heading-instance-a",role:"heading","aria-level":"2"},
    el(f.doc,"span",{class:"TextRun"},el(f.doc,"span",{class:"NormalTextRun CommentStart CommentHighlightPipeRest CommentHighlightRest","data-ccp-parastyle":"heading 2"},"Getting started")));
  f.area.appendChild(heading);
  const before=serialize(f.doc.body),report=f.adapter.scanWordContent(options);
  const outline=report.pageDetails.headings.find(h=>h.text==="Getting started");
  assert.ok(outline);assert.equal(outline.level,2);assert.equal(f.adapter.locate([outline.selector]).status,"ok");assert.equal(heading.scrolled,true);
  f.adapter.clearHighlights();assert.deepEqual(serialize(f.doc.body),before);
  assert.equal(f.adapter.diagnostics().summary.alternateWordParagraphs,1);assert.equal(f.adapter.diagnostics().summary.commentHighlightedParagraphs,1);
});
test("Ordinary and commented text in alternate Word paragraphs are both included",()=>{
  const f=fixture();f.area.appendChild(el(f.doc,"p",{class:"Paragraph",paraid:"body-a",paraeid:"body-instance-a"},
    el(f.doc,"span",{class:"TextRun"},"A normal opening "),el(f.doc,"span",{class:"NormalTextRun CommentHighlightRest"},"with a commented passage")));
  const extracted=f.adapter.extractWordContent();assert.match(extracted.document.body.textContent,/A normal opening with a commented passage/);
});
test("Native hyperlinks in alternate Word paragraphs reach the link inventory",()=>{
  const f=fixture();f.area.appendChild(el(f.doc,"p",{class:"Paragraph",paraid:"link-a",paraeid:"link-instance-a"},
    "Read the ",el(f.doc,"a",{class:"Hyperlink",href:"https://example.com/benefits.pdf"},el(f.doc,"span",{class:"TextRun Underlined"},el(f.doc,"span",{class:"NormalTextRun","data-ccp-charstyle":"Hyperlink"},"benefits guide")))));
  const report=f.adapter.scanWordContent(options);const link=report.pageDetails.links.find(item=>item.href==="https://example.com/benefits.pdf");
  assert.ok(link);assert.equal(link.text,"benefits guide");assert.match(link.selector,/^bc-word:/);assert.equal(report.settings.wordOnline.unreadableLinks,0);
});
test("Paragraph styling alone does not import unrelated UI paragraphs",()=>{
  const f=fixture();f.doc.body.appendChild(el(f.doc,"p",{class:"Paragraph"},"Unrelated interface text"));
  const extracted=f.adapter.extractWordContent();assert.doesNotMatch(extracted.document.body.textContent,/Unrelated interface text/);
});
test("Comment controls stay out of analysis while commented document text remains",()=>{
  const f=fixture();const body=el(f.doc,"p",{class:"Paragraph",paraid:"comment-a",paraeid:"comment-instance-a"},
    el(f.doc,"span",{role:"button"},"Open comment control"),el(f.doc,"span",{class:"NormalTextRun CommentStart CommentHighlightRest"},"Keep this document text"));
  f.area.appendChild(body);const before=serialize(f.doc.body),extracted=f.adapter.extractWordContent();
  assert.match(extracted.document.body.textContent,/Keep this document text/);assert.doesNotMatch(extracted.document.body.textContent,/Open comment control/);assert.deepEqual(serialize(f.doc.body),before);
});
test("Changing a comment's highlight state does not expire unchanged document text",()=>{
  const f=fixture();const run=el(f.doc,"span",{class:"NormalTextRun CommentStart CommentHighlightRest"},"Commented heading");
  const heading=el(f.doc,"p",{class:"Paragraph",paraid:"state-a",paraeid:"state-instance-a",role:"heading","aria-level":"2"},run);
  f.area.appendChild(heading);const report=f.adapter.scanWordContent(options),item=report.pageDetails.headings.find(h=>h.text==="Commented heading");
  run.setAttribute("class","NormalTextRun CommentHighlightSelected");
  assert.equal(f.adapter.locate([item.selector]).status,"ok");f.adapter.clearHighlights();
});

// Models replacement of the live text layer on scroll; no history is retained
// by the editor fixture. IDs are required to combine overlapping views safely.
function virtualFixture() {
  const f=fixture();f.area.replaceChildren();
  const scroller=el(f.doc,"div",{style:"overflow-y:auto"});f.area.appendChild(scroller);
  scroller.clientHeight=200;scroller.scrollHeight=1000;scroller.scrollLeft=7;
  scroller.getBoundingClientRect=()=>({top:0,left:0,bottom:200,right:600,width:600,height:200});
  const entries=Array.from({length:10},(_,index)=>({text:`Paragraph ${index} has useful words`,level:index===0?1:index===4?2:0}));
  entries[6].text=entries[7].text="Repeated content is legitimate here";
  let top=0;
  const render=()=>{
    scroller.replaceChildren();
    const start=Math.max(0,Math.floor(top/100)-1),end=Math.min(entries.length,Math.ceil((top+200)/100)+1);
    for(let index=start;index<end;index++){
      const entry=entries[index],p=el(f.doc,"p",{class:index%2?"Paragraph":"ParagraphTextContent",paraid:`p-${index}`,paraeid:`e-${index}`},entry.text);
      if(entry.level){p.setAttribute("role","heading");p.setAttribute("aria-level",String(entry.level));}
      p.getBoundingClientRect=()=>({top:index*100-top,left:0,bottom:index*100-top+60,right:500,width:500,height:60});
      scroller.appendChild(p);
    }
  };
  Object.defineProperty(scroller,"scrollTop",{configurable:true,get:()=>top,set:value=>{top=Math.max(0,Math.min(800,value));render();}});
  scroller.scrollTop=400;
  return {...f,scroller,entries,render};
}
const fastCapture={timeoutMs:3000,maxSteps:30,settleMs:1,intervalMs:1,stableSamples:1};
test("Duplicate Word renderings use IDs and richer semantics; equal text with different IDs remains",()=>{
  const f=fixture();
  const add=(cls,id,level)=>{const p=el(f.doc,"p",{class:cls,paraid:id,paraeid:`e-${id}`},"Repeated section");if(level){p.setAttribute("role","heading");p.setAttribute("aria-level",String(level));}f.area.appendChild(p);return p;};
  add("ParagraphTextContent","same",0);add("Paragraph","same",2);add("ParagraphTextContent","distinct",0);
  const extracted=f.adapter.extractWordContent();
  assert.equal(extracted.document.querySelectorAll("h2").filter(p=>p.textContent==="Repeated section").length,1);
  assert.equal(extracted.document.querySelectorAll("p").filter(p=>p.textContent==="Repeated section").length,1);
});
test("One logical paragraph with conflicting text is rejected rather than counted twice",()=>{
  const f=fixture();f.area.appendChild(el(f.doc,"p",{class:"ParagraphTextContent",paraid:"same",paraeid:"same-e"},"Old wording"));
  f.area.appendChild(el(f.doc,"p",{class:"Paragraph",paraid:"same",paraeid:"same-e"},"Changed wording"));
  assert.match(f.adapter.scanWordContent(options).error,/conflicting paragraph copies/);
});
test("A scroll pass collects all replaced views in order, once each, and restores the viewport",async()=>{
  const f=virtualFixture(),before=serialize(f.doc.body);
  const collected=await f.adapter.helpers.collectDocument(fastCapture);
  const blocks=collected.document.querySelectorAll("h1,h2,p");
  assert.equal(collected.paragraphCount,10);assert.equal(collected.capture.reachedEnd,true);assert.ok(collected.capture.duplicateUnitsRemoved>0);
  assert.deepEqual(Array.from(blocks,p=>p.textContent),f.entries.map(p=>p.text));
  assert.equal(collected.document.querySelector("h2").textContent,f.entries[4].text);
  assert.equal(f.scroller.scrollTop,400);assert.equal(f.scroller.scrollLeft,7);assert.deepEqual(serialize(f.doc.body),before);
  assert.equal(f.events.size,0);
});
test("A fresh scroll pass discards previous captures after a deletion",async()=>{
  const f=virtualFixture();const first=await f.adapter.helpers.collectDocument(fastCapture);
  f.entries[9].text="Replaced ending";f.render();
  const second=await f.adapter.helpers.collectDocument(fastCapture);
  assert.notEqual(first.document.body.textContent,second.document.body.textContent);assert.match(second.document.body.textContent,/Replaced ending/);
  assert.doesNotMatch(second.document.body.textContent,/Paragraph 9 has useful words/);
});
test("Conflicting overlap discards the combined capture and restores a current-view review",async()=>{
  const f=virtualFixture();let calls=0;const descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");
  // Modifies a paragraph that occurs in consecutive overlapping views.
  Object.defineProperty(f.scroller,"scrollTop",{...descriptor,set:value=>{if(++calls===2)f.entries[1].text="Edited during collection";descriptor.set(value);}});
  const collected=await f.adapter.helpers.collectDocument(fastCapture);
  assert.equal(collected.capture.mode,"current-view");assert.equal(collected.capture.conflict.kind,"text");
  assert.equal(collected.paragraphCount,4);assert.doesNotMatch(collected.document.body.textContent,/Paragraph 0|Edited during collection/);
  assert.equal(f.scroller.scrollTop,400);assert.equal(f.events.size,0);
});
test("A bounded incomplete pass stops explicitly and restores its scroll position",async()=>{
  const f=virtualFixture();await assert.rejects(f.adapter.helpers.collectDocument({...fastCapture,maxSteps:1}),/view limit/);
  assert.equal(f.scroller.scrollTop,400);assert.equal(f.events.size,0);
});
test("Collected findings can remount their paragraph; edited replacements fail safely",async()=>{
  const f=virtualFixture();const report=await f.adapter.scanWordDocument(options,fastCapture);
  assert.equal(report.error,undefined);assert.equal(report.settings.wordOnline.capture.mode,"scroll-pass");
  const heading=report.pageDetails.headings.find(h=>h.level===1);assert.ok(heading);
  assert.equal(f.adapter.locate([heading.selector]).status,"stale","The first paragraph is not currently mounted");
  const result=await f.adapter.locateCollected([heading.selector]);assert.equal(result.status,"ok");f.adapter.clearHighlights();
  f.scroller.scrollTop=800;f.entries[0].text="Changed heading text";
  assert.equal((await f.adapter.locateCollected([heading.selector])).status,"stale");
  const details=JSON.stringify(f.adapter.diagnostics());assert.match(details,/scroll-pass/);assert.doesNotMatch(details,/p-0|e-0/);
});
test("Changed hyperlinks on a remounted paragraph never reconnect to an old finding",()=>{
  const f=fixture();f.para.setAttribute("paraid","body-id");f.para.setAttribute("paraeid","body-instance");
  const a=el(f.doc,"a",{href:"https://example.com/old"},"Guide");f.para.appendChild(a);
  const report=f.adapter.scanWordContent(options),link=report.pageDetails.links.find(a=>a.text==="Guide");
  const replacement=f.doc.importNode(f.para,true);f.para.remove();f.area.appendChild(replacement);
  replacement.querySelector("a").setAttribute("href","https://example.com/new");
  assert.equal(f.adapter.locate([link.selector]).status,"stale");
});
test("Both undercounts and overcounts are labelled incomplete; section counts use their own scope",()=>{
  const f=fixture();const helpers=f.adapter.helpers;
  for(const words of [430,1293])assert.match(helpers.wordCoverageText({stats:{words},settings:{wordOnline:{wordCountInWord:872}}}),/Treat this review as incomplete/);
  assert.doesNotMatch(helpers.wordCoverageText({stats:{words:90},settings:{sectionSelector:"section",wordOnline:{wordCountInWord:872}}}),/incomplete|Word shows/);
});
test("Word selection counts use the explicitly labelled document total",()=>{
  const f=fixture();f.doc.body.appendChild(el(f.doc,"button",{"aria-label":"430 of 872 words"},"430 words"));
  assert.equal(f.adapter.helpers.wordCountInWord(),872);
});
test("Panel and report coverage messages agree for full, partial, high, low, and section counts",()=>{
  const f=fixture(),ctx=vm.createContext({truncatedFindingRules:()=>[]});vm.runInContext(shipped("findingCoverageText"),ctx);
  for(const info of [{stats:{words:430},settings:{wordOnline:{wordCountInWord:872}}},{stats:{words:1293},settings:{wordOnline:{wordCountInWord:872}}},
    {stats:{words:872},settings:{wordOnline:{capture:{mode:"scroll-pass"},wordCountInWord:872}}},{stats:{words:872},settings:{wordOnline:{}}},
    {stats:{words:50},settings:{sectionSelector:"section",wordOnline:{wordCountInWord:872}}}])assert.equal(ctx.findingCoverageText(info),f.adapter.helpers.wordCoverageText(info));
});
test("A selected section survives remounting during the full collection pass",async()=>{
  const f=virtualFixture(),section=f.adapter.listSections().find(s=>s.text===f.entries[4].text);
  assert.ok(section);const report=await f.adapter.scanWordDocument({...options,sectionSelector:section.selector},fastCapture);
  assert.equal(report.error,undefined);assert.ok(report.settings.sectionSelector);assert.equal(report.notes,"");
});
test("Overlapping list fragments recombine in order and keep two genuine repeated items",()=>{
  const f=fixture();f.area.replaceChildren();const scroller=el(f.doc,"div",{});f.area.appendChild(scroller);
  scroller.scrollTop=0;scroller.getBoundingClientRect=()=>({top:0});
  const put=indices=>{scroller.replaceChildren();for(const index of indices){const p=el(f.doc,"p",{class:"ParagraphTextContent",paraid:`list-${index}`,paraeid:`instance-${index}`,style:"text-indent:-24px"},el(f.doc,"span",{class:"ListMarker"},"\uf0b7"),`Item ${index}`);p.getBoundingClientRect=()=>({top:index*50-scroller.scrollTop});scroller.appendChild(p);}};
  const accumulator=f.adapter.helpers.createCaptureAccumulator(scroller);put([0,1]);accumulator.add(f.adapter.extractWordContent());
  scroller.scrollTop=50;put([1,2]);accumulator.add(f.adapter.extractWordContent());
  const collected=accumulator.finish({mode:"scroll-pass"});assert.equal(collected.document.querySelectorAll("ul").length,1);
  assert.deepEqual(Array.from(collected.document.querySelectorAll("li"),p=>p.textContent),["Item 0","Item 1","Item 2"]);
});
test("Table cells, header references, captions and inline images survive collection",()=>{
  const f=fixture();f.area.replaceChildren(f.table);let index=0;
  for(const p of f.table.querySelectorAll("p")){p.setAttribute("paraid",`table-${index}`);p.setAttribute("paraeid",`instance-${index++}`);}
  const header=f.table.querySelector("th");header.id="task";f.table.querySelector("td").setAttribute("headers","task");
  f.table.querySelector("p").appendChild(f.image);
  const scroller=f.area;scroller.scrollTop=0;scroller.getBoundingClientRect=()=>({top:0});
  const accumulator=f.adapter.helpers.createCaptureAccumulator(scroller);accumulator.add(f.adapter.extractWordContent());accumulator.add(f.adapter.extractWordContent());
  const collected=accumulator.finish({mode:"scroll-pass"}),doc=collected.document;
  assert.equal(doc.querySelectorAll("table").length,1);assert.equal(doc.querySelector("caption").textContent,"Processing times");
  assert.equal(doc.getElementById(doc.querySelector("td").getAttribute("headers")).tagName,"TH");
  assert.equal(doc.querySelectorAll("img").length,1);
});
test("User interaction interrupts a pass without pulling the viewport back",async()=>{
  const f=virtualFixture();let stop;
  f.context.addEventListener=(name,callback)=>{if(name==="wheel")stop=callback;};f.context.removeEventListener=()=>{};
  const normalTimeout=f.context.setTimeout;
  f.context.setTimeout=(callback,delay)=>normalTimeout(()=>{if(stop){f.scroller.scrollTop=700;stop();stop=null;}callback();},delay);
  await assert.rejects(f.adapter.helpers.collectDocument(fastCapture),/document was used/);
  assert.equal(f.scroller.scrollTop,700);
});
test("No scroll area remains explicitly limited to the current view",async()=>{
  const f=fixture();const collected=await f.adapter.helpers.collectDocument(fastCapture);
  assert.equal(collected.capture.mode,"current-view");const report=f.adapter.scanWordContent(options,collected);assert.match(report.notes,/Other parts of the document may be missing/);
});
test("Duplicate renderings with conflicting declared heading levels stop the scan",()=>{
  const f=fixture();for(const level of [2,3])f.area.appendChild(el(f.doc,"p",{class:level===2?"ParagraphTextContent":"Paragraph",paraid:"heading-id",paraeid:"heading-instance",role:"heading","aria-level":String(level)},"Same heading text"));
  assert.match(f.adapter.scanWordContent(options).error,/conflicting paragraph copies/);
});
test("Recycling a live paragraph node for equal text with a different identity cannot misplace a finding",()=>{
  const f=fixture();f.para.setAttribute("paraid","original");f.para.setAttribute("paraeid","instance-original");
  const report=f.adapter.scanWordContent(options),finding=report.issues[0];
  f.para.setAttribute("paraid","different");f.para.setAttribute("paraeid","instance-different");
  assert.equal(f.adapter.locate([finding.selector]).status,"stale");
});

function withAnonymousImages(f, count=1, laterOnly=false) {
  const descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");
  Object.defineProperty(f.scroller,"scrollTop",{...descriptor,set:value=>{
    descriptor.set(value);
    if(laterOnly&&f.scroller.scrollTop<300)return;
    for(let index=0;index<count;index++)f.scroller.appendChild(el(f.doc,"img",{src:"https://example.com/same-image.png",alt:"An unidentified image"}));
  }});
  f.scroller.scrollTop=f.scroller.scrollTop;
  return f;
}
test("Anonymous standalone images do not block the full paragraph review or multiply across views",async()=>{
  const f=withAnonymousImages(virtualFixture());
  const report=await f.adapter.scanWordDocument(options,fastCapture);
  assert.equal(report.error,undefined);assert.equal(report.settings.wordOnline.paragraphCount,10);
  assert.equal(report.settings.wordOnline.capture.mode,"scroll-pass");assert.equal(report.pageDetails.headings.length,2);
  assert.equal(report.pageDetails.images.length,1);assert.equal(report.settings.wordOnline.capture.unidentifiedElements.retained,1);
  assert.equal(report.notes,"");
  assert.equal(f.scroller.scrollTop,400);
});
test("Anonymous images with equal URLs remain distinct in the retained first view",async()=>{
  const f=withAnonymousImages(virtualFixture(),2);
  const collected=await f.adapter.helpers.collectDocument(fastCapture);
  assert.equal(collected.paragraphCount,10);assert.equal(collected.document.querySelectorAll("img").length,2);
  assert.equal(collected.capture.unidentifiedElements.retained,2);
});
test("Anonymous images first appearing later mark the image inventory incomplete without inventing a count",async()=>{
  const f=withAnonymousImages(virtualFixture(),1,true);
  const report=await f.adapter.scanWordDocument(options,fastCapture);
  assert.equal(report.error,undefined);assert.equal(report.settings.wordOnline.paragraphCount,10);
  assert.equal(report.pageDetails.images.length,0);assert.equal(report.settings.wordOnline.capture.unidentifiedElements.retained,0);
  assert.equal(report.notes,"");
});
test("Anonymous empty wrappers are ignored instead of requiring identities",()=>{
  const f=virtualFixture(),extracted=f.adapter.extractWordContent(),main=extracted.document.querySelector("main");
  main.appendChild(el(extracted.document,"figure",{}));main.appendChild(el(extracted.document,"ul",{},el(extracted.document,"li",{})));
  const accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);accumulator.add(extracted);
  const collected=accumulator.finish({mode:"scroll-pass"});
  assert.equal(collected.capture.unidentifiedElements,null);assert.equal(collected.document.querySelectorAll("figure,ul").length,0);
});
test("Missing paragraph IDs fall back to the restored current view with an explicit partial-review warning",async()=>{
  const f=virtualFixture(),descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");
  Object.defineProperty(f.scroller,"scrollTop",{...descriptor,set:value=>{descriptor.set(value);const p=f.scroller.querySelector(".ParagraphTextContent");if(p)p.setAttribute("paraid","");}});
  const report=await f.adapter.scanWordDocument(options,fastCapture);
  assert.equal(report.error,undefined);assert.equal(report.settings.wordOnline.capture.mode,"current-view");
  assert.match(report.settings.wordOnline.capture.reason,/paragraph identifiers/);assert.match(report.notes,/Other parts of the document may be missing/);
  assert.equal(f.scroller.scrollTop,400);assert.equal(f.events.size,0);
});
test("Anonymous-object details remain diagnostic data while actual count discrepancies keep a concise warning",()=>{
  const f=fixture(),ctx=vm.createContext({truncatedFindingRules:()=>[]});vm.runInContext(shipped("findingCoverageText"),ctx);
  for(const extra of [{},{sectionSelector:"chosen"}]){
    const report={stats:{words:430},settings:{...extra,wordOnline:{wordCountInWord:872,capture:{mode:"scroll-pass",unidentifiedElements:{coverage:"first-view-only",retained:1}}}}};
    const note=f.adapter.helpers.wordCoverageText(report);assert.doesNotMatch(note,/first view|Copy Word details/);assert.equal(note,ctx.findingCoverageText(report));
    assert.equal(report.settings.wordOnline.capture.unidentifiedElements.coverage,"first-view-only");
  }
});

function withGeneratedList(f) {
  const descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");
  Object.defineProperty(f.scroller,"scrollTop",{...descriptor,set:value=>{
    descriptor.set(value);
    for(const p of f.scroller.querySelectorAll("p")){
      const index=Number(p.getAttribute("paraid").replace("p-",""));
      if(index<5||index>7)continue;
      p.insertBefore(el(f.doc,"span",{class:"ListMarker"},"\uf0b7"),p.childNodes[0]);
      p.setAttribute("style",`text-indent:${index===5?0:-24}px`);
    }
  }});
  f.scroller.scrollTop=f.scroller.scrollTop;
  return f;
}
function addSectionFinding(f) {
  const scan=f.context.BCWebStyleGuideChecker.scanPage;
  f.context.BCWebStyleGuideChecker.scanPage=(...args)=>{
    const report=scan(...args),doc=args[0],h=doc.querySelector("h2");
    report.issues.push({ruleId:"section-reading-level",selector:`#${h.id}`,selectors:[`#${h.id}`,"ul"],severity:"review",automaticStatus:"open",evidence:"Estimated reading grade: 10"});
    return report;
  };
}
test("Commented and ordinary bullets stay in one list across different Word indentation styles",()=>{
  const f=fixture();f.area.replaceChildren();const scroller=el(f.doc,"div",{});scroller.scrollTop=0;scroller.getBoundingClientRect=()=>({top:0});f.area.appendChild(scroller);
  const put=indices=>{scroller.replaceChildren();for(const index of indices){
    const p=el(f.doc,"p",{class:index===1?"Paragraph":"ParagraphTextContent",paraid:`bullet-${index}`,paraeid:`instance-${index}`,style:`text-indent:${index===1?0:-24}px`});
    if(index===0)p.textContent="Depending on the life event, you may be able to:";
    else {
      if(index===1)p.appendChild(el(f.doc,"span",{role:"button"},"Open comment"));
      p.appendChild(el(f.doc,"span",{class:"ListMarkerWrappingSpan"},el(f.doc,"span",{class:"ListMarker"},"\uf0b7")));
      p.appendChild(el(f.doc,"span",{class:index===1?"NormalTextRun CommentHighlightRest":"NormalTextRun"},index===1?"Add or remove a spouse":index===2?"Add or remove dependant children":"Change benefit coverage options"));
    }
    p.getBoundingClientRect=()=>({top:index*40-scroller.scrollTop});scroller.appendChild(p);
  }};
  const accumulator=f.adapter.helpers.createCaptureAccumulator(scroller);put([0,1,2]);accumulator.add(f.adapter.extractWordContent());
  scroller.scrollTop=40;put([1,2,3]);accumulator.add(f.adapter.extractWordContent());
  const collected=accumulator.finish({mode:"scroll-pass"}),main=collected.document.querySelector("main");
  assert.equal(main.querySelectorAll("ul").length,1);assert.equal(main.querySelectorAll("li").length,3);
  assert.equal(main.children[0].textContent,"Depending on the life event, you may be able to:");assert.equal(main.children[1].tagName,"UL");
  assert.doesNotMatch(main.textContent,/Open comment|\uf0b7/);
});
test("Readability groups expand rebuilt lists into real paragraphs and never map to the viewport",async()=>{
  const f=withGeneratedList(virtualFixture());addSectionFinding(f);
  const report=await f.adapter.scanWordDocument(options,fastCapture),section=report.issues.find(i=>i.ruleId==="section-reading-level");
  assert.equal(report.error,undefined);assert.equal(section.selectors.length,4);assert.equal(section.selectors.some(s=>/:0$/.test(s)),false);
  const located=await f.adapter.locateCollected(section.selectors);assert.equal(located.status,"ok");assert.ok(located.loaded<located.total);
  const layer=f.doc.querySelector("[data-bc-word-review-layer]");assert.ok(layer.shadow.children.length>0);
  assert.equal(layer.shadow.children.some(mark=>mark.style.width==="600px"),false,"No document-wide box");f.adapter.clearHighlights();
});
test("Readability highlights follow remounted section members as the view scrolls",async()=>{
  const f=withGeneratedList(virtualFixture());addSectionFinding(f);const listeners=new Map();let scheduled;
  f.context.addEventListener=(name,fn)=>listeners.set(name,fn);f.context.removeEventListener=name=>listeners.delete(name);
  f.context.requestAnimationFrame=fn=>{scheduled=fn;return 1;};
  const report=await f.adapter.scanWordDocument(options,fastCapture),section=report.issues.find(i=>i.ruleId==="section-reading-level");
  assert.equal((await f.adapter.locateCollected(section.selectors)).status,"ok");
  f.scroller.scrollTop=700;listeners.get("scroll")();scheduled();
  const layer=f.doc.querySelector("[data-bc-word-review-layer]");
  assert.equal(layer.shadow.children.length,1,"Only the remaining list paragraph belongs to this section and is mounted here");
  f.adapter.clearHighlights();
});
test("Word position and comment-control changes keep a paragraph location valid; wording edits do not",()=>{
  const f=fixture();f.para.setAttribute("paraid","body");f.para.setAttribute("paraeid","instance");
  const report=f.adapter.scanWordContent(options),finding=report.issues[0];
  f.para.setAttribute("style","position:absolute;top:500px;left:60px");
  f.para.insertBefore(el(f.doc,"span",{role:"button"},"Open comment"),f.para.childNodes[0]);
  assert.equal(f.adapter.locate([finding.selector]).status,"ok");f.adapter.clearHighlights();
  f.para.textContent="An edited paragraph";assert.equal(f.adapter.locate([finding.selector]).status,"stale");
});
test("Style reads are shared within one extraction and refreshed on the next extraction",()=>{
  const f=fixture(),computed=f.doc.defaultView.getComputedStyle,counts=new Map();
  f.doc.defaultView.getComputedStyle=element=>{counts.set(element,(counts.get(element)||0)+1);return computed(element);};
  f.adapter.extractWordContent();assert.ok(counts.size>0);assert.equal(Math.max(...counts.values()),1);
  f.para.setAttribute("style","font-weight:700");
  const next=f.adapter.extractWordContent();assert.ok(Array.from(next.document.querySelectorAll("strong")).some(node=>node.textContent.includes("utilize")));
});
test("Larger overlapping scroll steps retain all paragraphs with fewer views",async()=>{
  const f=virtualFixture(),collected=await f.adapter.helpers.collectDocument({...fastCapture,stepFraction:.85});
  assert.equal(collected.paragraphCount,10);assert.ok(collected.capture.positions<=7);assert.equal(f.scroller.scrollTop,400);
});
test("A long-running Word scan reports progress, cancels cleanly, and allows another scan",async()=>{
  const f=virtualFixture(),pending=f.adapter.scanWordDocument(options,{...fastCapture,settleMs:10});
  const deadline=Date.now()+2000;
  while(f.adapter.getScanProgress().views<2&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));
  assert.ok(f.adapter.getScanProgress().views>=2);assert.equal(f.adapter.getScanProgress().running,true);
  f.adapter.cancelScan();const cancelled=await pending;assert.equal(cancelled.cancelled,true);assert.equal(cancelled.stats,undefined);
  assert.equal(f.scroller.scrollTop,400);assert.equal(f.adapter.getScanProgress().running,false);assert.equal(f.events.size,0);
  assert.equal((await f.adapter.scanWordDocument(options,fastCapture)).error,undefined);
});
test("Word progress and cancellation controls clean up after a cancelled scan",async()=>{
  let timer,finished,cleared=false,cancelled=0,click;
  const button={hidden:true,disabled:false,addEventListener:(_,fn)=>{click=fn;},removeEventListener:()=>{click=null;}};
  const label={textContent:""};
  const ctx=panelContext({elements:{"current-loading":{hidden:false},"current-loading-message":label,"cancel-word-scan":button},
    setInterval:fn=>{timer=fn;return 7;},clearInterval:id=>{cleared=id===7;},
    chrome:{tabs:{get:async()=>({url:options.pageUrlOverride,title:"Draft"})},scripting:{executeScript:async call=>{
      if(call.target.allFrames)return [{frameId:17,result:{paragraphs:4}}];if(call.files)return [];
      const code=call.func.toString();
      if(code.includes("getScanProgress"))return [{result:{running:true,phase:"reading",percent:35,views:4}}];
      if(code.includes("cancelScan")){cancelled++;return [{result:{cancelled:true}}];}
      return new Promise(resolve=>{finished=resolve;});
    }}}});
  const pending=ctx.scanWordOnlineTab(4,{});
  while(!finished)await new Promise(resolve=>setTimeout(resolve,1));
  assert.equal(button.hidden,false);await timer();assert.match(label.textContent,/35%/);
  await click();assert.equal(cancelled,1);assert.equal(button.disabled,true);
  finished([{result:{error:"Word scan cancelled.",cancelled:true}}]);
  await assert.rejects(pending,error=>error.wordScanCancelled===true);
  assert.equal(button.hidden,true);assert.equal(button.disabled,false);assert.equal(click,null);assert.equal(cleared,true);
});
test("Slower text-layer replacement still produces a complete paragraph capture",async()=>{
  const f=virtualFixture(),descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");let timer;
  Object.defineProperty(f.scroller,"scrollTop",{...descriptor,set:value=>{
    const old=f.scroller.childNodes.slice();descriptor.set(value);const next=f.scroller.childNodes.slice();
    f.scroller.replaceChildren(...old);clearTimeout(timer);timer=setTimeout(()=>f.scroller.replaceChildren(...next),350);
  }});
  try {
    const collected=await f.adapter.helpers.collectDocument({timeoutMs:12000});
    assert.equal(collected.paragraphCount,10);assert.equal(collected.headingCount,2);assert.equal(f.scroller.scrollTop,400);
  } finally {clearTimeout(timer);descriptor.set(400);}
});

test("Invisible layout marks and equivalent Unicode composition do not conflict across views",()=>{
  const f=virtualFixture();f.scroller.scrollTop=0;f.entries[1].text="Café enrolment";f.render();
  const accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);accumulator.add(f.adapter.extractWordContent());
  f.entries[1].text="Cafe\u0301 \u200ben\u00adrolment\ufeff";f.render();accumulator.add(f.adapter.extractWordContent());
  const collected=accumulator.finish({mode:"scroll-pass"});assert.equal(collected.paragraphCount,3);
  assert.equal(collected.document.querySelectorAll("p").filter(p=>p.textContent==="Café enrolment").length,1);
});
test("Nested copies of the same hyperlink remain one link and do not cause a capture conflict",()=>{
  const f=virtualFixture();f.scroller.scrollTop=0;
  const put=nested=>{const p=f.scroller.querySelectorAll("p")[1];p.replaceChildren(el(f.doc,"a",{href:"https://example.com/guide"},nested?el(f.doc,"span",{"data-href":"https://example.com/guide"},"Guide"):"Guide"));};
  const accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);put(false);accumulator.add(f.adapter.extractWordContent());
  put(true);const extracted=f.adapter.extractWordContent();assert.equal(extracted.linkCount,1);accumulator.add(extracted);
  assert.equal(accumulator.finish({mode:"scroll-pass"}).linkCount,1);
  const p=f.scroller.querySelectorAll("p")[1];p.appendChild(el(f.doc,"a",{href:"https://example.com/guide"},"Guide"));
  assert.equal(f.adapter.helpers.paragraphLinks(p).length,2,"Two separate links stay separate");
});
test("Changed destinations and meaningful wording differences still reject a combined capture",()=>{
  for(const [before,after] of [["can not","cannot"],["re-enrol","reenrol"],["A\u200dB","AB"]]){
    const f=virtualFixture();f.scroller.scrollTop=0;f.entries[1].text=before;f.render();
    const accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);accumulator.add(f.adapter.extractWordContent());
    f.entries[1].text=after;f.render();assert.throws(()=>accumulator.add(f.adapter.extractWordContent()),error=>error.code==="WORD_CAPTURE_CONFLICT"&&error.details.kind==="text");
  }
  const f=virtualFixture();f.scroller.scrollTop=0;const p=f.scroller.querySelectorAll("p")[1];
  p.replaceChildren(el(f.doc,"a",{href:"https://example.com/one"},"Guide"));const accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);accumulator.add(f.adapter.extractWordContent());
  p.querySelector("a").setAttribute("href","https://example.com/two");assert.throws(()=>accumulator.add(f.adapter.extractWordContent()),error=>error.details.kind==="links");
});
test("A rejected view does not commit its earlier paragraphs or counters",()=>{
  const f=virtualFixture(),accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);accumulator.add(f.adapter.extractWordContent());
  f.scroller.scrollTop=0;
  const conflict=el(f.doc,"p",{class:"ParagraphTextContent",paraid:"p-3",paraeid:"e-3"},"A conflicting version");
  conflict.getBoundingClientRect=()=>({top:300,bottom:360,height:60,width:500,left:0,right:500});f.scroller.appendChild(conflict);
  assert.throws(()=>accumulator.add(f.adapter.extractWordContent()),error=>error.code==="WORD_CAPTURE_CONFLICT");
  const retained=accumulator.finish({mode:"scroll-pass"});assert.equal(retained.paragraphCount,4);assert.equal(retained.capture.observedParagraphs,4);
  assert.doesNotMatch(retained.document.body.textContent,/Paragraph 0|A conflicting version/);
});
test("An unresolved conflict returns a clearly incomplete current view even when its count matches Word",async()=>{
  const f=virtualFixture();let calls=0;const descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");
  f.doc.body.appendChild(el(f.doc,"button",{"aria-label":"20 words"},"20 words"));
  Object.defineProperty(f.scroller,"scrollTop",{...descriptor,set:value=>{if(++calls===2)f.entries[1].text="Different exposed paragraph";descriptor.set(value);}});
  const report=await f.adapter.scanWordDocument(options,fastCapture);assert.equal(report.error,undefined);
  assert.equal(report.settings.wordOnline.capture.mode,"current-view");assert.equal(report.stats.words,20);assert.equal(report.settings.wordOnline.wordCountInWord,20);
  assert.match(report.notes,/Only the current view was checked/);assert.match(report.notes,/incomplete/);assert.doesNotMatch(report.notes,/Leave the document idle/);
  const details=f.adapter.diagnostics().summary.lastScanCapture.conflict;assert.equal(details.kind,"text");assert.ok(details.previousCharacters>0);assert.ok(details.currentCharacters>0);
  assert.notEqual(details.paragraphIdentity,'["p-1","e-1"]');assert.equal(f.scroller.scrollTop,400);
  const ctx=vm.createContext({truncatedFindingRules:()=>[]});vm.runInContext(shipped("findingCoverageText"),ctx);assert.equal(ctx.findingCoverageText(report),report.notes);
});
test("A current-view fallback chooses one editable copy without joining conflicting versions",async()=>{
  const f=fixture();
  f.area.appendChild(el(f.doc,"p",{class:"ParagraphTextContent",paraid:"same",paraeid:"instance"},"Cached fragment"));
  f.area.appendChild(el(f.doc,"p",{class:"Paragraph",paraid:"same",paraeid:"instance"},"Editable fragment"));
  const report=await f.adapter.scanWordDocument(options,fastCapture);assert.equal(report.error,undefined);
  assert.equal(report.settings.wordOnline.capture.fallbackParagraphs.preferredGroups,1);assert.match(report.notes,/incomplete/);
  assert.match(f.scannedDoc.body.textContent,/Editable fragment/);assert.doesNotMatch(f.scannedDoc.body.textContent,/Cached fragment/);
});
test("Ambiguous cache fragments are omitted from a current-view fallback with an explicit warning",async()=>{
  const f=fixture();for(const text of ["First conflicting fragment","Second conflicting fragment"])f.area.appendChild(el(f.doc,"p",{class:"ParagraphTextContent",paraid:"same",paraeid:"instance"},text));
  const report=await f.adapter.scanWordDocument(options,fastCapture);assert.equal(report.error,undefined);
  assert.equal(report.settings.wordOnline.capture.fallbackParagraphs.omittedGroups,1);assert.match(report.notes,/omitted/);
  assert.doesNotMatch(f.scannedDoc.body.textContent,/conflicting fragment/);
});
test("A fully ambiguous view stays unavailable and records diagnostics without blaming document activity",async()=>{
  const f=fixture();f.area.replaceChildren();
  for(const text of ["First fragment","Second fragment"])f.area.appendChild(el(f.doc,"p",{class:"ParagraphTextContent",paraid:"one",paraeid:"instance"},text));
  const report=await f.adapter.scanWordDocument(options,fastCapture);assert.match(report.error,/conflicting copies/);assert.doesNotMatch(report.error,/Copy Word details/);
  assert.doesNotMatch(report.error,/idle|editing|Wait/);assert.equal(report.stats,undefined);
  assert.equal(f.adapter.diagnostics().summary.lastScanCapture.mode,"unavailable");
});
test("A failed Word scan opens Page details for diagnostics without an inline Copy Word details button",()=>{
  const elements=new Proxy({}, {get:(target,key)=>target[key]||(target[key]={hidden:true,textContent:"",focus:()=>{}})});
  const ctx=vm.createContext({URL,elements,state:{activeTab:{url:options.pageUrlOverride},activeReport:null},document:{querySelectorAll:()=>[],querySelector:()=>null},workspaceSurface:false});
  for(const name of ["isWordOnlineTab","showCurrentState","openWordErrorPageDetails","renderPageDetails","renderReviewView"])vm.runInContext(shipped(name),ctx);
  ctx.showCurrentState("error","Capture failed");assert.equal(elements["word-error-page-details"].hidden,false);
  ctx.openWordErrorPageDetails();assert.equal(ctx.state.reviewView,"details");assert.equal(elements["current-results"].hidden,false);assert.equal(elements["page-details-panel"].hidden,false);
  assert.equal(elements["word-troubleshooting"].hidden,false);assert.equal(elements["findings-review-tab"].disabled,true);
  ctx.state.activeTab.url="https://example.com/";ctx.showCurrentState("error","Page failed");assert.equal(elements["word-error-page-details"].hidden,true);
});

function splitParagraphFixture(prefix="a ".repeat(274)+"end",suffix="utilize "+"b ".repeat(100)+"next") {
  const f=fixture();f.area.replaceChildren();const scroller=el(f.doc,"div",{style:"overflow-y:auto"});f.area.appendChild(scroller);
  scroller.clientHeight=200;scroller.scrollHeight=1000;scroller.scrollLeft=0;
  scroller.getBoundingClientRect=()=>({top:0,bottom:200,height:200,left:0,right:600,width:600});
  let top=0;
  const render=()=>{
    const continuation=top>=400,y=continuation?700:0;
    const p=el(f.doc,"p",{class:"ParagraphTextContent CanvasCacheSaverIgnored",paraid:"continued",paraeid:"continued-instance"},continuation?suffix:prefix);
    p.getBoundingClientRect=()=>({top:y-top,bottom:y-top+100,height:100,left:0,right:500,width:500});
    scroller.replaceChildren(p);
  };
  Object.defineProperty(scroller,"scrollTop",{get:()=>top,set:value=>{top=Math.max(0,Math.min(800,value));render();}});
  scroller.scrollTop=400;
  return {...f,scroller,prefix,suffix};
}
test("The confirmed 551/212-character page split is one complete paragraph after collection",async()=>{
  const f=splitParagraphFixture();assert.equal(f.prefix.length,551);assert.equal(f.suffix.length,212);
  const collected=await f.adapter.helpers.collectDocument(fastCapture),p=collected.document.querySelector("p");
  assert.equal(collected.capture.mode,"scroll-pass");assert.equal(collected.paragraphCount,1);assert.equal(collected.capture.continuedParagraphs,1);
  assert.equal(collected.document.querySelectorAll("p").length,1);assert.equal(p.textContent,`${f.prefix} ${f.suffix}`);assert.equal(p.textContent.length,764);
  assert.equal(f.scroller.scrollTop,400);
});
test("A token in the continuation locates that physical fragment at its correct offset",async()=>{
  const f=splitParagraphFixture();const report=await f.adapter.scanWordDocument(options,fastCapture);assert.equal(report.error,undefined);
  const finding=report.issues.find(i=>i.ruleId==="complex-phrase");assert.equal(finding.wordMatchIndex,0);assert.equal(finding.selectors.length,1);assert.equal(finding.selectors[0],finding.selector);
  const located=await f.adapter.locateCollected(finding.selectors,{matchText:"utilize",sourceMatchIndex:finding.wordMatchIndex});assert.equal(located.status,"ok");assert.equal(located.exact,true);
  assert.equal(f.scroller.querySelector("p").textContent,f.suffix);assert.equal(f.scroller.querySelector("p").scrolled,true);f.adapter.clearHighlights();
});
test("A whole continued-paragraph finding retains both physical locations without a viewport box",async()=>{
  const f=splitParagraphFixture(),scan=f.context.BCWebStyleGuideChecker.scanPage;
  f.context.BCWebStyleGuideChecker.scanPage=(...args)=>{const report=scan(...args),p=args[0].querySelector("p");report.issues.push({ruleId:"section-reading-level",selector:`#${p.id}`,selectors:[`#${p.id}`],severity:"review",automaticStatus:"open",evidence:"Estimated reading grade: 10"});return report;};
  const report=await f.adapter.scanWordDocument(options,fastCapture),finding=report.issues.find(i=>i.ruleId==="section-reading-level");
  assert.equal(finding.selectors.length,2);assert.equal(finding.selectors.some(s=>/:0$/.test(s)),false);
  const located=await f.adapter.locateCollected(finding.selectors);assert.equal(located.status,"ok");assert.equal(located.loaded,1);assert.equal(located.total,2);f.adapter.clearHighlights();
});
test("Equal text in two separated fragments is retained twice within the same logical paragraph",async()=>{
  const f=splitParagraphFixture("The same words occur here.","The same words occur here.");
  const collected=await f.adapter.helpers.collectDocument(fastCapture);assert.equal(collected.paragraphCount,1);
  assert.equal(collected.document.querySelector("p").textContent,"The same words occur here. The same words occur here.");
});
test("A changing numbered footer is excluded using its actual declared Word style",async()=>{
  const f=virtualFixture(),descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");
  Object.defineProperty(f.scroller,"scrollTop",{...descriptor,set:value=>{
    descriptor.set(value);const page=Math.floor(f.scroller.scrollTop/200)+2;
    f.scroller.appendChild(el(f.doc,"p",{class:"Paragraph",paraid:"footer",paraeid:"same-footer-instance"},el(f.doc,"span",{class:"NormalTextRun","data-ccp-parastyle":"footer"},`Sample content strategy ${page} | Page`)));
  }});f.scroller.scrollTop=400;
  const report=await f.adapter.scanWordDocument(options,fastCapture);assert.equal(report.error,undefined);assert.equal(report.settings.wordOnline.capture.mode,"scroll-pass");
  assert.equal(report.settings.wordOnline.paragraphCount,10);assert.equal(report.stats.words,50);assert.equal(report.settings.wordOnline.pageFurnitureExcluded,true);
  assert.doesNotMatch(f.adapter.extractWordContent().document.body.textContent,/content strategy|Page/);
  const details=f.adapter.diagnostics();assert.equal(details.summary.pageFurnitureParagraphsExcluded,1);assert.ok(details.paragraphs.some(p=>p.sample.includes("content strategy")&&!p.included));
});
test("A body heading mentioning a header or footer is retained; explicit page furniture is excluded",()=>{
  const f=fixture();f.heading.textContent="Write the page header and footer";
  f.area.appendChild(el(f.doc,"p",{class:"ParagraphTextContent","data-style-name":"Header"},"A running page header"));
  const extracted=f.adapter.extractWordContent();assert.match(extracted.document.body.textContent,/Write the page header and footer/);assert.doesNotMatch(extracted.document.body.textContent,/A running page header/);
});
test("Overlapping changed text and unmeasurable fragments still reject combination",()=>{
  const f=splitParagraphFixture(),accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);f.scroller.scrollTop=0;accumulator.add(f.adapter.extractWordContent());
  const p=f.scroller.querySelector("p");p.textContent="An actual changed version";
  assert.throws(()=>accumulator.add(f.adapter.extractWordContent()),error=>error.code==="WORD_CAPTURE_CONFLICT");
  p.getBoundingClientRect=()=>({top:700,bottom:700,height:0,width:500,left:0,right:500});
  assert.throws(()=>accumulator.add(f.adapter.extractWordContent()),error=>error.code==="WORD_CAPTURE_CONFLICT");
});
test("Continued fragments with intervening body content remain separate with a structure warning",()=>{
  const f=splitParagraphFixture(),accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  f.scroller.scrollTop=0;accumulator.add(f.adapter.extractWordContent());
  const between=el(f.doc,"p",{class:"ParagraphTextContent",paraid:"other",paraeid:"other-instance"},"Another body paragraph");
  between.getBoundingClientRect=()=>({top:300,bottom:350,height:50,left:0,right:500,width:500});f.scroller.appendChild(between);accumulator.add(f.adapter.extractWordContent());
  f.scroller.scrollTop=700;accumulator.add(f.adapter.extractWordContent());
  const collected=accumulator.finish({mode:"scroll-pass"});assert.equal(collected.capture.structureUnverified,true);
  assert.equal(collected.capture.separateGroups.length,1);assert.equal(collected.document.querySelectorAll("p").length,3);
  assert.match(collected.document.body.textContent,/Another body paragraph/);
});
test("Simultaneously exposed identical fragments survive deduplication without multiplying on reread",()=>{
  const f=splitParagraphFixture("Repeated words.","Repeated words.");
  const make=y=>{const p=el(f.doc,"p",{class:"ParagraphTextContent",paraid:"continued",paraeid:"continued-instance"},"Repeated words.");p.getBoundingClientRect=()=>({top:y-f.scroller.scrollTop,bottom:y-f.scroller.scrollTop+100,height:100,width:500,left:0,right:500});return p;};
  f.scroller.replaceChildren(make(0),make(700));const accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  const extracted=f.adapter.extractWordContent();assert.equal(extracted.paragraphCount,2);accumulator.add(extracted);accumulator.add(f.adapter.extractWordContent());
  const collected=accumulator.finish({mode:"scroll-pass"});assert.equal(collected.paragraphCount,1);assert.equal(collected.document.querySelector("p").textContent,"Repeated words. Repeated words.");
});
test("A continued list paragraph remains one list item rather than creating another list introduction",async()=>{
  const f=splitParagraphFixture();const descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");
  // The Word list marker is present only on the first page fragment.
  const extract=f.adapter.extractWordContent;
  const accumulator=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  f.scroller.scrollTop=0;const p=f.scroller.querySelector("p");p.insertBefore(el(f.doc,"span",{class:"ListMarker"},"\uf0b7"),p.childNodes[0]);accumulator.add(extract());
  descriptor.set(700);accumulator.add(extract());const collected=accumulator.finish({mode:"scroll-pass"});
  assert.equal(collected.document.querySelectorAll("ul").length,1);assert.equal(collected.document.querySelectorAll("li").length,1);
  assert.equal(collected.document.querySelector("li").textContent,`${f.prefix} ${f.suffix}`);
});
test("A hyphenated continuation joins without an invented space",async()=>{
  const f=splitParagraphFixture("re-   ","enrol in benefits");const collected=await f.adapter.helpers.collectDocument(fastCapture);
  assert.equal(collected.document.querySelector("p").textContent,"re-enrol in benefits");
});

function repeatedTableFixture() {
  const f=virtualFixture();let generation=0;
  const render=(ids=[1,2],prefix="first",changed=false)=>{
    const para=(key,text,y)=>{const p=el(f.doc,"p",{class:"ParagraphTextContent",paraid:key,paraeid:`instance-${key}`},text);p.getBoundingClientRect=()=>({top:y-f.scroller.scrollTop,bottom:y-f.scroller.scrollTop+20,height:20,left:10,right:510,width:500});return p;};
    const cell=(key,text,y,tag="td",attrs={})=>el(f.doc,tag,{"data-box-id":`${prefix}-${key}`,...attrs},para(`${prefix}-${key}`,text,y));
    const row=(key,y)=>el(f.doc,"tr",{"data-box-id":`render-${++generation}`,class:generation%2?"TableRow":"TableRow InactiveRowBoxRendering"},cell(`id-${key}`,`Item ${key}`,y,"td",{headers:`${prefix}-head`}),cell(`body-${key}`,`Details ${key}`,y));
    const table=el(f.doc,"table",{class:"Table Ltr TableWordWrap"},el(f.doc,"caption",{},"Sources"),el(f.doc,"thead",{},el(f.doc,"tr",{"data-box-id":`render-${++generation}`},cell("head",changed?"Changed ID":"ID",30+generation*100,"th",{id:`${prefix}-head`,scope:"col",colspan:"2"}))),el(f.doc,"tbody",{},...ids.map(key=>row(key,200+key*100))));
    f.scroller.replaceChildren(table);return table;
  };
  return {...f,renderTable:render};
}
test("Repeated Word table headers combine by stable cell identity when rendered row boxes change",()=>{
  const f=repeatedTableFixture(),a=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  f.renderTable([1,2]);a.add(f.adapter.extractWordContent());f.renderTable([2,3]);a.add(f.adapter.extractWordContent());
  const collected=a.finish({mode:"scroll-pass"}),doc=collected.document;
  assert.equal(doc.querySelectorAll("table").length,1);assert.equal(doc.querySelectorAll("tr").length,4);assert.equal(doc.querySelectorAll("th").length,1);
  assert.equal(collected.paragraphCount,7);assert.equal(collected.capture.reconstructedTables,1);assert.equal(doc.querySelector("caption").textContent,"Sources");
  const header=doc.querySelector("th");assert.equal(header.getAttribute("scope"),"col");assert.equal(header.getAttribute("colspan"),"2");
  for(const cell of doc.querySelectorAll("td[headers]"))assert.equal(cell.getAttribute("headers"),header.id);
  for(const n of [1,2,3])assert.equal(doc.querySelectorAll("p").filter(p=>p.textContent===`Details ${n}`).length,1);
});
test("Tables with identical header wording and different cell identifiers stay separate",()=>{
  const f=repeatedTableFixture(),a=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  f.renderTable([1],"one");a.add(f.adapter.extractWordContent());f.renderTable([2],"two");a.add(f.adapter.extractWordContent());
  const doc=a.finish({mode:"scroll-pass"}).document;assert.equal(doc.querySelectorAll("table").length,2);assert.equal(doc.querySelectorAll("th").length,2);
});
test("Meaningful wording changes in a repeated table cell still reject the view atomically",()=>{
  const f=repeatedTableFixture(),a=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  f.renderTable([1]);a.add(f.adapter.extractWordContent());f.renderTable([2],"first",true);
  assert.throws(()=>a.add(f.adapter.extractWordContent()),error=>error.code==="WORD_CAPTURE_CONFLICT"&&error.details.kind==="text");
  const doc=a.finish({mode:"scroll-pass"}).document;assert.doesNotMatch(doc.body.textContent,/Changed ID|Details 2/);assert.equal(doc.querySelectorAll("tr").length,2);
});
test("A richer exposure of the same table row retains additional identified paragraphs",()=>{
  const f=repeatedTableFixture(),a=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  f.renderTable([1]);a.add(f.adapter.extractWordContent());const table=f.renderTable([1]);
  table.querySelector("tbody td").appendChild(el(f.doc,"p",{class:"ParagraphTextContent",paraid:"extra",paraeid:"extra-instance"},"Additional cell wording"));
  a.add(f.adapter.extractWordContent());const collected=a.finish({mode:"scroll-pass"});assert.match(collected.document.body.textContent,/Additional cell wording/);assert.equal(collected.document.querySelectorAll("tr").length,2);
});
test("Explicit header/footer story containers are excluded without guessing from paragraph words or classes",()=>{
  const f=fixture();f.area.appendChild(el(f.doc,"div",{class:"PageHeader"},el(f.doc,"p",{class:"ParagraphTextContent"},"Running title")));
  f.area.appendChild(el(f.doc,"div",{"data-story-type":"footer"},el(f.doc,"p",{class:"ParagraphTextContent"},"Page field")));
  f.area.appendChild(el(f.doc,"p",{class:"ParagraphTextContent Header"},"Authored paragraph"));
  f.area.appendChild(el(f.doc,"table",{class:"Header"},el(f.doc,"tr",{},el(f.doc,"td",{class:"Header"},el(f.doc,"p",{class:"ParagraphTextContent"},"Authored table cell")))));
  const text=f.adapter.extractWordContent().document.body.textContent;assert.doesNotMatch(text,/Running title|Page field/);assert.match(text,/Authored paragraph/);assert.match(text,/Authored table cell/);
});
test("Switching windows or browser tabs does not abort collection; document editing and navigation do",()=>{
  const stops=fixture().adapter.helpers.captureKeydown;
  for(const event of [{key:"Alt"},{key:"Control"},{key:"Meta"},{key:"Shift"},{key:"Tab",altKey:true},{key:"Tab",ctrlKey:true},{key:"l",ctrlKey:true},{key:"2",ctrlKey:true},{key:"c",ctrlKey:true}])assert.equal(stops(event),false,JSON.stringify(event));
  for(const event of [{key:"a"},{key:"a",ctrlKey:true},{key:"Backspace"},{key:"ArrowDown"},{key:"Tab"},{key:"Enter"},{key:"v",ctrlKey:true},{key:"x",ctrlKey:true}])assert.equal(stops(event),true,JSON.stringify(event));
});
function visibilityFixture(f=virtualFixture()) {
  const listeners=new Map();f.doc.hidden=false;f.doc.visibilityState="visible";
  f.doc.addEventListener=(name,fn)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);};
  f.doc.removeEventListener=(name,fn)=>listeners.get(name)?.delete(fn);
  const visibility=hidden=>{f.doc.hidden=hidden;f.doc.visibilityState=hidden?"hidden":"visible";for(const fn of Array.from(listeners.get("visibilitychange")||[]))fn();};
  return {...f,listeners,visibility};
}
async function until(check,timeout=2000) {const end=Date.now()+timeout;while(!check()&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,2));assert.ok(check(),"Expected state before timeout");}
test("A hidden Word tab pauses, excludes paused time, and resumes at its pending position",async()=>{
  const f=visibilityFixture(),scan=f.adapter.scanWordDocument(options,{...fastCapture,timeoutMs:1000,settleMs:12});
  await until(()=>f.adapter.getScanProgress().views>=1);f.visibility(true);await until(()=>f.adapter.getScanProgress().phase==="paused");
  const views=f.adapter.getScanProgress().views;f.scroller.scrollTop=800;
  await new Promise(resolve=>setTimeout(resolve,350));assert.equal(f.adapter.getScanProgress().views,views);assert.equal(f.adapter.getScanProgress().running,true);
  f.visibility(false);const report=await scan;assert.equal(report.error,undefined);assert.equal(report.settings.wordOnline.paragraphCount,10);
  const capture=report.settings.wordOnline.capture;assert.ok(capture.pausedMs>=340);assert.ok(capture.collectionMs<1000);assert.ok(capture.elapsedMs>=350);
  assert.equal(f.scroller.scrollTop,400);assert.equal(f.listeners.get("visibilitychange").size,0);assert.equal(f.events.size,0);
});
test("Cancellation wakes an initially hidden Word scan and removes its visibility listener",async()=>{
  const f=visibilityFixture();f.visibility(true);const pending=f.adapter.scanWordDocument(options,fastCapture);
  await until(()=>f.adapter.getScanProgress().phase==="paused");f.adapter.cancelScan();
  const report=await pending;assert.equal(report.cancelled,true);assert.equal(f.adapter.getScanProgress().running,false);assert.equal(f.listeners.get("visibilitychange").size,0);
});
test("Cancellation also releases a scan paused after collecting some Word views",async()=>{
  const f=visibilityFixture(),pending=f.adapter.scanWordDocument(options,{...fastCapture,settleMs:12});
  await until(()=>f.adapter.getScanProgress().views>=1);f.visibility(true);await until(()=>f.adapter.getScanProgress().phase==="paused");f.adapter.cancelScan();
  const report=await pending;assert.equal(report.cancelled,true);assert.equal(f.scroller.scrollTop,400);assert.equal(f.listeners.get("visibilitychange").size,0);assert.equal(f.events.size,0);
});
test("The side panel keeps the pending scan and completed report attached to the original Word tab",async()=>{
  const sourceTab={id:42,url:options.pageUrlOverride},otherTab={id:99,url:"https://example.com"};let complete,calledTab,tabLookups=0,returnedTab;
  const elements=new Proxy({}, {get:(target,key)=>target[key]||(target[key]={})});
  const state={activeTab:sourceTab,reports:{},exceptions:[],notes:{},decisions:{}};
  const noop=()=>{},promise=async()=>{};
  const ctx=vm.createContext({state,elements,URL,Set,workspaceSurface:false,
    ensurePreviewCanRun:async()=>true,currentReviewTab:async()=>sourceTab,currentTab:async()=>{tabLookups++;return otherTab;},
    isScannableUrl:()=>true,requestWordPagePermission:async()=>true,requestPagePermission:async()=>true,selectedSettings:()=>({exclusions:[]}),
    clearPageOverlays:promise,saveDomainSettings:promise,reportKey:url=>url,
    scanTab:async id=>{calledTab=id;return new Promise(resolve=>complete=resolve);},saveNavigation:promise,
    showToast:noop,showCurrentState:noop,setReviewOrder:noop,storeReport:promise,renderCurrentReport:noop,formatDate:()=>"today",
    readableScanError:error=>{throw error;},chrome:{tabs:{update:async id=>{returnedTab=id;}}}
  });
  for(const name of ["isWordOnlineTab","scanCurrentPage","syncActiveTab","updateReturnButton","returnToReview"])vm.runInContext(shipped(name),ctx);
  const pending=ctx.scanCurrentPage();await until(()=>!!complete);assert.equal(calledTab,42);assert.equal(state.currentWordScan.tab.id,42);
  await ctx.syncActiveTab();assert.equal(tabLookups,0);assert.equal(state.activeTab.id,42);assert.equal(elements["return-review-button"].textContent,"Return to Word");
  await ctx.returnToReview();assert.equal(returnedTab,42);
  // Even an unrelated async callback changing activeTab cannot relabel this report.
  state.activeTab=otherTab;complete({page:{url:sourceTab.url},settings:{wordOnline:{}},issues:[]});await pending;
  assert.equal(state.lastReviewTabId,42);assert.equal(state.activePageKey,sourceTab.url);assert.equal(state.currentWordScan,null);assert.equal(state.wordScanReturnTabId,42);
});
test("Separate unconfirmed paragraph blocks keep a concise warning without a diagnostic checklist task",()=>{
  const f=splitParagraphFixture(),a=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  f.scroller.scrollTop=0;a.add(f.adapter.extractWordContent());f.scroller.appendChild(el(f.doc,"p",{class:"ParagraphTextContent",paraid:"between",paraeid:"between"},"Other body content"));a.add(f.adapter.extractWordContent());
  f.scroller.scrollTop=700;a.add(f.adapter.extractWordContent());const report=f.adapter.scanWordContent(options,a.finish({mode:"scroll-pass"}));
  assert.equal(report.error,undefined);assert.match(report.notes,/separate blocks/);assert.equal(report.manualChecks.some(item=>/^word-grouping-/.test(item.id||"")),false);
});
test("Two simultaneously exposed page fragments of one Word table deduplicate their repeated header",()=>{
  const f=repeatedTableFixture(),first=f.renderTable([1]);first.remove();const second=f.renderTable([2]);f.scroller.replaceChildren(first,second);
  const a=f.adapter.helpers.createCaptureAccumulator(f.scroller);a.add(f.adapter.extractWordContent());
  const collected=a.finish({mode:"scroll-pass"});assert.equal(collected.document.querySelectorAll("table").length,1);assert.equal(collected.document.querySelectorAll("tr").length,3);assert.equal(collected.paragraphCount,5);
});
test("Incompatible partial table rows still reject combination without discarding the accepted row",()=>{
  const f=repeatedTableFixture(),a=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  const extra=key=>el(f.doc,"p",{class:"ParagraphTextContent",paraid:key,paraeid:`${key}-instance`},key);
  f.renderTable([1]).querySelector("tbody td").appendChild(extra("first-only"));a.add(f.adapter.extractWordContent());
  f.renderTable([1]).querySelector("tbody td").appendChild(extra("second-only"));
  assert.throws(()=>a.add(f.adapter.extractWordContent()),error=>error.code==="WORD_CAPTURE_CONFLICT"&&error.details.kind==="table-row");
  const doc=a.finish({mode:"scroll-pass"}).document;assert.match(doc.body.textContent,/first-only/);assert.doesNotMatch(doc.body.textContent,/second-only/);
});
test("Collected table findings cannot reconnect to a different cell reusing the same paragraph identity",()=>{
  const f=repeatedTableFixture(),a=f.adapter.helpers.createCaptureAccumulator(f.scroller);f.renderTable([1]);a.add(f.adapter.extractWordContent());
  const collected=a.finish({mode:"scroll-pass"}),report=f.adapter.scanWordContent(options,collected),selector=report.issues[0].selector;
  assert.equal(f.adapter.locate([selector]).status,"ok");f.adapter.clearHighlights();
  f.renderTable([1],"different");const p=f.scroller.querySelector("th p");p.setAttribute("paraid","first-head");p.setAttribute("paraeid","instance-first-head");
  assert.equal(f.adapter.locate([selector]).status,"stale");
});

// Models an unchanged native table cell briefly exposed with a different
// sibling-cell identity. Its paragraph text/IDs stay fixed throughout.
function structureRetryFixture({ persistent=false, secondConflict=false }={}) {
  const f=virtualFixture(),descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");
  const timers=[];let starts=0,first=true;
  const makeCell=(key,text)=>{
    const p=el(f.doc,"p",{class:"ParagraphTextContent",paraid:key,paraeid:`${key}-instance`},text);
    p.getBoundingClientRect=()=>({top:75-f.scroller.scrollTop,bottom:104-f.scroller.scrollTop,height:29,left:0,right:337,width:337});
    return el(f.doc,"td",{"data-box-id":key},p);
  };
  const table=()=>{
    const target=makeCell("target-cell","Agricultural and commodity boards"),sibling=makeCell("sibling-cell","Other categories");
    const top=f.scroller.scrollTop;
    if(top===0)starts++;
    if(top>=150&&top<300&&(persistent||first)){
      sibling.setAttribute("data-box-id","transient-sibling");
      if(first&&!persistent){first=false;timers.push(setTimeout(()=>sibling.setAttribute("data-box-id","sibling-cell"),100));}
    } else if(secondConflict&&top>=300&&top<400)sibling.setAttribute("data-box-id","another-transient-sibling");
    f.scroller.appendChild(el(f.doc,"table",{},el(f.doc,"tbody",{},el(f.doc,"tr",{},target,sibling))));
  };
  Object.defineProperty(f.scroller,"scrollTop",{...descriptor,set:value=>{descriptor.set(value);table();}});
  return {...f,starts:()=>starts,cleanup:()=>timers.forEach(clearTimeout)};
}
test("One automatic retry of a transient table structure conflict retains prior views without restarting the scan",async()=>{
  const f=structureRetryFixture();
  try {
    const collected=await f.adapter.helpers.collectDocument(fastCapture);assert.equal(collected.capture.mode,"scroll-pass");assert.equal(collected.paragraphCount,12);
    assert.equal(collected.capture.retries.length,1);assert.equal(collected.capture.retries[0].recovered,true);assert.equal(f.starts(),1);
    const conflict=collected.capture.retries[0].conflict;assert.equal(conflict.previousTextIdentity,conflict.currentTextIdentity);assert.equal(conflict.previousTable.cellIdentity,conflict.currentTable.cellIdentity);
    assert.notDeepEqual(conflict.previousTable.rowCells,conflict.currentTable.rowCells);
    assert.doesNotMatch(JSON.stringify(conflict),/target-cell|sibling-cell/);
    assert.equal(collected.document.querySelectorAll("table").length,1);assert.equal(f.scroller.scrollTop,400);assert.equal(f.events.size,0);
    for(const entry of f.entries)assert.match(collected.document.body.textContent,new RegExp(entry.text));
  } finally {f.cleanup();}
});
test("A persistent table structure conflict gets one retry and remains an explicitly incomplete current-view review",async()=>{
  const f=structureRetryFixture({persistent:true});
  try {
    const report=await f.adapter.scanWordDocument(options,fastCapture);assert.equal(report.error,undefined);
    assert.equal(report.settings.wordOnline.capture.mode,"current-view");assert.match(report.notes,/Treat this review as incomplete/);assert.doesNotMatch(report.notes,/automatic retry|Copy Word details/);
    const panelVM=vm.createContext({truncatedFindingRules:()=>[]});vm.runInContext(shipped("findingCoverageText"),panelVM);assert.equal(panelVM.findingCoverageText(report),report.notes);
    assert.equal(report.settings.wordOnline.capture.retries.length,1);assert.equal(report.settings.wordOnline.capture.retries[0].recovered,false);assert.equal(f.starts(),1);
    assert.equal(f.adapter.diagnostics().summary.lastScanCapture.retries.length,1);assert.equal(f.scroller.scrollTop,400);assert.equal(f.events.size,0);
  } finally {f.cleanup();}
});
test("A later conflict cannot trigger a second automatic retry in the same scan",async()=>{
  const f=structureRetryFixture({secondConflict:true});
  try {
    const collected=await f.adapter.helpers.collectDocument(fastCapture);assert.equal(collected.capture.mode,"current-view");assert.equal(collected.capture.retries.length,1);assert.equal(collected.capture.retries[0].recovered,true);
  } finally {f.cleanup();}
});
test("Wording conflicts do not trigger the rendering-only automatic retry",async()=>{
  const f=virtualFixture(),descriptor=Object.getOwnPropertyDescriptor(f.scroller,"scrollTop");let sets=0;
  Object.defineProperty(f.scroller,"scrollTop",{...descriptor,set:value=>{if(++sets===2)f.entries[1].text="Changed document wording";descriptor.set(value);}});
  const collected=await f.adapter.helpers.collectDocument(fastCapture);assert.equal(collected.capture.conflict.kind,"text");assert.equal(collected.capture.retries.length,0);
});
test("Cancellation during the automatic retry restores the viewport and leaves no active capture",async()=>{
  const f=structureRetryFixture({persistent:true});
  try {
    const pending=f.adapter.scanWordDocument(options,fastCapture);await until(()=>f.adapter.getScanProgress().phase==="retrying");f.adapter.cancelScan();
    const report=await pending;assert.equal(report.cancelled,true);assert.equal(f.adapter.getScanProgress().running,false);assert.equal(f.scroller.scrollTop,400);assert.equal(f.events.size,0);
  } finally {f.cleanup();}
});
test("The side panel states visibility and editing limits plainly and exposes the automatic retry phase",async()=>{
  let poll,finished,phase="reading";
  const label={textContent:""},button={hidden:true,addEventListener:()=>{},removeEventListener:()=>{}};
  const ctx=panelContext({elements:{"current-loading":{hidden:false},"current-loading-message":label,"cancel-word-scan":button},
    setInterval:fn=>{poll=fn;return 1;},clearInterval:()=>{},chrome:{tabs:{get:async()=>({url:options.pageUrlOverride,title:"Draft"})},scripting:{executeScript:async call=>{
      if(call.target.allFrames)return [{frameId:17,result:{paragraphs:4}}];if(call.files)return [];
      if(call.func.toString().includes("getScanProgress"))return [{result:{running:true,phase,percent:55}}];
      return new Promise(resolve=>{finished=resolve;});
    }}}});
  const pending=ctx.scanWordOnlineTab(4,{});await until(()=>!!finished);await poll();
  assert.equal(label.textContent,"Reading Word: 55%. Scanning pauses while Word is hidden. Do not use the document while the file is scanning.");
  phase="retrying";await poll();assert.match(label.textContent,/Retrying this view once/);assert.doesNotMatch(label.textContent,/switch away/);
  phase="paused";await poll();assert.match(label.textContent,/paused while Word is hidden/);
  finished([{result:{error:"Cancelled",cancelled:true}}]);await assert.rejects(pending,error=>error.wordScanCancelled===true);
});
test("An automatic retry pauses while Word is hidden and then resumes without spending another retry",async()=>{
  const f=visibilityFixture(structureRetryFixture());
  try {
    const pending=f.adapter.scanWordDocument(options,fastCapture);await until(()=>f.adapter.getScanProgress().phase==="retrying");
    f.visibility(true);await until(()=>f.adapter.getScanProgress().phase==="paused");assert.equal(f.adapter.getScanProgress().running,true);
    f.scroller.scrollTop=800;f.visibility(false);const report=await pending;
    assert.equal(report.error,undefined);assert.equal(report.settings.wordOnline.capture.mode,"scroll-pass");assert.equal(report.settings.wordOnline.paragraphCount,12);
    assert.equal(report.settings.wordOnline.capture.retries.length,1);assert.equal(report.settings.wordOnline.capture.retries[0].recovered,true);
    assert.equal(f.scroller.scrollTop,400);assert.equal(f.listeners.get("visibilitychange").size,0);
  } finally {f.cleanup();}
});

require("../checker-core.js");
const actualLanguageWords=globalThis.BCWebStyleGuideChecker.helpers.words;
test("Word's display estimate keeps compound words, dotted references and abbreviations intact",()=>{
  const f=fixture();f.area.replaceChildren(f.para);f.para.textContent="TOL-MAT 04.0372 B.C. pre-placement mother’s A/B T&C 1,234 v0.3";
  const extracted=f.adapter.extractWordContent(),counts=f.adapter.helpers.documentWordCounts(extracted.document,"",actualLanguageWords,extracted.sources);
  assert.equal(counts.capturedWords,9);assert.equal(counts.analysisWords,17);assert.equal(counts.punctuationDifference,8);assert.equal(counts.approximate,true);
  assert.equal(actualLanguageWords("TOL-MAT").length,2);assert.equal(actualLanguageWords("04.0372").length,2);
});
test("The reported 2796/3074 totals can occur from punctuation alone without duplicating text",()=>{
  const f=fixture();f.area.replaceChildren(f.para);f.para.textContent="ordinary ".repeat(2518)+"part-time ".repeat(278);
  const before=serialize(f.doc.body),extracted=f.adapter.extractWordContent(),counts=f.adapter.helpers.documentWordCounts(extracted.document,"",actualLanguageWords,extracted.sources);
  assert.equal(counts.capturedWords,2796);assert.equal(counts.analysisWords,3074);assert.equal(counts.possibleDuplicateGroups,0);
  assert.equal(extracted.document.querySelectorAll("p").length,1);assert.equal(extracted.document.querySelector("p").textContent,f.para.textContent);assert.deepEqual(serialize(f.doc.body),before);
});
test("Word count statistics change independently of readability and the checked source text",()=>{
  const f=fixture();f.area.replaceChildren(f.para);f.para.textContent="Please utilize part-time enrolment in B.C.";
  const scan=f.context.BCWebStyleGuideChecker.scanPage;let checkedText;
  f.context.BCWebStyleGuideChecker.helpers={words:actualLanguageWords};
  f.context.BCWebStyleGuideChecker.scanPage=(...args)=>{checkedText=args[0].querySelector("p").textContent;const report=scan(...args);report.stats={readingGrade:9.5,readingWords:9,sentences:1};return report;};
  const report=f.adapter.scanWordContent(options);assert.equal(report.stats.words,6);assert.equal(report.stats.wordAnalysisUnits,8);
  assert.equal(report.stats.readingGrade,9.5);assert.equal(report.stats.readingWords,9);assert.equal(report.stats.sentences,1);assert.equal(checkedText,f.para.textContent);
  assert.equal(report.settings.wordOnline.counting.approximate,true);assert.match(report.notes,/about 6 words/);
});
test("Repeated table paragraph identities in different captured cells remain visible and explicitly unverified",()=>{
  const f=repeatedTableFixture(),a=f.adapter.helpers.createCaptureAccumulator(f.scroller);
  f.renderTable([1],"one");a.add(f.adapter.extractWordContent());
  const table=f.renderTable([2],"two"),p=table.querySelector("th p");p.setAttribute("paraid","one-head");p.setAttribute("paraeid","instance-one-head");a.add(f.adapter.extractWordContent());
  const collected=a.finish({mode:"scroll-pass"});f.doc.body.appendChild(el(f.doc,"button",{"aria-label":"12 words"},"12 words"));
  const report=f.adapter.scanWordContent(options,collected),counts=report.settings.wordOnline.counting;
  assert.equal(counts.possibleDuplicateGroups,1);assert.equal(counts.duplicateExamples[0].sample,"ID");assert.equal(counts.duplicateExamples[0].copies,2);assert.equal(counts.possibleExtraWords,1);
  assert.equal(report.stats.words,12);assert.equal(collected.document.querySelectorAll("th").length,2);assert.match(report.notes,/paragraphs may be repeated/);assert.match(report.notes,/incomplete/);
  assert.equal(report.manualChecks.some(check=>check.id==="word-counted-duplicates"),false);assert.doesNotMatch(JSON.stringify(counts),/one-head|two-head/);
  const ctx=vm.createContext({truncatedFindingRules:()=>[]});vm.runInContext(shipped("findingCoverageText"),ctx);assert.equal(ctx.findingCoverageText(report),report.notes);
});
test("Identical wording in distinct authored paragraphs is neither removed nor called a duplicate",async()=>{
  const f=virtualFixture();const report=await f.adapter.scanWordDocument(options,fastCapture);
  assert.equal(report.settings.wordOnline.counting.possibleDuplicateGroups,0);assert.equal(report.stats.words,50);
  assert.equal(report.manualChecks.some(check=>check.id==="word-counted-duplicates"),false);
});
test("The final scan's two counting models and punctuation samples remain available after the viewport is restored",async()=>{
  const f=virtualFixture();f.entries[0].text="TOL-MAT 04.0372 https://example.com/private?access_token=secret";
  f.context.BCWebStyleGuideChecker.helpers={words:actualLanguageWords};
  const report=await f.adapter.scanWordDocument(options,fastCapture);assert.equal(report.error,undefined);assert.equal(f.scroller.scrollTop,400);
  const details=f.adapter.diagnostics(),counts=details.summary.lastScanCapture.counting;assert.equal(counts.capturedWords,report.stats.words);assert.ok(counts.analysisWords>counts.capturedWords);
  assert.ok(counts.punctuationExamples.some(item=>item.sample.includes("TOL-MAT")));assert.doesNotMatch(JSON.stringify(counts),/access_token=secret|https:\/\/example.com|p-0|e-0/);
});
test("A ten-percent count discrepancy is labelled incomplete in both Word and the side panel",()=>{
  const f=fixture(),ctx=vm.createContext({truncatedFindingRules:()=>[]});vm.runInContext(shipped("findingCoverageText"),ctx);
  for(const words of [3074,2518]){
    const report={stats:{words},settings:{wordOnline:{wordCountInWord:2796,capture:{mode:"scroll-pass"},counting:{approximate:true}}}};
    assert.match(f.adapter.helpers.wordCoverageText(report),/Treat this review as incomplete/);assert.equal(ctx.findingCoverageText(report),f.adapter.helpers.wordCoverageText(report));
  }
});
test("The count estimate respects selected-section boundaries and never counts a table cell's child twice",()=>{
  const f=fixture(),extracted=f.adapter.extractWordContent(),doc=extracted.document;
  const section=doc.querySelector("h2");const counts=f.adapter.helpers.documentWordCounts(doc,`#${section.id}`,actualLanguageWords,extracted.sources);
  assert.equal(counts.capturedWords,13);assert.equal(counts.analysisWords,13);assert.equal(counts.possibleDuplicateGroups,0);
});
test("Unicode compounds, contractions and dash-separated words use the declared display estimate",()=>{
  const f=fixture();f.area.replaceChildren(f.para);f.para.textContent="re\u2011enrol can’t cafe\u0301 a—b 12.5 2026/27 - •";
  const counts=f.adapter.helpers.documentWordCounts(f.adapter.extractWordContent().document,"",actualLanguageWords);
  assert.equal(counts.capturedWords,7);assert.equal(counts.approximate,true);
});
test("Word ignores saved section selections and restores the existing webpage section workflow on tab change",()=>{
  const elements=new Proxy({}, {get:(target,key)=>target[key]||(target[key]={hidden:false,textContent:"",append:()=>{},checked:false,disabled:false})});
  const state={activeTab:{url:options.pageUrlOverride},selectedSection:{selector:"bc-word:old-section:1",text:"Old section",level:"H2"},optionalChecks:{}};
  const ctx=vm.createContext({URL,state,elements,detectProfile:()=>"standard",isCmsLiteEditorUrl:()=>false,document:{querySelector:()=>({value:"content"})}});
  for(const name of ["isWordOnlineTab","selectedSettings","updateSettingsExplanation"])vm.runInContext(shipped(name),ctx);
  assert.equal(ctx.selectedSettings().sectionSelector,"");ctx.updateSettingsExplanation();assert.equal(state.selectedSection,null);
  assert.equal(elements["section-scan-control"].hidden,true);assert.equal(elements["choose-section-button"].disabled,true);assert.equal(elements["scope-note"].hidden,true);assert.equal(elements["scope-note"].textContent,"");
  state.activeTab.url="https://example.com/page";state.selectedSection={selector:"#section",text:"Web heading",level:"H2"};ctx.updateSettingsExplanation();
  assert.equal(elements["section-scan-control"].hidden,false);assert.equal(elements["choose-section-button"].disabled,false);assert.equal(ctx.selectedSettings().sectionSelector,"#section");
});
