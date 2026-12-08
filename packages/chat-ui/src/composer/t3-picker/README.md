# T3 Code composer pickers

Ported from [pingdotgg/t3code](https://github.com/pingdotgg/t3code/tree/d2c440312e5f39d59827ed466838a623516454d6) under its MIT license (included in `LICENSE`).

Upstream components: `ComposerControl`, `ProviderModelPicker`, `ModelPickerContent`, `ModelPickerSidebar`, `ModelListRow`, `TraitsPicker`, and the Base UI menu/popover wrappers in `apps/web/src/components`.

This port uses the same Base UI primitives, separate model/traits triggers, searchable provider sidebar, favorite stars, selected-model check, close-on-selection reasoning radio items, and popup enter/exit states. The CSS translates the upstream Tailwind utilities to scoped Radius styles with the shared interaction duration and reduced-motion support.

Radius adaptations:

- The existing model catalog supplies provider identities, credential sources, disabled choices, and supported reasoning levels. Radius’s model resolver collapses aliases, resolves selected/default identities, and orders preferred models before the remaining searchable list. Unavailable rows retain their explanation; available rows remain compact.
- Runtime changes still use the host-owned composer callbacks; draft and conversation ownership do not change.
- Radius supplies host-owned favorites through the existing settings bridge. Per-model boolean patches are merged by the main process and broadcast to chat pages and sidechat; false entries preserve removals. Standalone previews use a synchronized local-storage fallback (`radius.chat.model-favorites.v1`).
- The existing default-model action remains in the model footer, separately from favorites.
- The boot shell reserves matching control geometry before React hydration.
- T3-specific sharing, setup/account state, multi-model orchestration, and model-catalog networking remain owned by Radius rather than importing T3's application stores.
