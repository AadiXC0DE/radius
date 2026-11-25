// Test specification only: this catalog does not drive Radius or simulate its model.
export const profiles = [
  { id: 'standard', description: 'Fresh profile; light; normal motion; 1280x840; 60 Hz; 1x.' },
  { id: 'retina', description: 'Fresh profile; light; normal motion; 1280x840 points; 120 Hz; 2x.' },
  { id: 'reduced-motion', description: 'Fresh profile; light; Reduced Motion enabled; 1280x840 points; 60 Hz; 2x.' },
  { id: 'dark', description: 'Fresh profile; dark with a non-default accent; 1280x840 points; 60 Hz; 2x.' },
  { id: 'restored', description: 'Persist the starting fixture, quit, relaunch, then perform the case without rebuilding the fixture; 60 Hz; 2x.' },
  { id: 'compact', description: 'Fresh profile; narrowest supported window at recorded dimensions; 60 Hz; 2x; record rejected minimum-size placements.' },
]

export const invariants = {
  identity: 'Each live tab ID occurs in exactly one window and leaf; handles/documents survive moves.',
  order: 'Native flat order, ordered slot leaves, and visible sidebar agree with every expected checkpoint; untouched neighbors retain relative order.',
  topology: 'Membership, axes, weights, slot IDs, and focusedCellId are valid; collapse removes empty/unary splits; metadata stays with its leaf.',
  focus: 'Exactly one active/focused tab per window; highlighted split members are not additional focus owners.',
  preview: 'Last accepted preview equals commit; standalone tearout contains only that tab; self-drop may show a non-live New Tab companion; one dragged artifact.',
  atomicity: 'One semantic drop command and one accepted outcome; no duplicate/partial commit; cancellation restores pre-gesture state except deliberate external mutations.',
  cleanup: 'No orphan windows, hidden tabs, retained previews, running idle drag callbacks, error toasts, or stale completion affecting the next gesture.',
  feedback: 'Stable title/favicon geometry, theme and rounded corners; immediate input; shared 80 ms discrete motion; Reduced Motion honored; semantic haptics only.',
}

