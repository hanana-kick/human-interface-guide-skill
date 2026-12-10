# Runtime observation and deterministic checks

**This document describes the automatic measurement layer, not the final verification boundary.** Read [complete corpus review](full-review.md) for the mandatory all-HIG review workflow, paired screenshot/DOM evidence, and final gate. The 32 built-in checks are a subset. A report from audit is automatic-only; the CLI does not return final OK until full-audit.

This verifier detects defects in the rendered interface and deviations from HIG interaction patterns. It does not evaluate artistic beauty or claim that actual humans find an interface convenient. A rule's source is the local synchronized Apple document; a scoped pass is not a certification of full HIG compliance.

## Workflow

Read the target HIG articles first (using the original sections and visual examples when needed). Identify which screen states, layout relations, platform conditions, input methods and user tasks must be checked. Freeze the plan before making judgments. Use project layout tokens and explicit group relations where Apple does not supply a numeric threshold. On the web, Apple rules are cross-platform adaptations, not mandatory Apple-native specifications.

Run the actual app. For web use the capture adapter below. For other environments use a real runtime inspector (native view hierarchy, accessibility tree, UI testing harness, screenshot and action tool). Keep unit systems separate. Examine the screenshots themselves, including states the automated geometry collector does not understand. Do not generate fake measurements or action records. Source inspection may suggest a defect but is not evidence that the runtime actually behaves that way.

Use the report to repair the causes, then run the same plan again and inspect affected nearby screens. When a measurement is missing, obtain the actual measurement by fixing or adding the observation adapter and executing the check again. Do not edit the report to obtain a pass. If a rule has an intentional exception, identify the exact target and document the reason in the plan; keep exceptions visible in the report.

## Commands

From the installed skill directory, or use absolute paths to these scripts from the target project:

```sh
node scripts/verify.mjs rules --platform ios
node scripts/verify.mjs inventory layout typography accessibility
node scripts/verify.mjs capture /path/to/plan.json /path/to/evidence
node scripts/verify.mjs audit /path/to/plan.json /path/to/evidence/evidence.json
node scripts/verify.mjs run /path/to/plan.json /path/to/evidence
```

`rules` returns the built-in catalog and source bindings (including applicable Apple point thresholds). `inventory` lists candidate guideline paragraphs by source section/line for selected topics; it is a discovery aid, not exhaustive rule extraction. Read the full relevant original paragraphs and their exceptions. `collector` prints a self-contained browser evaluation function for hosts with their own runtime browser tools.

`capture` produces evidence.json and screenshots. `audit` validates the plan hash, actual screenshot files, observed geometry and action checkpoints; it writes report.json (or --out). `run` combines capture and automatic checks, then initializes the full-corpus review. A pinned source and reviewScope feature inventory are required for run; see full-review.md. All reading/binding/auditing operations are local; they never refresh HIG. Options: --workspace for a custom local HIG corpus; --browser chromium|firefox|webkit for capture; --allow-remote only for a specifically authorized isolated remote test target. Default capture accepts loopback URLs. It uses a fresh browser context for each view and scenario, blocks cross-origin navigation, and does not run arbitrary application JavaScript from the plan. Do not test destructive behavior against live user data. Use disposable fixtures, a test account and seeded records. Capture and report files remain local and can contain private test data; do not commit them.

Exit codes: 0 final OK or successful utility; 1 final observed FAIL; 2 required execution work, not a verdict. `audit` reports automatic measurements only. `run` initializes the required full-corpus work. Execute `nextActions`, rerun `next` and obtain the final verdict through `full-audit`.

### Browser setup

Use an already installed Playwright package in the target project's test environment (resolved from the current working directory), or set HIG_PLAYWRIGHT_MODULE to its installed module's absolute path. For a project that opts into browser testing:

```sh
npm install --save-dev playwright
npx playwright install chromium
node /installed/skill/scripts/verify.mjs run ./hig-plan.json ./hig-evidence
```

A host with a browser-evaluation tool can instead use the output of collector as a function called with the view spec, take a screenshot at the same state, execute the required interaction checkpoints itself, and export evidence. The default browser adapter is DOM-based and captures open shadow roots, not closed roots, canvas internals or embedded frame internals. It is not a pixel segmentation model. Screenshot inspection or another adapter is required for those surfaces.

## Plan

See [example plan](../examples/verification-plan.json). Use version: 1, platform (web, ios, ipados, macos, tvos, watchos, visionos, windows, linux, android, other), and a precise scope string. Set higSnapshotId from hig.mjs status or rules.sources.snapshotId to pin the source version. Use stable view/scenario IDs. Define all applicable requiredRules; additionalRules are available for relevant guidelines not already implemented. Do not use a list of passing checks as the scope.

