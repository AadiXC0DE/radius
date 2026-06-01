// Shared contract format for browser-shell internal pages.
//
// One contract per page (e.g. `contracts/newtab.ts`) is imported by:
//   * the main process — to derive `contentViewPages.registerPage(...)` args
//     including the page→host / host→page channel allowlists.
//   * the host renderer — to type-check the embedder's handlers for messages
//     posted from the page (`useInternalPageHost`).
//   * the page itself — to type-check `post(channel, payload)` and the
//     handler payloads for messages received from the embedder
//     (`useContentViewPage`).
//
// The single source of truth means channel names and payload shapes can
// never drift between the three sides; adding a channel is one edit per
// direction (declare it in the contract + add a handler) and the compiler
// keeps the rest aligned.

// Phantom-typed channel descriptor. The empty frozen object keeps a real
// runtime presence so `Object.keys(pageMessages)` works for allowlists,
// while the `__payload` phantom carries the type for inference only.
export interface ChannelDef<TPayload = unknown> {
  readonly __payload?: TPayload
}

export const channel = <TPayload = unknown>(): ChannelDef<TPayload> =>
  Object.freeze({}) as ChannelDef<TPayload>

export type ChannelMap = Record<string, ChannelDef>

type PayloadOf<C> = C extends ChannelDef<infer T> ? T : never

export interface InternalPage<
  TPageMessages extends ChannelMap = ChannelMap,
  THostMessages extends ChannelMap = ChannelMap,
> {
  // Custom protocol scheme that hosts the page (e.g. `browser-shell`).
  readonly scheme: string
  // Route pattern under the scheme (e.g. `/newtab`, `/profile/:id`).
  readonly pattern: string
  // Folder under `out/internal-pages/` that holds the built bundle.
  readonly outputDir: string
  // Channels the page is allowed to post to the embedder.
  readonly pageMessages: TPageMessages
  // Channels the embedder is allowed to send to the page.
  readonly hostMessages: THostMessages
}

export const defineInternalPage = <
  TPageMessages extends ChannelMap,
  THostMessages extends ChannelMap,
>(
  def: InternalPage<TPageMessages, THostMessages>,
): InternalPage<TPageMessages, THostMessages> => def

// --- Allowlist derivation -------------------------------------------------

// Channels arrays for `contentViewPages.registerPage(...)` bridge config.
// The runtime values are produced by walking the contract's message maps.
export const pageChannelsOf = (def: InternalPage): readonly string[] =>
  Object.keys(def.pageMessages)

export const hostChannelsOf = (def: InternalPage): readonly string[] =>
  Object.keys(def.hostMessages)

// --- Type helpers for hooks -----------------------------------------------

export type PageMessages<P> = P extends InternalPage<infer M, ChannelMap> ? M : never
export type HostMessages<P> = P extends InternalPage<ChannelMap, infer M> ? M : never

export type PageChannel<P> = keyof PageMessages<P> & string
export type HostChannel<P> = keyof HostMessages<P> & string

export type PagePayload<P, C extends PageChannel<P>> = PayloadOf<PageMessages<P>[C]>
export type HostPayload<P, C extends HostChannel<P>> = PayloadOf<HostMessages<P>[C]>

// Handler maps used by the React hooks. Both are partial so callers can
// implement only the channels they care about; unhandled channels are
// silently dropped at the receiver (matching the bridge's allowlist
// semantics where unknown channels are also dropped).
export type HostHandlerMap<P> = {
  [C in PageChannel<P>]?: (payload: PagePayload<P, C>) => void
}

export type PageHandlerMap<P> = {
  [C in HostChannel<P>]?: (payload: HostPayload<P, C>) => void
}