const rows = [
  [
    "S01",
    "P0",
    "A | B | C; B visible",
    "Confirm B has no content header; drag its sidebar row outside the top of the window; release.",
    "Source A | C; new window B; B's document and input survive.",
    "gap"
  ],
  [
    "S02",
    "P0",
    "A | B | C; B visible",
    "Repeat standalone sidebar-row tearout across left, right and bottom boundaries as separate sub-runs.",
    "Each sub-run removes only B; source order A,C; one destination with B.",
    "gap"
  ],
  [
    "S03",
    "P0",
    "A | [B C] | D; B active",
    "Extract C after D; without reset, confirm B has no content header and tear it out through its sidebar row.",
    "After extraction A | B | D | C; after tearout A | D | C plus window B.",
    "gap"
  ],
  [
    "S04",
    "P0",
    "A | [B C] | D; C active",
    "Close B; confirm C has no content header and immediately tear its sidebar row out.",
    "After close A | C | D; after tearout A | D plus window C; no stale B header.",
    "gap"
  ],
  [
    "S05",
    "P0",
    "B is the only tab in its window",
    "Drag standalone B outside and release.",
    "One live B in one visible window at release; no blank source window or duplicate B. Moving the existing window is acceptable.",
    "gap"
  ],
  [
    "S06",
    "P0",
    "B is the only tab in its window",
    "Drag standalone B into a second same-profile window, before X in X | Y.",
    "Receiver B | X | Y; empty source closes cleanly; exactly one B.",
    "gap"
  ],
  [
    "S07",
    "P0",
    "A | B | C; B visible",
    "Drag standalone B outside, wait for window preview, re-enter source, press Escape.",
    "Exact original A | B | C and focus; no destination window or leftover preview.",
    "gap"
  ],
  [
    "S08",
    "P0",
    "A | B | C; B visible",
    "Drag standalone B outside and release on the first move sample.",
    "B transfers once even if preview preparation completes later.",
    "gap"
  ],
  [
    "S09",
    "P0",
    "A | [B C] | D; B active",
    "Extract C after D; close B; activate C and start a new sidebar-row drag.",
    "C is draggable as a standalone; A,D order preserved; no retired split session owns it.",
    "gap"
  ],
  [
    "S10",
    "P1",
    "A | B | C; C visible",
    "Tear inactive sidebar B out without first clicking it.",
    "Press selects B; leaving the sidebar restores C, which is the source focus at release; destination B; no snapshot of C in B preview.",
    "partial"
  ],
  [
    "S11",
    "P0",
    "A | [B C] | D",
    "Extract C after D; drag C before A as an ordinary sidebar row.",
    "A | B | D | C becomes C | A | B | D; C is one unsplit row.",
    "gap"
  ],
  [
    "S12",
    "P1",
    "B standalone; sidebar collapsed",
    "Reveal the sidebar; drag B's row outside, cancel, expand sidebar, repeat and commit.",
    "No content header appears; sidebar affordance works; cancel is unchanged; commit transfers B once.",
    "gap"
  ],
  [
    "S13", "P0", "A | B | C; B is the visible singleton",
    "Drag B from its sidebar row toward all four sides of its own page; cancel, repeat and drop.",
    "Hover shows live B and Room for something new without creating a tab; cancel is unchanged; drop creates one N opposite B with the previewed axis; A,C retain order.", "gap"
  ],
  [
    "S14", "P0", "A | B | C; B is the visible singleton",
    "Repeat S13 with the new-tab picker open after commit; close N and immediately repeat without reset.",
    "Two independent headers and an open gutter after commit; no header after collapse; B document/input survives; no stale companion or duplicate B.", "gap"
  ],
  [
    "S15", "P0", "B is the only tab in its window",
    "Preview a self-drop; cross the midpoint with one-pixel reversals; exit the window and release.",
    "Stable left/right placement feedback; companion disappears on exit; only B tears out and no N is created.", "gap"
  ],
  [
    "S16", "P0", "B singleton; one pending self-drop preview",
    "Separately test Escape, source closure, layout mutation, resize below minimum, and return to the sidebar; also target the page top edge.",
    "No stale creation, duplicate command, orphan preview or misleading undersized split; live external changes remain authoritative.", "gap"
  ],
  [
    "C01",
    "P0",
    "A | B | C | D; B visible",
    "Drag C from sidebar onto B's left edge.",
    "A | [C B] | D; native order A,C,B,D; B remains active.",
    "partial"
  ],
  [
    "C02",
    "P0",
    "A | B | C | D; B visible",
    "Drag C from sidebar onto B's right edge.",
    "A | [B C] | D; native order A,B,C,D; B remains active.",
    "partial"
  ],
  [
    "C03",
    "P0",
    "A | B | C | D; B visible",
    "Drag C onto B's top edge.",
    "A | [C/B] | D; vertical order C then B; B active.",
    "partial"
  ],
  [
    "C04",
    "P0",
    "A | B | C | D; B visible",
    "Drag C onto B's bottom edge.",
    "A | [B/C] | D; vertical order B then C; B active.",
    "partial"
  ],
  [
    "C05",
    "P0",
    "A | [B C] | D; B active",
    "Extract B before D.",
    "A | C | B | D; C collapses to one pane; B remains active in its new standalone slot.",
    "partial"
  ],
  [
    "C06",
    "P0",
    "A | [B C] | D; B active",
    "Extract inactive C after D.",
    "A | B | D | C; C becomes active and focused in its standalone slot; hover/Escape preserve B.",
    "partial"
  ],
  [
    "C07",
    "P0",
    "A | [B C E] | D; C active",
    "Extract C before A.",
    "C | A | [B E] | D; residual B,E order and metadata survive.",
    "gap"
  ],
  [
    "C08",
    "P0",
    "A | [B C E] | D; B active",
    "Extract E after D, then C after E, without reset.",
    "A | [B C] | D | E then A | B | D | E | C; B usable immediately.",
    "gap"
  ],
  [
    "C09",
    "P0",
    "A | B | C | E | D; B visible",
    "Insert C right of B, then E right of C; do not reset between gestures.",
    "A | [B C] | E | D then A | [B C E] | D; active B preserved.",
    "gap"
  ],
  [
    "C10",
    "P1",
    "A | [B/C] | E | D; B active",
    "Insert E right of C; extract E before D.",
    "A | [B/(C E)] | D then A | [B/C] | E | D; unrelated vertical branch geometry preserved.",
    "gap"
  ],
  [
    "C11",
    "P1",
    "A | B | C | D; B active",
    "Drag C from the sidebar onto the middle of standalone B, left of its midline.",
    "A | [C B] | D; a split, not a swap; the cue is B's left half; B remains native active.",
    "partial"
  ],
  [
    "C12",
    "P0",
    "A | [B C] | D; B active",
    "Drag standalone D from the sidebar onto the middle of C, right of its midline.",
    "A | [B C D]; one C and one D; B remains active; split preview matches result.",
    "partial"
  ],
  [
    "O01",
    "P0",
    "A | [B C] | D | E",
    "Move entire split row [B C] after E.",
    "A | D | E | [B C]; B,C remain a collection in that order.",
    "gap"
  ],
  [
    "O02",
    "P0",
    "A | [B C] | D | E",
    "Drag C's sidebar segment after E, not the whole row.",
    "A | B | D | E | C; B standalone; only C moves.",
    "partial"
  ],
  [
    "O03",
    "P0",
    "A | [B C E] | D",
    "Drag middle pane C before A.",
    "C | A | [B E] | D; no duplicated slot or hidden C membership.",
    "gap"
  ],
  [
    "O04",
    "P0",
    "A | [B C] | D | E",
    "Extract C before A; drag C after E; reinsert C right of B.",
    "C | A | B | D | E then A | B | D | E | C then A | [B C] | D | E.",
    "gap"
  ],
  [
    "O05",
    "P0",
    "A | [B C] | [D E] | F; B active",
    "Drag C to D's left edge across slots.",
    "A | B | [C D E] | F; B active; source split collapses once.",
    "partial"
  ],
  [
    "O06",
    "P0",
    "A | [B C] | [D E] | F; B active",
    "Swap C and D across split slots.",
    "A | [B D] | [C E] | F; unrelated A,F and focus unchanged.",
    "partial"
  ],
  [
    "O07",
    "P0",
    "A | [B C] | D | E",
    "Extract C after D; drag C before D; drag it back after D, releasing each time.",
    "A | B | D | C | E then A | B | C | D | E then A | B | D | C | E.",
    "gap"
  ],
  [
    "O08",
    "P0",
    "A | [B C] | D; B active",
    "Extract C after D; immediately insert C left of B while old ghost is settling.",
    "A | B | D | C then A | [C B] | D; no stale completion unhides another row.",
    "gap"
  ],
  [
    "O09",
    "P1",
    "A | [B C] | D",
    "Start extracting C after D; while hovering create X before A; release.",
    "Stale drop cancels or uses a newly accepted preview; no implicit stale index commit; X retained.",
    "gap"
  ],
  [
    "O10",
    "P1",
    "A | [B C] | D | E",
    "Start extracting C before D; close D before release.",
    "Cancel stale anchor without losing C; survivor order A,B,C,E; no fallback new window.",
    "gap"
  ],
  [
    "O11",
    "P0",
    "A | [B C] | D",
    "Hover C before/after D; reverse by one pixel repeatedly; release.",
    "Accepted slot stays stable until hysteresis crossed; final native order equals last accepted preview.",
    "partial"
  ],
  [
    "O12",
    "P1",
    "50 rows; split [B C] near bottom",
    "Extract C; autoscroll to top; reverse scroll; insert before a named visible anchor.",
    "Native placement uses that anchor, not stale screen coordinates; all other rows retain relative order.",
    "gap"
  ],
  [
    "W01",
    "P0",
    "A | [B C] | D; B active",
    "Tear B upward into its own window.",
    "Source A | C | D; destination B only; C standalone; B page survives.",
    "partial"
  ],
  [
    "W02",
    "P0",
    "A | [B C] | D; B active",
    "Tear inactive C rightward; release before preview preparation completes.",
    "Source A | B | D; destination C only; source focus B; no duplicate creation.",
    "partial"
  ],
  [
    "W03",
    "P0",
    "A | [B C] | D; second window X | Y",
    "Drag C directly before Y in the receiver sidebar.",
    "Source A | B | D; receiver X | C | Y; no intermediate third window.",
    "partial"
  ],
  [
    "W04",
    "P0",
    "A | [B C] | D; second window X | Y",
    "Hover receiver sidebar with C; leave to desktop; release.",
    "Source A | B | D; receiver unchanged; new window C; cached receiver not used.",
    "partial"
  ],
  [
    "W05",
    "P0",
    "A | [B C] | D; second window X | Y",
    "Drag C outside source, enter receiver, return to source content, press Escape.",
    "Both windows exactly restored; no active target projection, extra window or adoption.",
    "gap"
  ],
  [
    "W06",
    "P0",
    "A | [B C] | D; receiver X | [Y Z]",
    "Drag C into receiver sidebar before split row [Y Z].",
    "Source A | B | D; receiver X | C | [Y Z]; C is standalone, not joined accidentally.",
    "gap"
  ],
  [
    "W07",
    "P1",
    "A | [B C] | D; receiver X | Y",
    "Close receiver while hovering its sidebar, then release.",
    "No access to destroyed receiver; operation cancels or resolves a new visible destination first.",
    "gap"
  ],
  [
    "W08",
    "P0",
    "A | B | C; B visible",
    "Tear B out; return B via pointer into source before C; split B with C; tear B out again.",
    "A | C plus window B, then A | B | C, then A | [B C], then A | C plus window B.",
    "gap"
  ],
  [
    "W09",
    "P1",
    "A | [B C] | D; different-profile receiver X | Y",
    "Hover receiver with C and release.",
    "No silent cross-profile adoption; receiver rejects it; documented cancel/new-window policy; C survives.",
    "gap"
  ],
  [
    "W10",
    "P1",
    "A | [B C] | D; receiver X | Y",
    "Hover receiver with C; force adoption rejection/timeout; immediately start a second drag.",
    "C retained by source; no hidden orphan window; second operation owns its own preview.",
    "partial"
  ],
  [
    "X01",
    "P0",
    "A | [B C] | D",
    "Press title, move fewer pixels than drag threshold, release.",
    "Click/focus only; no pane transaction, preview, window, or ordering mutation.",
    "partial"
  ],
  [
    "X02",
    "P0",
    "A | [B C] | D",
    "Start extraction; press Escape during native surface preparation.",
    "Original state; late ready/capture callback cannot resurrect preview.",
    "partial"
  ],
  [
    "X03",
    "P0",
    "A | B | C; B visible",
    "Start standalone tearout; release at the window boundary with no later move sample.",
    "Mouse-up coordinates choose the destination; no cached-hover commit.",
    "partial"
  ],
  [
    "X04",
    "P0",
    "A | [B C] | D",
    "Start C drag, cancel, immediately start B drag before C's cleanup returns.",
    "Only B owns input/artifact; C's completion cannot clear B's highlight or preview.",
    "partial"
  ],
  [
    "X05",
    "P0",
    "A | [B C] | D",
    "Start C drag; navigate C while preview is preparing; release.",
    "Navigation survives; stale document preview retired; no stale pane move.",
    "partial"
  ],
  [
    "X06",
    "P0",
    "A | [B C] | D",
    "Start C drag; close C; release; start B drag.",
    "No resurrection of C; original B still draggable; no crash or stale ghost.",
    "partial"
  ],
  [
    "X07",
    "P0",
    "A | [B C] | D",
    "Start C drag; close sibling B before release.",
    "C becomes standalone without a header; stale gesture cancels safely; next C sidebar drag works.",
    "gap"
  ],
  [
    "X08",
    "P0",
    "A | [B C] | D",
    "Start C drag; resize window; release; start again at new geometry.",
    "Old placement cancels; new geometry used immediately; no offscreen hit zones.",
    "partial"
  ],
  [
    "X09",
    "P1",
    "A | [B C] | D",
    "Deliver duplicate release, stale update, and old preview-ready callbacks after one commit.",
    "Exactly one semantic mutation; no duplicate window; no terminal error toast.",
    "partial"
  ],
  [
    "X10",
    "P1",
    "A | B | C; B visible",
    "Delay page thumbnail; tear B out and back, then deliver old thumbnail.",
    "No wrong page or split screenshot; latest operation's artifact unaffected.",
    "partial"
  ],
  [
    "X11",
    "P0",
    "A | [B C] | D",
    "Start pane drag while incoming window drag tries to claim the same sidebar.",
    "Existing local lease is exclusive; rejected incoming preview does not suppress local one.",
    "partial"
  ],
  [
    "X12",
    "P1",
    "A | [B C] | D",
    "Force native revision mismatch after preview; release.",
    "No partial layout mutation or fallback new window; clear failure and next gesture succeeds.",
    "partial"
  ],
  [
    "G01",
    "P1",
    "Pinned A | pinned B | C | D",
    "Drag B into C pane edge across pin boundary.",
    "No split spanning incompatible pinned state; preview invalid; unchanged order on cancel.",
    "partial"
  ],
  [
    "G02",
    "P1",
    "Group g:[A B] | group h:[C D]",
    "Attempt B pane insertion into C, then cancel.",
    "No cross-group partial collection mutation; both groups retain order and identity.",
    "partial"
  ],
  [
    "G03",
    "P1",
    "Group g: A | [B C] | D",
    "Extract C before A but inside g; reorder after D; reinsert beside B.",
    "All steps retain g; exact g order tracked; no re-JOIN of an existing split leaf.",
    "gap"
  ],
  [
    "G04",
    "P1",
    "Group g:[B C] collapsed; D | E",
    "Expand g, extract C, collapse/expand g, reorder C, recreate split.",
    "Group ownership/order follows accepted policy; no phantom row from collapsed projection.",
    "gap"
  ],
  [
    "G05",
    "P1",
    "Pinned [B C] | pinned A | D",
    "Extract pinned C before pinned A; recreate pinned split with B.",
    "Pinned partition and focus retained; normal D never moves ahead of pinned entries.",
    "gap"
  ],
  [
    "G06",
    "P1",
    "A | [B C] | D; two Spaces",
    "Switch Space during C drag; release; return.",
    "Old gesture cancelled; no mutation in wrong Space; no ghost or selection leak.",
    "gap"
  ],
  [
    "G07",
    "P1",
    "A | [B C] | D; destination minimized",
    "Drag C over minimized/hidden receiver bounds.",
    "Hidden window not accepted as a visible destination; source identity preserved.",
    "gap"
  ],
  [
    "G08",
    "P1",
    "A | [B C] | D; mixed terminal/chat/web panes",
    "Extract and reinsert each content type without refresh.",
    "Terminal buffer, chat draft, web input/history and document handles stay with their tab IDs.",
    "gap"
  ],
  [
    "V01",
    "P0",
    "A | [B C] | D",
    "Hover title, favicon, header blank area, split button, close button separately.",
    "Only intended title hit region begins pane drag; title/favicon position stable; controls remain clickable.",
    "partial"
  ],
  [
    "V02",
    "P0",
    "A | [B C] | D",
    "Drag C through pane, sidebar, desktop, sidebar and pane without release.",
    "Exactly one pointer artifact; sidebar shows C alone; no replayed lift morph, double selection or border.",
    "partial"
  ],
  [
    "V03",
    "P1",
    "A | [B C] | D",
    "Hold still at a target for 100 frames; jitter one pixel; cross threshold once.",
    "No placement oscillation; no repeated haptics for identical placement; one pulse per accepted transition.",
    "partial"
  ],
  [
    "V04",
    "P1",
    "A | [B C] | D; narrow window",
    "Try all edges near minimum pane width/height; resize slightly; repeat.",
    "Only feasible geometries accepted; preview size equals commit; no impossible half-pane rectangle.",
    "partial"
  ],
  [
    "V05",
    "P1",
    "16-pane slot plus standalone X",
    "Drag X from the sidebar onto every edge and the middle of each pane.",
    "No destination is offered (a sidebar drop always splits, and a 17th pane is invalid); exactly 16 panes remain; X stays standalone.",
    "partial"
  ],
  [
    "V06",
    "P1",
    "A | [B C] | D; accented dark theme",
    "Inspect lift, insertion, cancellation and settle frames.",
    "Theme-related cue, rounded content, no square backdrop exposure or new persistent border.",
    "partial"
  ],
  [
    "V07",
    "P1",
    "16 panes plus 100 background tabs",
    "Run 40 swaps and 20 split/unsplit cycles, then stay idle.",
    "No growth in live previews/clients/surfaces; frame callbacks stop at idle; p95/p99 and worst frame recorded.",
    "gap"
  ],
  [
    "V08",
    "P1",
    "Two monitors, mixed 1x/2x scaling",
    "Tear standalone and split pane across monitors, return, re-split.",
    "Preview remains under pointer and same apparent size; hit-test uses correct screen coordinates.",
    "gap"
  ],
  [
    "Q01",
    "P0",
    "A | B | C | D; B visible",
    "Repeat 25 times: C right of B; C after D; C before B; C right of B; C after D. Feed each result to next step.",
    "Cycle checkpoints A | [B C] | D; A | B | D | C; A | C | B | D; A | [B C] | D; A | B | D | C.",
    "gap"
  ],
  [
    "Q02",
    "P0",
    "A | [B C E] | D",
    "Extract E after D; extract C after E; reinsert C right of B; E right of C. Repeat 25 times.",
    "A | [B C] | D | E; A | B | D | E | C; A | [B C] | D | E; A | [B C E] | D.",
    "gap"
  ],
  [
    "Q03",
    "P0",
    "A | [B C] | D; second window X | Y",
    "Tear C out; return before D; insert C left of B; extract B after D; tear B out; return before C.",
    "A | B | D plus C window; A | B | C | D; A | [C B] | D; A | C | D | B; A | C | D plus B window; A | B | C | D. No direct transfer/reset shortcuts.",
    "gap"
  ],
  [
    "Q04",
    "P0",
    "A | [B C] | [D E] | F",
    "Move C left of D; E right of B; move C back right of B; E back right of D. Repeat 25 times.",
    "A | B | [C D E] | F; A | [B E] | [C D] | F; A | [B C E] | D | F; A | [B C] | [D E] | F.",
    "gap"
  ],
  [
    "Q05",
    "P0",
    "A | [B C] | D",
    "Swap B/C; extract B after D; split B right of C; cancel a B extraction; reorder full split after D.",
    "A | [C B] | D; A | C | D | B; A | [C B] | D; unchanged on cancel; A | D | [C B].",
    "gap"
  ],
  [
    "Q06",
    "P0",
    "A | [B C] | D",
    "Extract C after D; close B; tear C out as standalone; return C before D; split D right of C; immediately tear D out.",
    "A | B | D | C; A | D | C; A | D plus C window; A | C | D; A | [C D]; A | C plus D window. Next-gesture handles remain usable.",
    "gap"
  ],
  [
    "Q07",
    "P1",
    "A | [B C] | D",
    "Extract C after D; restart app; reorder C before A; split C right of B; restart again.",
    "Restore checkpoint A | B | D | C, then A | [B C] | D; stable tab identity within each process and preserved page/session data across restart.",
    "gap"
  ],
  [
    "Q08",
    "P1",
    "Six named pages plus 20 background rows",
    "Run a recorded seeded sequence of 100 legal split, extract, swap, reorder, cancel and window-return steps; replay same seed.",
    "Per-step oracle and invariant checks; record first divergence and replay prefix; never reset to hide accumulated state.",
    "gap"
  ]
]

