# Complete HIG verification

The complete verifier accounts for the entire synchronized HIG corpus. The automatic rules provide useful measurements; they are not the definition of all HIG. This workflow requires actual **visual observation and DOM/view-tree observation** for each applicable UI/UX requirement, with actual actions for behavioral rules.

## 1. Pin source and feature scope

```sh
node scripts/hig.mjs status
node scripts/verify.mjs corpus --out /tmp/hig-corpus.json
```

The corpus index includes every synchronized document, every nonblank authored Markdown line (paragraphs, headings, lists, code, table rows, media references, including non-normative content), every indexed media reference, and unresolved official links. Only the leading machine metadata and blank lines are excluded from text-line coverage. Media files themselves are not downloaded. Index counts and SHA-256 bindings detect missing or changed source units. They do not establish semantic compliance.

Read and classify the complete corpus, not just hits from semantic or keyword search. For each article consider the entire applicable section, its table headers, examples, exceptions and platform conditions. Do not ignore a nonbold paragraph or a guideline with no numerical threshold. The root and collection pages also receive dispositions.

Create a plan with the normal verification fields plus:

```json
{
  "higSnapshotId": "actual ID from hig.mjs status",
  "reviewScope": {
    "features": [
      {"id":"settings","description":"Settings controls and notification behavior","state":"present","views":["settings-desktop","settings-mobile"],"scenarios":["notification-toggle"]},
      {"id":"spatial","description":"Spatial computing feature","state":"absent","reason":"No spatial UI is implemented","views":[],"scenarios":[]}
    ]
  }
}
```

Inventory actual features, states and user tasks before reviewing. Every view and scenario belongs to at least one present feature. Present features require views. Absent features require explicit reasons and paired evidence establishing absence during applicability review. Outside-scope features force a final FAIL. Add absent-feature groups after examining HIG applicability but before freezing the plan. A limited review must say which features are out of scope. Do not claim full-product verification from a partial feature inventory. Do not exclude a guideline merely because the software is web rather than Apple-native; distinguish transferable design principles from platform-specific implementations.

## 2. Capture paired evidence

```sh
node scripts/verify.mjs run /path/to/plan.json /path/to/evidence
```

This produces evidence.json, actual screenshots, automatic-report.json, and full-review/index.json. Automatic checks may return OK while the final result is FAIL: the complete source review has not been established.

The Playwright adapter captures rendered geometry plus the logical DOM tree (including hidden/inactive nodes, direct text, semantic attributes, computed layout/typography, control state, focus, parent relationships, scrolling, open shadow roots, and an accessibility snapshot when available). It samples DOM before and after the screenshot to detect an unstable state. Every planned interaction checkpoint includes its own screenshot and DOM tree, not just a boolean result.

The index's captures list supplies capture IDs (view:ID or scenario:ID:CHECKPOINT), screenshot paths/digests, DOM JSON paths/tree digests and completeness. Open each actual image using a vision-capable tool and inspect its corresponding actual tree separately. Observe layout hierarchy, spacing, clipping, alignment, affordances and state transitions from both modalities. An image path or alt text is not visual inspection. A screenshot is not proof of a DOM property. If the paired capture is unstable, recapture; if a surface is inaccessible, record the limitation and use an actual appropriate inspector.

For another host, use collector and the existing evidence schema, adding to each view and checkpoint frame:

- domTree: {version:1,kind:"dom" or "native-view-tree",complete:true only when actually complete,limitations:[],nodes:[...]}.
- Each tree node: unique id, parentId or null (one root, no cycles), tag, role, measured rect, actual attributes, actual computed style, actual state. Include selector, direct text and geometry node links when available. Do not fabricate attributes or style measurements for native views.
- captureConsistent: true only when the screenshot and tree describe the same stable state. Use actual viewport/units and screenshot bytes with matching SHA-256. In a checkpoint, frame.screenshot must match checkpoint.screenshot; include the frame's tree, geometry, viewport, unit, completeness and limitations.
- Maintain the ordered scenario action trace and checkpoint probes in evidence.json. The full gate verifies that the trace agrees with the frozen plan and that real user actions occur between the before/after frames.

Initialize external evidence:

```sh
node scripts/verify.mjs review-init plan.json evidence/evidence.json evidence/full-review
```

