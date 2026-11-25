# Word browser review

The B.C. Web Style Guide Checker reviews Word documents in Chrome and Microsoft Edge through the browser side panel. It applies the same checking engine used for webpages to the document content Word makes available in the browser.

Install the extension using the [README instructions](README.md#install-the-extension).

## Review a document

1. Open the document in Word for the web in **Editing** mode.
2. Wait for the document to load, then open the checker.
3. Select **Check page** and allow access to the document site and Office editor if prompted.
4. Leave the document idle while it is scanned. Do not type, select text, click within the document or scroll in Word.
5. Review the findings. Use **Show again on page** to find the relevant text.
6. Open **Page details** to inspect the heading outline, images, links, content statistics and manual review checklist.

Word reviews scan document content. The **Specific section** option is unavailable.

### Scan progress

The checker scrolls from the start to the end of the document, collecting readable content from each view. It normally returns to your starting position when collection finishes.

Scanning pauses while Word is hidden and resumes when you return. **Return to Word** brings you back to the source document. Keep the document unchanged until collection finishes.

Select **Cancel Word scan** to stop. Cancelling keeps the previous saved review available. If you interrupt collection by using Word, the checker leaves your new position in place.

Long documents take longer to scan. A temporary layout conflict can receive one automatic retry of the affected view. A problem that cannot be resolved produces an error or an incomplete-review warning.

## Review tools

| Tool | Use |
| --- | --- |
| Findings | Review content by issue type or in document order, record decisions and add notes. |
| Highlighting | Locate a finding in Word. The checker highlights exact text when it can verify the match and otherwise outlines the relevant paragraph or area. |
| Heading outline | Inspect recognized heading levels and select a heading to locate it. |
| Images and alt text | Review images and alternative text available to the checker. Confirm image settings in Word where requested. |
| Links and assets | Inspect readable link addresses and run link checks for available web destinations. |
| Content statistics | View the estimated captured word count, sentence blocks and reading grade. |
| Manual review checklist | Complete checks that need editorial judgement. |
| Exports | Download review results or copy findings using the checker menu. |

Highlights are temporary overlays outside the editable document. Scanning and highlighting do not edit the document text or formatting.

If a passage changes, its old location may no longer be valid. Rescan after editing or reloading the document. Findings collected in the current session can reconnect to unchanged text as Word replaces its browser view.

## Supported checks

The checker reviews readable paragraphs, recognized headings and lists, tables, links, images and selected text formatting. Comment-highlighted text is included when Word exposes it as readable document content; comment controls are excluded.

Plain-language and readability findings use the existing webpage rules. The checker also reviews the wording and heading structure of an **On this page** list. Word bookmark destinations need a manual check.

Some document settings cannot be confirmed from browser content. Findings about image alternative text, table headers or captions, and unrecognized heading levels ask the reviewer to check those settings in Word.

A one-cell table can serve as a callout placeholder in a Word draft. When publishing that content, use the website's callout or alert component where appropriate.

## Coverage and limitations

The checker reads Word's browser content. It does not open the underlying `.docx` file. Reaching the end of the scroll area or matching Word's count does not establish complete-file coverage.

- Recognized page headers and footers are excluded from body review.
- Text boxes, protected content, complex layouts and content that Word does not expose as readable text may be unavailable.
- Images and formatting can be missing from the browser representation. An empty inventory does not establish that the document has no such content.
- Published-page metadata, colour contrast, Word bookmark destinations and saved excluded areas are not checked.
- Comments and tracked changes are not reviewed as a separate revision history.
- Browser layout changes can prevent a finding from being located. Rescan to refresh its location.

An incomplete-review warning means that findings cover only the content the checker could read consistently. It may indicate missing text, possibly repeated paragraphs, a count discrepancy or uncertain paragraph grouping.

### Word counts and readability

The displayed word count is an estimate of captured content. It keeps hyphenated words, dotted references, abbreviations and similar terms together. Word can count punctuation and document areas differently, so its total may differ.

Readability uses a separate language calculation. Changing the displayed estimate does not change the text checked or the readability rules. A close word count is useful context and cannot confirm that all headings, links, images or paragraphs were captured.

## Troubleshooting

If a scan stops, follow the error message, let Word finish loading and try again with the document idle. If a finding location has expired, start a fresh scan.

For a persistent issue:

1. Open **Page details**.
2. Select **Copy Word details**, below **Manual review checklist**.
3. Review the copied information before sharing it with the maintainers.
4. Include the error message, the document's editing or viewing mode, and the action that caused the problem.

After a failed scan, the error screen's **Page details** button opens the same diagnostic location. If clipboard access is unavailable, the details are downloaded as a text file.

The diagnostic report contains short text samples, formatting information, capture counts and suspected-repeat information. It omits document addresses, raw paragraph identifiers and link destination attributes, and redacts web addresses in samples. Excerpts can still contain sensitive content; review them before sharing.

## Privacy and permissions

Document analysis runs locally in the browser using bundled rules. Document content is not sent to an external analysis service or AI system. The checker requests access to the document's site and the Office editor frames used by Word.

Link checks contact destination websites, and the extension checks a release-status file. Copying diagnostics, exporting results and sending feedback are user-initiated actions. See [Privacy and permissions](README.md#privacy-and-permissions) for storage, retention and network behaviour.

## Integration testing

Automated checks cover content extraction, sanitization, counting, capture consistency, finding locations, highlights, cancellation, tab routing and interface registration. The browser fixture runs the checking engine against representative Word-like content. Live Word testing is also needed because Microsoft can change the editor's browser representation.

Run the checks from the extension source directory:

```sh
npm ci
npx playwright install chromium
npm run test:word
npm run test:ci
```

The CI command requires browser tests to run successfully.

For live validation, use a non-sensitive test document with known headings, paragraphs, lists, links, an image and a table. Include commented text, a paragraph that crosses a page break and a table with a repeated header row.

Confirm that:

- Findings and heading links locate the expected content without editing the document.
- Text from the start and end is included, with genuine repeated wording retained.
- Comments and repeated table headers do not create duplicate content or split lists incorrectly.
- Highlights follow readable content as Word changes its view, and edited passages require refreshed locations.
- Switching away pauses collection, returning resumes it, and cancellation stops the scan.
- **Specific section** is hidden for Word and remains available for webpages.
- **Copy Word details** is available below the manual review checklist, including through Page details after a scan error.
- A standard webpage and a CMS Lite page continue to use their existing review workflows.
