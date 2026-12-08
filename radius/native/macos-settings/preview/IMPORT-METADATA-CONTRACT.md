# Password import metadata boundary (proposal; fixture adapter only)

Status: implemented and tested in the native Settings **preview only**. The
canonical production native service and its adapter are being investigated
separately. These names are a proposed UI mapping, not a frozen API or a claim
that real imports are available. No production native/main file is changed.

## Three independent concepts

| Concept | Meaning | Preview behavior |
| --- | --- | --- |
| Import source | A point-in-time input with provenance, copied only after review/approval | Generated browser-export or CSV-shaped fixtures; no discovery, file access or parser |
| Provider connection | An ongoing external provider relationship with separately declared capabilities | Unsupported; never inferred from an import-source badge |
| Agent grant | A separately authorized actor/task/site operation, independently revocable | Disabled; import, unlock and connection never imply a grant |

Destination is the personal Radius library. A Profile can be provenance, not
the owner of a vault, and importing does not move or sign in with cookies.

## Implemented projection

`RadiusPasswordPreviewModel.passwordImportPresentation` returns an immutable
metadata snapshot (or `nil` when locked, unavailable, or no flow is active).
`password-import-preview.inc.mm` renders this snapshot with existing native
Settings controls. Private comparison values are used only by the fixture model;
they never appear in this projection or Settings action JSON.

```text
schemaVersion: 1
adapter: "fixture-only"
phase: source | review | unavailable | stale | results
sourceID: demo-browser | demo-csv
scenario: complete | partial | failure | source-unavailable  [fixture-only]
reviewID: opaque identifier for this review
destination: display label for the memory-only demo library
capabilities:
  realImport: false
  providerConnection: false
  agentGrant: false
  replaceExisting: false
counts: { new, duplicate, conflict, unsupported }
rows[]:
  id: opaque incoming row identifier, stable within this source fixture
  candidate: LoginMetadata
  classification: new | duplicate | conflict | unsupported
  existingCandidates[]: LoginMetadata
  decision: keep-both | skip-incoming
  reason: display explanation
results[]:
  rowID: incoming row identifier
  candidate: LoginMetadata
  status: imported | conflict-preserved | duplicate | skipped | unsupported | failed
  message: display explanation
  itemID: created item identifier, or empty if no item was created

LoginMetadata:
  id, name, username, origin, source, modified
  passwordState: "masked"
```

`modified` is display-only and explicitly unverified/unknown for source fixtures.
No decision compares timestamps. `origin` is shown in full, not truncated to a
registrable domain. Production must supply canonical validated origins and
bounded, schema-validated display values; do not trust arbitrary source labels
as instruction text or hide security-relevant origin distinctions.

The fixture `scenario` selector must not become a production command. A real
adapter must report actual source errors and actual native operation outcomes.

## UI commands and native responsibilities

| Current preview command | Proposed production responsibility, when supplied |
| --- | --- |
| `beginPasswordImport` | Begin owner-scoped flow only when library/policy permit; publish available supported sources |
| `configurePasswordImportSource:scenario:` | Select an opaque source ID; native host owns any explicit browser/file consent; drop the fixture scenario parameter |
| `preparePasswordImportReview` | Parse securely, classify server/native-side, return an immutable review ID bound to source and current library revisions; no writes |
| `setPasswordImportDecision:forRow:` | Record only supported decisions on an eligible review row; refuse stale/unknown IDs and forbid changes during authorization |
| `beginAuthorization:@"import"` | Request operation-specific trusted native authorization bound to review, owner, destination and policy |
| `completeAuthorization:outcome:` | Fixture-only simulation; production obtains the result from its trusted native authorization path, not caller-provided approval |
| `commitPasswordImport` | Internal commit after approved one-use ticket; revalidate source/library/policy and publish actual per-row results |
| `dismissPasswordImport` | Cancel uncommitted work; never roll back or hide prior successful rows under a generic cancellation claim |
| `passwordConflictPresentation` | Return masked metadata for same-account/different-value candidates without exporting comparisons or fingerprints |
| `acknowledgeSelectedPasswordConflict` | Explicit Keep Both review bound to current candidate versions; preserve all values and avoid marking one preferred |

The fixture commit entry point rejects calls outside its approved review context.
Its Boolean return means the operation was handled; the authoritative row statuses
distinguish success, skipping, partial failure and full failure. A future adapter
must not map a transport-level success Boolean to “everything imported.”

## Invariants verified by tests

- Account identity uses the full canonical origin and exact username. Distinct
  same-site accounts stay separate. Same-account/same-value rows are duplicates;
  differing values become separate variants unless explicitly skipped.
- Classify against both saved entries and earlier incoming rows. Empty-library
  imports still detect within-batch conflicts. Deleted records are not silently
  restored or overwritten; later restoration exposes any differing variants.
- Existing records remain byte-for-byte equal after imports. Name, provenance,
  password and timestamps are not replaced by an incoming record. No newest-wins.
- Library revisions are checked again at commit. Stale review/authorization has
  no import effects and requires a fresh review. Decisions freeze while approval
  is pending. Approvals cannot replay or survive lock, cancellation, provider
  failure, reset or owner departure.
- Partial attempts report which rows succeeded. Retrying creates a new review
  against the current library; successful rows become duplicates. Closing results
  or cancelling a retry does not undo earlier success.
- Unsupported kinds and invalid origins are visible skipped rows, not reported
  as imported. Source refusal and write failure remain distinct explanations.
- Metadata snapshots contain no password, secret, hash, fingerprint, fixture
  value identifier, generation marker or `SYNTHETIC-ONLY-…` revealed string.
- Native source and conflict popups, approval/results actions, native keyboard
  selection, compact/wide bounds, and queued cancellation are exercised without
  showing a window or posting global input events.

## Remaining production work / no implied capability

Supply the real native adapter, canonical DTO/error/capability mapping, ownership
and revocation rules, secure parsing/source consent, non-exporting comparison,
operation authentication, transaction/idempotency semantics, source/destination
revision checks, recovery durability and production security review. Real origin
normalization, source permission and file parsing are deliberately not implemented
by this UI. Do not route secrets through this fixture model or Settings JSON.

The current batch is deliberately five rows. Before connecting arbitrary native
results, supply pagination/virtualization or a documented bounded review payload;
the small demo is not evidence of a large-import rendering guarantee.

Human live UI/VoiceOver, dark/compact/high-contrast/Reduced Motion review for the
new import milestone remains parent-owned and unverified here. Earlier manager
live checks do not cover these new screens. No change was made to either build
runner during this milestone.