DOM cannot observe closed shadow roots, canvas drawing internals, native-only features or unseen screens by itself. A screenshot cannot establish all interaction/system behavior. These limits must remain unresolved or be addressed with real additional evidence. This verifier does not perform automatic pixel semantic recognition; the vision-capable agent supplies observations and judgments.

## 3. Review every source unit

```sh
node scripts/verify.mjs review-batch evidence/full-review --limit 30
node scripts/verify.mjs review-batch evidence/full-review --topic layout --limit 30
```

Batches return exact source unit IDs, source text with adjacent context, original section URL, line range, digest, source-media metadata, and capture paths. Read the full article when context is needed. Continue until there are no pending units anywhere (without a topic filter). Use --include-reviewed to revisit submitted units. The index is local and bound to the precise source, plan and captured evidence; do not edit it to omit a source.

Write JSON files under full-review/reviews/. Each file contains the exact binding object from the current index, a reviewer identifier and a decisions array. Do not reuse decisions bound to an old screenshot or changed snapshot.

A source decision has one of these dispositions:

| Disposition | Required meaning |
| --- | --- |
| APPLICABLE | Interpret each independent instruction as its own requirement, with paired observations and applicable feature IDs |
| NON_GUIDANCE | Explain why the text is structural, descriptive, decorative or reference-only; do not relabel a recommendation as description |
| NOT_APPLICABLE | Prove the actual platform restriction from an exact original qualifier or prove a genuinely absent feature with paired runtime evidence |

These dispositions classify applicability, not verification results. Each unit and requirement receives only OK or FAIL. A reviewer can submit a failed review directly as {"unitId":"actual-source-unit-id","status":"FAIL","reason":"specific failure reason"} without inventing an applicability classification. An unavailable source or omitted feature always fails.

For a multi-part text block, use parts with exact sourceText substrings in original order. The verifier requires all non-whitespace source characters to be covered, including descriptive and inapplicable clauses. A single whole-block decision may contain multiple independent applicable requirements; do not collapse distinct instructions into a generic approval. Each applicable source instruction must be represented. The software validates structural coverage and actual evidence references; semantic completeness of the interpretation remains the reviewer's responsibility.

Whole-unit non-applicable/non-guidance decisions may be grouped using explicit unitIds from the same topic and a shared specific reason. Each substantive text unit still requires its own exact source excerpt (basis.sourceTextByUnit maps IDs to exact excerpts). Wildcards, implicit ignored topics and duplicate decisions are not accepted.

### Non-guidance and applicability examples

```json
{
  "unitId": "actual-source-unit-id",
  "disposition": "NON_GUIDANCE",
  "reason": "This is a section navigation heading, not a design requirement.",
  "basis": {"kind":"structural"}
}
```

Other non-guidance basis kinds: descriptive, decorative, reference-only. Structural classification is limited to headings, separators and table separator rows. Substantive text needs basis.sourceText (an exact original excerpt, with a specific explanation of why it is not a requirement). Source media needs actual inspection unless it is a metadata-only reference. Do not classify an informative body illustration as decorative without inspecting the original.

```json
{
  "unitIds": ["actual-unit-id-1", "actual-unit-id-2"],
  "disposition": "NOT_APPLICABLE",
  "reason": "The source is specifically about an absent spatial feature.",
  "basis": {
    "kind":"feature-absent",
    "featureIds":["spatial"],
    "sourceTextByUnit":{"actual-unit-id-1":"exact original clause","actual-unit-id-2":"exact original clause"},
    "observations":[
      {
        "captureId":"view:settings-desktop",
        "visual":{"inspected":true,"screenshotSha256":"actual digest","region":"full","observation":"Specific actual visual observation establishing absence","status":"OK"},
        "dom":{"inspected":true,"treeSha256":"actual digest","observation":"Specific actual tree observation establishing absence","status":"OK","facts":[{"nodeId":"actual-node-id","path":"tag","value":"main"}],"absenceChecks":[{"path":"role","value":"actual relevant role to test for absence"}]}
      }
    ]
  }
}
```

For platform restrictions use basis: {kind:"platform",platforms:["visionos"],sourceText:"exact original qualifier naming visionOS"} only if the actual target differs. A platform name asserted by a reviewer without a matching source excerpt is not proof. For absent features, include paired observations for every planned view, with actual DOM facts and absenceChecks that test specific semantic node properties against the complete tree. The example is schematic; use actual values, captures and meaningful predicates. An observed match fails the absence check. A missing view or evidence fails the review. Outside-scope is not a permitted successful exclusion. These checks establish evidence binding; the reviewer remains responsible for whether the source condition and absent-node predicates genuinely establish applicability.

