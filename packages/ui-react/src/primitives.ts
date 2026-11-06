/**
 * `@tanstack/cms-ui-react/primitives` — Public Headless UI Primitives (Seam S1).
 *
 * Every UI primitive used by the canned admin (/content, /edit, /review,
 * /agent, /settings) is exported from this module so bespoke domain apps (#10)
 * and runtime-schema generated apps (#12) can compose the exact same field
 * editors, relation pickers, list views, diff viewers, and review panels.
 *
 * A `collection` parameter is always the collection's name. Pickers take their
 * search backend as a prop (`FieldInput` `relationSearch`, `RelationPicker`
 * `search`, `CommandPalette` `search`, `AdminShell` `paletteSearch`), and
 * custom inputs and list cells as `renderers` (`FieldInput`,
 * `CollectionSection`, `columnFields`).
 */

export { defineRenderers } from './lib/renderers'
export type { CmsRenderers, FieldTypeRenderers } from './lib/renderers'

export { AdminShell } from './components/admin-shell'
export { CommandPalette } from './components/command-palette'
export type {
  PaletteAction,
  PaletteDocSearch,
} from './components/command-palette'

export {
  CollectionSection,
  columnFields,
  defaultSort,
} from './components/content-list'
export type {
  ContentSearch,
  ListSort,
  StatusFilter,
} from './components/content-list'

export { FieldInput } from './components/editor/field-input'
export type {
  FieldAccessContext,
  FieldInputComponentProps,
} from './components/editor/field-input'

export { DocForm, docPatch, useDocForm } from './components/editor/doc-form'
export type {
  DocFormApi,
  DocFormFieldRenderer,
  DocFormFieldRenderers,
  DocFormFieldValidator,
  DocFormFieldValidatorArgs,
  DocFormFieldValidators,
  DocFormInstance,
  DocFormProps,
  DocFormState,
  DocFormSubmitContext,
  UseDocFormOptions,
} from './components/editor/doc-form'

export {
  RELATION_PAGE_SIZE,
  RelationPicker,
} from './components/editor/relation-picker'
export type {
  RelationOption,
  RelationSearch,
} from './components/editor/relation-picker'

export { ImageField } from './components/editor/image-field'
export { MediaInsert } from './components/editor/media-insert'
export { LocaleControls } from './components/editor/locale-controls'
export { Diff } from './components/editor/diff'
export { CommentsPanel } from './components/editor/comments-panel'
export { AssigneePanel } from './components/editor/assignee-panel'

export { MarkdownEditor } from './components/markdown-editor'
export type {
  MarkdownEditorMode,
  MarkdownEditorProps,
} from './components/markdown-editor'
export { MediaImg } from './lib/media-img'
export { Markdown, isVideoUrl, CmsMarkdownProvider } from './lib/markdown'
export type { CmsMarkdownRender } from './lib/markdown'

export {
  InterfaceRenderer,
  InterfaceView,
} from './components/interface-renderer'
export { InterfaceBuilder } from './components/interface-builder'
export { AgentChat } from './components/agent-chat'
export type { AgentChatControls, AgentChatProps } from './components/agent-chat'
