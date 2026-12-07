# B.C. Web Style Guide Checker

[![Lifecycle: Maturing](https://img.shields.io/badge/Lifecycle-Maturing-007EC6)](https://github.com/bcgov/repomountie/blob/master/doc/lifecycle-badges.md)
[![Tests](https://github.com/bcgov/web-style-guide-checker/actions/workflows/tests.yml/badge.svg)](https://github.com/bcgov/web-style-guide-checker/actions/workflows/tests.yml)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

The B.C. Web Style Guide Checker is a Chrome and Microsoft Edge extension for reviewing webpages and Word documents in a browser against selected requirements and recommendations in the B.C. Web Style Guide.

See the [Word browser guide](WORD-BROWSER-TESTING.md) for document review instructions, supported checks and limitations.

The checker uses fixed rules to identify structural, readability, proofreading and selected accessibility issues. Findings help reviewers decide what needs attention.

The checker supports content review. It does not replace editorial, accessibility, legal, policy, service-design or user-research judgement.

## Features

- Reviews a webpage or Word document in a browser side panel
- Offers a focused, finding-by-finding review
- Reviews findings by issue type or in the order they appear on the page
- Separates authored CMS Lite content, including supported accordions and supplemental components, from shared templates
- Checks headings, links, documents, images, formatting, plain language and selected accessibility concerns
- Flags displayed page update dates as **Review** after one calendar year and **Fix** after three calendar years
- Reviews long paragraphs, substantial content without heading breaks and difficult sections as separate findings so page-wide averages do not hide them; alerts and supported accordions are analysed as separate content segments
- Includes a small high-confidence Proofreading category for obvious patterns without using AI or a general spelling service
- Reviews updated guidance for government names, headings, alt text, dates, times, measurements, currency, education terms and Canadian spelling
- Shows heading structure, content statistics and link information, plus published metadata for webpages
- Checks whether web links work when the reviewer grants website access; ordinary public checks are anonymous, while narrowly supported CMS Lite, QA, SharePoint and intranet checks can use the reviewer’s existing browser access
- Scans up to 100 pasted page addresses into one workbook
- Exports single-page and batch audit workbooks with a review summary, page-level attention profile, grouped issue views and one row per stored finding
- Saves exact, rule-specific allowed terms
- Keeps reports and review position across tabs and browser restarts
- Warns when a saved review belongs to an earlier page load
- Collects feedback notes locally and prepares an email for the reviewer to send

## Install the extension

1. Download and unzip the release package.
2. Open `chrome://extensions` or `edge://extensions`.
3. Turn on **Developer mode**.
4. Select **Load unpacked**.
5. Select the unzipped `web-style-guide-checker` folder.
6. Pin **B.C. Web Style Guide Checker**.

Select the extension icon to open the checker in the browser side panel.

## Review a page

1. Open the webpage you want to review.
2. Choose the review scope and select **Check page**.
3. Choose **By issue type** or **In page order**.
4. Select **Review issues** or choose an issue type.
5. Review each finding and record decisions as needed.

The extension follows the current finding on the webpage during side-panel review and keeps that highlight visible until you move to another finding or leave the review.

Use **Open full-page review** for a wider workspace. The larger workspace also contains batch scans and settings.

**Rescan page** returns to the scan-options screen with the previous choices selected so you can confirm or change the scope before checking the page again.

Choose **Export page results** below **Rescan page** in the checker menu to download or copy the current page's results. Select **Check links** above the issue list to start a separate link check. Link progress, results and controls are available under **Page details → Links and assets**.

## Review a Word document

1. Open the document in Word for the web in **Editing** mode and let it load.
2. Open the checker and select **Check page**. Allow access to the document site and Office editor if prompted.
3. Leave the document idle while the checker reads it. Do not edit, select text or scroll within Word during the scan.
4. Review findings and use **Show again on page** to return to their locations.
5. Open **Page details** for the heading outline, images, links, content statistics and manual review checklist.

The checker scrolls through the document as it reads. Scanning pauses while Word is hidden and resumes when you return. **Cancel Word scan** stops collection. Long documents can take longer to read.

Word reviews use document content as the scan scope. **Specific section**, colour contrast and saved excluded areas are unavailable for Word documents. The checker reviews browser content and cannot guarantee that every part of the file was available. It warns when a review is incomplete.

For supported checks, finding locations and troubleshooting, see the [Word browser guide](WORD-BROWSER-TESTING.md).

## CMS Lite pages

The extension recognizes these sites as CMS Lite:

- `cmslite.gov.bc.ca`
- `www2.gov.bc.ca`
- `www2.qa.gov.bc.ca`
- `intranet.gov.bc.ca`
- `intranet.qa.gov.bc.ca`

On published and QA pages, a CMS Lite content scan reviews the page title and authored page content. It also includes supported authored accordions, alerts, right-column and supplemental components that are present in the published page markup, including collapsed accordion content. Shared navigation, footer, breadcrumbs and generated template components are excluded. The delivered template and code can be included from **More scan options**.

On `cmslite.gov.bc.ca` editing screens, the checker scans non-empty CKEditor fields instead of the surrounding CMS interface. Findings identify the CMS Lite tab, repeated component when applicable and field, such as **Topic → Body** or **Alerts → Alert 1 → Message**. **Show on page** opens the matching CMS Lite tab and collapsed component before scrolling to and highlighting the editor. A published or QA scan is still useful for checks that depend on the final rendered page.

### Page update dates

Page scans check CMS Lite's displayed **Last updated** date, including when it sits outside the authored body. Other sites are supported when a standalone **Last updated** label immediately follows the H1 or its title wrappers. Recognized dates use a full English month name, such as **April 25, 2023**, or **YYYY-MM-DD**.

The checker uses the reviewer's current local date and raises one finding based on the displayed date's age:

- Up to and including one calendar year: no age finding
- Over one year, up to and including three calendar years: **Review**
- Over three calendar years: **Fix**

For a February 29 update, anniversaries fall on February 28 in non-leap years. Both findings show the displayed date and ask the reviewer to check the content and make any necessary updates. The severity reflects the maintenance priority; the displayed date alone does not establish whether the content is inaccurate. A page that crosses the three-year threshold receives a new **Fix** finding even if its earlier **Review** finding was resolved or ignored.

This check skips missing, hidden, invalid, ambiguous and future dates, CMS Lite editor fields and section-only scans. It uses visible page content, without requesting a page or relying on server modification dates.

## Excluded areas

Use **Checker menu → Excluded areas → Choose an area on the page** to skip a shared area outside your review responsibility. The picker starts at the nearest meaningful group, such as navigation, a section or a div containing several content blocks. It avoids jumping to the whole page. Point to an area and click, then adjust its boundary with **Select a larger area** or **Select a smaller area**. The picker shows the element name, such as `div#residentialleftnav`. **Reselect area** lets you choose again in the picker or save form while preserving your draft name and choices.

The picker uses bundled BC Sans. Drag **Move** to reposition it, click it to move to another corner, or focus it and use arrow keys. Keyboard users can focus the selected-element preview and use Up/Down to browse areas, Left/Right to move through the hierarchy, and Enter to select. Escape cancels and restores page interaction.

Enter a descriptive name, such as **Left navigation panel**. **Entire website** is selected first by default; **Only the page below** is the second option, with the actual address shown. Website scope uses the exact scheme, hostname and port. QA and live addresses remain separate. Page-only scope preserves query parameters and ignores fragments.

**Save and close** keeps your scan settings and saved results. **Save and add another** saves the first area and starts another selection. **Save and rescan** is also available when reviewing saved results. **Edit** changes a saved area's name, scope and link-check choice. **Add to review page** copies an exclusion from another page on the same site; if the area cannot be identified there, the picker asks you to select it. **Show area** and **Show all on page** highlight matching areas while keeping management open. Saving an edit returns to management. Its close button stays visible while scrolling.

**Exclude areas** appears below **Check colour contrast**. Turn it on to see saved area names; select a name to highlight it on the page, or choose **Choose or edit areas**. Turning it off includes those areas in the next single-page scan while keeping the saved exclusions. The choice is remembered with the site’s scan settings. Batch settings are separate.

The manager shows the review page address and its active exclusions, newest first. Exclusions for other pages, other websites and turned-off areas are in separate collapsed groups. Each compact row has a clickable name, scope and visible **Edit**, **Turn off/on** and **Remove** actions. **Edit** contains the element information, scope and link-check settings, and **Reselect area**; the list has no per-area dropdown. Selecting an already saved area opens its existing settings. Duplicate checks also recognize different selectors that identify the same element; existing disabled exclusions can be turned on again.

**Page details** places **Excluded areas (count)** beside the scan coverage information. Below **Reviewed findings**, **Review with excluded areas** rescans with saved excluded areas included. It keeps saved preferences and batch settings, labels the resulting report and its exports, and offers **Rescan with exclusions** to return to the usual scope. Other scan settings still apply.

Excluded content is removed from writing checks, reading measures, headings and image inventories. Links remain in the links inventory and in link checks by default, including in-page anchor checks. Select **Skip link checks in this area too** to skip those checks while retaining the inventory entries. A destination also linked from included content is still checked. Excluded headings and anchor destinations remain structural context. If no content remains in the review scope, the checker says so.

Matches are validated on each page. Position-dependent selections require unchanged content as well as the same structure. Missing, changed or ambiguous areas remain in the review, with the outcome recorded. Preferences remain local to this browser until removed. Settings provides a separate deletion control. Changes require a rescan; saved decisions and notes on excluded findings are retained for up to 7 days so matching findings can recover them when included again.

Batch scans use a snapshot of their starting exclusions, including their link-check choices, when paused and resumed. Matching uses each page's final address. Reports retain their original coverage. Workbooks automatically include a **Review scope** sheet whenever exclusions apply, including in custom workbooks; findings CSV and copied findings also disclose exclusions.

The picker supports the main document on published and QA pages. It does not select inside embedded frames or shadow components, and is unavailable in the CMS Lite editor and Word documents. Choose the containing area where appropriate, or review the QA/live page.

## Allowed terms

Allowed terms are exact and rule-specific. An allowed term can address an approved formal name or familiar acronym without disabling unrelated checks. The Proofreading check for `pubic` also offers a page-only ignore option for legitimate anatomical content.

For example, `BC Public Service` can be allowed for the **Write B.C. with periods** rule. `BC` by itself cannot be allowed for that rule. Structural, accessibility and sentence-case checks remain active.

## Feedback notes

The Feedback area lets reviewers collect several notes before contacting the maintainers. A note can describe an incorrect result, a missed issue, an extension problem or a suggestion.

The extension automatically captures a small context snapshot when a note is created. This can include the page title and address, detected site profile, scan scope, page section, related finding, extension version and browser version. Reviewers can exclude page context from any note before exporting it.

Feedback notes stay on the reviewer’s device. Unsent notes remain until the reviewer sends or deletes them. Opening a draft does not mark anything sent: the reviewer confirms **I sent it** before those notes are archived. Archived notes expire after 30 days and do not count toward the next email batch. The extension keeps each email batch below a conservative encoded `mailto:` size so it never intentionally creates a truncated feedback email. **Copy report** can copy unsent notes, all notes or a selected subset; CSV export remains available.

## Reports and batch scans

For one page, **Full audit** is the default Excel workbook and contains:

- **Summary** — page identity, link-check coverage and results, key page measures and a six-area automated review profile
- **Issue summary** — one row per grouped issue type and status
- **Findings detail** — one row per stored finding, including location, evidence, action, guidance and occurrence count
- **Page details** — page-level counts and scan measures
- **Links** — the page link inventory and link-check results when available
- **Metadata** — published page metadata

Choose **Customize workbook** to select the sheets to include. **Download findings CSV** is available as a separate button, and detailed findings can still be copied. Link checking is offered only when the selected workbook sheets actually use link-check findings, coverage or results; a metadata-only custom workbook does not require a link check.

For batch scans, **Full audit** contains **Summary**, **Pages**, **Site-wide findings**, **Page issue summary**, **Findings detail**, **Links**, **Metadata** and **Scan log**. **Customize workbook** allows an explicit sheet selection when needed. Batch scans can optionally check each unique web destination once after all pages have been scanned, then map that result back to every page that uses the destination. Website access is requested only for destinations found in the batch. Failed scans remain visible in the Pages sheet and Scan log. Incomplete batches expire 7 days after their last saved activity. Completed batches expire after 30 days or when a new batch begins.

The **Pages** sheet uses six review areas: Page information, Plain language, Structure and navigation, Accessibility, Links and documents, and Style and proofreading. Each area is labelled **Review first**, **Needs attention**, **Worth checking** or **Nothing flagged**. These are review-priority signals from automated findings, not quality ratings or compliance scores. **Nothing flagged** means the checker did not flag a rule in that area; it does not mean the page passed an accessibility or quality review.

Detailed findings are the authoritative evidence layer. Grouped and site-wide sheets are derived from those findings. Exact duplicate occurrences that the scanner intentionally collapses remain visible through the **Occurrences** field. Workbook URLs are clickable. Link status is reported only when a network check has been completed; unchecked links are never treated as working. Full link inventories continue to include in-page, email and telephone links after a web-link check runs.

## Privacy and permissions

The checker is intended for government web content that the reviewer is authorized to access, including published, draft, unpublished and signed-in webpages and Word documents. Do not use it to scan repositories, databases or other systems mainly used to store or manage [personal information](https://www2.gov.bc.ca/gov/content?id=45F56451625849E49141D4AF85D8EEC2).

Page and document analysis runs locally using fixed JavaScript rules. Page content, findings and reports are not sent to an external analysis service, AI system or the maintainers. The checker makes network requests when needed to check links and to retrieve a small release-status file; the release-status request does not include page content and the last validated policy is reused for up to 24 hours.

Feedback is not sent automatically. The extension saves feedback notes locally and creates a pre-addressed email draft for the reviewer to review and send from their email application. Copying and exporting findings are also user initiated. Exports may contain snippets of page content and should be handled like other government work files.

Reports, decisions, allowed terms, feedback notes, settings and review position are stored in local extension storage that is restricted to trusted extension pages. A saved single-page report expires after 7 days, and the newest successful scan of the same page replaces the earlier report. Decisions and notes are retained only while their findings remain in a saved report. Unsent feedback remains until sent or deleted; sent feedback expires after 30 days. Incomplete batch state expires after 7 days and completed batch state after 30 days. Settings provides separate controls for deleting each category of saved data.

Link and asset checks contact destination websites directly, which receive a normal browser request. Ordinary public requests omit browser credentials. For supported CMS Lite, QA, SharePoint and intranet destinations, the checker can use access already established in the current browser session without reading or storing sign-in information. A managed CMS Lite asset check may briefly read the response from the asset link to recognize the B.C. government “Asset Not Found” page. Authenticated URLs that look like state-changing actions are not requested. In-page fragments are checked locally, and links containing embedded credentials or explicit local, private, link-local or reserved destinations are not requested. Redirects are followed when the extension has website access to the resulting destination; a redirect whose final destination cannot be safely verified is reported as uncertain rather than broken. The browser asks only for access to websites discovered by the selected page or batch scan. Batch scans open temporary background tabs in the browser's normal browsing context. Local `file:` pages are not supported and receive a specific explanation in the scan view.

CSV exports prefix cells that could otherwise be interpreted as spreadsheet formulas. Workbook and CSV output should be handled according to the sensitivity of the scanned content.

## Repository structure

- `manifest.json` — extension metadata and permissions
- `checker-core.js` — page extraction and review rules
- `review-exclusions.js`, `exclusion-picker.js`, `exclusions-ui.js` — saved review scope, page selection and exclusion management
- `cms-lite-editor.js` — CMS Lite editor field mapping and reveal behaviour
- `word-online-adapter.js` — Word browser content collection, review mapping and highlighting
- `WORD-BROWSER-TESTING.md` — Word review instructions, limitations and integration testing
- `sidepanel.html`, `sidepanel.css`, `sidepanel.js` — side panel and full-page workspace
- `background.js` — extension startup and side-panel behaviour
- `fonts/` — bundled BC Sans files and font licence
- `icons/` — extension icons
- `docs/` — product and design decisions
- `tests/` — automated build and rule checks

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow.

## Licence

The extension source is licensed under the [Apache License 2.0](LICENSE).

The bundled BC Sans font files are distributed under the separate licence in [`fonts/LICENSE_OFL.txt`](fonts/LICENSE_OFL.txt).