export const scenarios = rows.map(([id, priority, fixture, steps, expected, legacyCoverage]) =>
  ({ id, priority, family: id[0], fixture, steps, expected, legacyCoverage }))
export const matrix = scenarios.flatMap(scenario => profiles.map(profile => ({
  ...scenario, caseId: scenario.id + '/' + profile.id, profile: profile.id,
  configuration: profile.description,
})))

export function selectCases({ priority, profile } = {}) {
  if (priority && !['P0', 'P1'].includes(priority)) throw new Error('Unknown priority: ' + priority)
  if (profile && !profiles.some(p => p.id === profile)) throw new Error('Unknown profile: ' + profile)
  return matrix.filter(c => (!priority || c.priority === priority) && (!profile || c.profile === profile))
}

export function resultTemplate(cases = matrix) {
  return {
    schemaVersion: 1,
    // Fill with exact build IDs/fingerprints, not mutable lane names.
    build: { radius: '', electron: '', nativeAddon: '' },
    cases: cases.map(c => ({ id: c.caseId, status: 'not-run', evidence: [], checkpoints: [],
      checks: Object.fromEntries(Object.keys(invariants).map(key => [key, false])), notes: '' })),
  }
}

export function summarizeResults(report, cases = matrix) {
  if (report.schemaVersion !== 1 || !Array.isArray(report.cases)) throw new Error('Invalid result schema')
  const known = new Set(matrix.map(c => c.caseId)), receipts = new Map()
  const statuses = ['passed', 'failed', 'blocked', 'not-run']
  for (const receipt of report.cases) {
    if (!known.has(receipt.id)) throw new Error('Unknown case: ' + receipt.id)
    if (receipts.has(receipt.id)) throw new Error('Duplicate case: ' + receipt.id)
    if (!statuses.includes(receipt.status)) throw new Error('Invalid status: ' + receipt.id)
    if (receipt.status === 'passed') {
      if (!['radius', 'electron', 'nativeAddon'].every(key => typeof report.build?.[key] === 'string' && report.build[key].trim()))
        throw new Error('Passed cases require exact build identifiers')
      if (!Array.isArray(receipt.evidence) || !receipt.evidence.length ||
          !receipt.evidence.every(path => typeof path === 'string' && path.trim()))
        throw new Error('Passed case requires evidence: ' + receipt.id)
      if (!Array.isArray(receipt.checkpoints) || !receipt.checkpoints.length ||
          !receipt.checkpoints.every(c => typeof c === 'string' && c.trim()))
        throw new Error('Passed case requires checkpoint evidence: ' + receipt.id)
      if (!Object.keys(invariants).every(key => receipt.checks?.[key] === true))
        throw new Error('Passed case requires all invariant checks: ' + receipt.id)
    }
    if (['failed', 'blocked'].includes(receipt.status) &&
        !(typeof receipt.notes === 'string' && receipt.notes.trim()))
      throw new Error('Failed/blocked case requires a reason: ' + receipt.id)
    receipts.set(receipt.id, receipt)
  }
  const counts = Object.fromEntries(statuses.map(status => [status, 0]))
  const outstanding = []
  for (const c of cases) {
    const status = receipts.get(c.caseId)?.status ?? 'not-run'
    counts[status]++
    if (status !== 'passed') outstanding.push({ id: c.caseId, priority: c.priority, status })
  }
  return { total: cases.length, counts, complete: counts.passed === cases.length, outstanding }
}