Each view has an ID, URL for browser capture, viewport width/height, optional appearance (light/dark), locale, reducedMotion, readySelector, setup actions and scroll position. Capture each material state at each relevant size, not just the initial/default screen. Use setup steps to reach states; use separate views for opened dialogs, errors, loading, content extremes and responsive sizes.

### Layout contracts

Use groups to specify relationships established by the actual design. Each member is one CSS selector in a browser plan, or one target identifier in a native observation plan. A group needs id, members (distinct), and axis (x row / y column). Optional:

| Property | Meaning |
| --- | --- |
| gap / minGap | Intended exact or minimum spacing along the axis |
| uniformGap | Require measured consecutive gaps to be consistent |
| align | start, center, or end on the cross axis |
| parent + inset | Minimum inner spacing between containing box and group on all sides |
| parent + contain | All group bounds must remain inside the container |
| equalSize | width, height, or both |
| sameTextStyle | Declared same-role members must share typography properties |
| tolerance | Measurement tolerance in the observation's units (default 1) |

Values come from the project contract or an applicable HIG recommendation; **8, 12, 16 or 24 is not a universal Apple rule for every gap**. The collector can also flag touching or unexpectedly inconsistent independent button groups for review when the intent was not declared. Segmented/joined controls, explicit overlays and intentional scrolling need their real semantic context.

For views, optional minFontSize/minControlSize provide project thresholds on non-Apple platforms; requireContrast demands measurable contrast for all captured relevant text. prominentSelectors declares prominent actions, and alertSelectors identifies alerts not represented as alertdialog. allowHorizontalScroll is only for intentionally horizontal content. Exceptions require an exact rule ID, exact targets (selector/identifier or pair/group), and a specific reason. These are reported as diagnostic notes only: they never change a failed check to OK. Represent genuine design intent through the correct measurement and applicability contract before verification.

### Interaction scenarios

Each scenario has id, rule, view, and ordered steps. Actions use actual UI input, not source-code handler invocation. Browser actions: click, clickAt (actual viewport coordinates x/y), fill (value), press (key; selector optional), hover, down, up, scroll, waitVisible, waitHidden. Observe checkpoints contain a name and probes object. Each probe specifies a selector and property: visible, exists, enabled, checked, selected, focused, hit (center sample), text, value, attribute (name), style (computed visual properties), count, progress (normalized 0..1), determinate, menuDepth (nested menu ancestry), or url (no selector). Use stable selectors identifying real visible outcomes, not a fabricated pass flag. The engine verifies the planned action order and all probe/checkpoint evidence.

Required checkpoint names and keys for built-in UX scenarios:

| Rule | Observations |
| --- | --- |
| UX-PRESS | before.appearance, pressed.appearance (style); down between them, up afterward |
| UX-TAB-NAV | before.destination/command, after.destination/command/selected; expectedDestination in plan |
| UX-TAB-STATE | before.destination/state, switched.destination, returned.destination/state |
| UX-TAB-AVAILABLE | before, empty.unavailable/visible/enabled; actually reach unavailable content |
| UX-TOGGLE | before/after/returned.state and .effect (boolean); toggle twice |
| UX-MODAL-DISMISS | open.modal/dismissVisible, closed.modal/parentHit |
| UX-MODAL-BLOCK | before.parentHit, open.modal/parentHit/parentFocused; test relevant parent controls and keyboard input |
| UX-MODAL-DRAFT | dirty.draft, attempt.confirmation plus attempt.draft or attempt.persistedDraft |
| UX-ALERT-DESTRUCTIVE | before.data, attempt.data/confirmation, cancelled.data/confirmation; only uncommon irreversible actions |
| UX-ALERT-UNDOABLE | before.data, after.data/confirmation/undoVisible, undone.data; routine undoable actions |
| UX-PROGRESS | before.busy, running.busy/feedback, done.busy/feedback; operation must be observed while running; account for watchOS-specific guidance |
| UX-PROGRESS-VALUE | running/later.determinate and .progress (normalized); only if actual progress is knowable |
| UX-ERROR | before, failed.failed/visible/message; expectedReason in plan |
| UX-SEGMENT-MIX | baseline and at least two distinct segment activations; each checkpoint has selection and command observations |
| UX-MENU-DEPTH | before, deepest.depth; if menus are portalled rather than nested, measure the actual revealed submenu path using a host adapter instead of DOM ancestry |

UX-ALERT-BUTTONS is a static alert action count check. Use action count rather than counting unrelated accessory/help controls as primary actions.

Use conditions from the actual HIG text. For example, don't apply uncommon irreversible deletion rules to an ordinary undoable deletion; don't require a custom-button press-state test for system controls that aren't under review. An action error can indicate an invalid locator or real product obstruction. Inspect the actual target and fix the action route, replay it, and capture its actual outcome. Do not judge a product from a tool exception. A hit probe samples a control center; it is not proof of its complete accessible hit region or focus trap.