### Applicable requirement example

Use real values from index.json, the source batch, the inspected screenshot and the actual capture tree:

```json
{
  "unitId": "actual-source-unit-id",
  "disposition": "APPLICABLE",
  "reason": "The instruction applies to the related controls in this feature.",
  "requirements": [
    {
      "requirement": "Related controls follow the specified spacing and remain visually separated.",
      "mode": "structure",
      "featureIds": ["settings"],
      "observations": [
        {
          "captureId": "view:settings-desktop",
          "visual": {
            "inspected": true,
            "screenshotSha256": "actual screenshot digest",
            "region": {"x":20,"y":50,"width":400,"height":100},
            "observation": "Specific observation from the actual image, including the visible separation or defect.",
            "status": "OK"
          },
          "dom": {
            "inspected": true,
            "treeSha256": "actual DOM tree digest",
            "observation": "Describe the actual relationship and measured layout values.",
            "status": "OK",
            "facts": [
              {"nodeId":"actual-dom-node-id","path":"style.columnGap","value":"16px"}
            ]
          }
        }
      ]
    }
  ]
}
```

Example values are illustrative only. Include observations for every relevant view assigned to the requirement's feature IDs. The DOM facts must exactly match the actual node properties (e.g. parentId, rect.x, style.paddingLeft, attributes.aria-expanded, state.checked). Use multiple nodes to establish a relationship. The visual region is in screenshot pixel coordinates, not necessarily CSS points; "full" is allowed when the entire screenshot is relevant. Each modality has its own binary OK/FAIL judgment. A failed modality must describe the actual failure in its observation. A failing modality cannot be overridden by a passing one. Missing, incorrect, or unstable evidence prevents a pass. Do not fill in hypothetical observations or set inspected to true when no actual image/tree inspection occurred.

For mode:"behavior", also provide scenarioIds referring to actual planned scenarios and include paired observations at every checkpoint of those scenarios. Read actual actions and observed state changes. Do not use a screenshot of a button to establish that clicking it works. For relevant guidelines not represented by built-in patterns, use additionalRules and real checkpoint assertions in the plan. A requirement needing system/implementation evidence beyond the supplied view tree and interactions can be recorded as mode:"external" with reason; it remains FAIL until a suitable verification adapter/check is supplied.

For a source-media unit that is applicable, or an informative body media unit classified as non-guidance, include sourceMedia: {inspected:true,url:"actual indexed asset URL",observation:"what the original visual demonstrates"}. Use hig.mjs media get only for the assets needed and actually inspect the original image/video. Metadata or a video poster alone cannot establish a visual comparison. Source-media URL binding checks that the referenced asset is indexed; it cannot prove that the reviewer really viewed it. Unavailable source links always return FAIL with the unavailable source reason. Do not invent their contents or guess that they are inapplicable.

## 4. Final gate and fixes

```sh
node scripts/verify.mjs full-audit plan.json evidence/evidence.json evidence/full-review
```

The final audit reconstructs the complete corpus from the pinned local source, validates the raw evidence file digest and actual screenshot files, rechecks all dispositions, verifies DOM facts against actual nodes, validates the declared views and complete interaction traces, and combines the result with the automatic checks. It returns full-report.json with all units and findings; the command output is only a summary.

- FAIL: any measured or reviewed violation, unreviewed source, missing or invalid observation, unverified requirement, unknown/unavailable source, unexecuted state/trace, failed automatic check, unsupported exclusion, omitted feature, or missing applicable verification. Every FAIL includes a concrete reason and failureKind. The report preserves all reasons; missing evidence does not masquerade as an observed product defect.
- OK: all source units are resolved, non-applicability is supported, every present feature and planned behavior scenario has actual successful applicable verification, all required paired captures and automatic checks succeed, and no failed unit or coverage gate remains. Exclusions alone can never produce OK. This is not Apple certification or an independent proof of every agent judgment.

When implementing repairs, use the same frozen plan and capture fresh screenshots/DOM and actions into a new evidence directory. Start a new full review bound to that evidence. Revisit decisions whose evidence or conditions changed; do not reuse old evidence hashes or weaken the plan. Report all remaining blockers. Keep local screenshots, DOM and original Apple text out of public repositories, and use disposable test data.