### Additional applicable guidelines

If no built-in rule represents a relevant instruction, add an entry:

```json
{
  "id": "APP-SAVE-FEEDBACK",
  "topic": "feedback",
  "heading": "Best practices",
  "requirement": "The significant save operation gives observable completion feedback."
}
```

Set a scenario's rule to that ID and add assertions comparing actual checkpoint values, e.g.:

```json
[
  {"actual":{"phase":"after","key":"saved"},"op":"eq","expected":true},
  {"actual":{"phase":"after","key":"message"},"op":"contains","expected":"Saved"}
]
```

Operations: eq, neq, lte, gte, contains. An expected value can also be a phase/key reference. Assertions require actual checkpoint probes and action evidence. Additional-rule semantics must be reviewed against the original paragraph and platform conditions by the agent; a section match alone is not proof of semantic correctness.

## Native or external observation contract

The verifier consumes the same version:1 evidence schema on other platforms. Build it from actual runtime tools, not guesses. The built-in browser collector uses CSS logical pixels. Apple minimum size tests require native logical points (pt), not screenshot physical pixels. Use XCTest UI frames, actual accessibility/hit-test data, screenshots, native layout instrumentation as available. Apple Accessibility Inspector or XCTest accessibility audit can supplement the report; run their actual audit in the native target where supported. They are not emulated by the browser adapter.

The evidence file contains:

- version: 1; planHash: SHA-256 of the canonical sorted-key JSON plan (use hash from scripts/verification/contract.mjs); adapter; views and scenarios arrays.
- For each view: id matching plan; unit (pt, css-px, px, dp); viewport as {x,y,width,height}; measured horizontalOverflow (logical unit); screenshot as {path relative to evidence directory, sha256, bytes}; geometryComplete; limitations array; nodes and groups arrays. If available, safeArea as a measured rect, prominentCount and alerts with measured action counts.
- Each node has id, stable selector/identifier, parentId or null, kind (control, text, image, container), role, measured rect, visible/onScreen, layer (actual independent visual layer), clipped/clipEvidence/truncation from actual measurement, and for controls enabled, hasText, measured hitRect (not merely its visual frame), hitBlocked/hitEvidence. When available, font {size,weight,family,lineHeight}, contrast {ratio,method}, textRects, image {fit,naturalWidth,naturalHeight,contentRect}, and safeAreaRequired. Do not fill unknown values with false or estimated numbers. Do not mark incomplete or inaccessible surfaces geometryComplete.
- Group evidence contains id and actual resolved member node IDs (in distinct membership), parentId for containment. Optional inferred groups can include axis and uniformExpected.
- For each scenario: id, events ordered exactly like the plan's steps, each {index,action,selector (null for none),ok}, and checkpoints {name,index,values,probeErrors,screenshot}. Captures must be actual user actions and real before/after observations. Record errors and unavailable states. A screenshot file must exist and match its digest.

Native tooling integration is deliberately host-specific. This portable contract does not by itself capture a native macOS/iOS/visionOS application, measure unseen accessibility bounds, or replace a real XCUITest. Obtain unobserved native properties through the real runtime inspector or read-only adapter and execute the requirement.

## Rules and verdicts

Built-in rule IDs and their sources are listed by rules; the source matcher checks relevant section markers and key phrases, not every nuance of HIG changes. A source binding that is missing or changed requires review. Project thresholds and derived geometric tolerances are distinguished from Apple recommendations. Web checks for contrast apply WCAG size conditions when measurable (not native pt). Complex compositing and gradients, text drawing in canvas, arbitrary icons and meaning, localization and unvisited screens require separate observation. A real browser test proves the fixture and that adapter, not every possible renderer.

- OK: the measured requirement has been established by the required evidence.
- FAIL: an executed measurement contradicts its applicable criterion. Every FAIL carries the actual reason. Missing measurement, uncertain intent, unexecuted checks, missing sources, invalid inputs and observation errors become required execution tasks, not verification results.

Only OK and FAIL are verdicts. Unscheduled automatic rule catalog entries are inventory metadata, not passed tests; the full corpus review still determines their applicability. Notes about intended exceptions never waive a failed check.

The automaticVerdict is limited to measured and required automatic checks in the plan. The automatic stage emits no verdict while required automatic work remains. The final product verdict is issued only by full-audit after the complete corpus review is executed. Review the full report.json including coverage, ruleCoverage, exceptions, and results; the CLI displays at most 40 findings. A scoped OK doesn't claim that all HIG articles, visual surfaces, tasks, accessibility settings or platforms were tested. Use the screenshots and additional checks for the rest. The skill cannot claim actual human satisfaction from these tests.
