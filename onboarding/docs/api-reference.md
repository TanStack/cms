# API reference

Every public export of the three packages. Fuller treatment lives in the
guides — this is the index. Subpaths: `@tanstack/onboarding-core/internal`
(plumbing, not product API), `@tanstack/react-onboarding/chat`,
`@tanstack/react-onboarding/styles.css`.

## `@tanstack/onboarding-core`

| Export | Kind | Summary |
| --- | --- | --- |
| `defineOnboarding` | function | Validate + return a flow def; runs the structural checks. See [defining flows](./defining-flows.md). |
| `formStep` | function | Build a `form` step. |
| `controlStep` | function | Build a `control` step. |
| `conversationStep` | function | Build a `conversation` step. |
| `mergeOnboardingFlows` | function | Merge canned sections into one flow (`options.schema` to type it). |
| `listNamespaces` | function | Distinct step namespaces in a flow. |
| `stepsInNamespace` | function | Steps belonging to the given namespace(s). |
| `visibleSteps` | function | Steps whose `when` passes for `(values, context)`. |
| `accountFields` | function | The canned account field preset (`firstName`/`lastName`/`email`/`password`). |
| `createOnboardingMachine` | function | Build the headless machine. See [using the machine](./using-the-machine.md). |
| `PERSIST_SNAPSHOT_VERSION` | const | Current snapshot format version (`1`). See [persistence](./persistence-and-resume.md). |
| `OnboardingMachine` | type | The machine instance surface. |
| `OnboardingMachineOptions` | type | `context` / `initialValues` / `initialSnapshot` / `onSave` / `onCancel` / `onComplete` / `controls` / `tools` / `submits`. |
| `AccountFieldName` | type | Union of the account preset field names. |
| `OnboardingFlowDef` | type | A flow definition (generic over `TValues`). |
| `OnboardingStepDef` | type | `FormStepDef \| ControlStepDef \| ConversationStepDef`. |
| `FormStepDef` | type | Form step shape (`fields`, `schema`, `submit`, `submitLabel`). |
| `ControlStepDef` | type | Control step shape (`control`, `path`, `schema`). |
| `ConversationStepDef` | type | Conversation step shape (`collect`, `controls`, `tools`). |
| `ConversationControlRef` | type | `string \| { control; path? }` — an embedded control + optional path. |
| `StepBase` | type | Fields common to every step (`id`, `namespace`, `optional`, `when`, …). |
| `StepContext` | type | `{ values, context }` handed to a step's `when`. |
| `OnboardingFieldDef` | type | A form field (`inputType`, `schema`, `required` UI hint, `persist`, …). |
| `OnboardingFieldOption` | type | A `select` option (`value`, `label?`). |
| `OnboardingControlDef<TValue>` | type | A control def; `schema` drives `TValue`. See [controls](./controls-and-embedding.md). |
| `OnboardingToolDef` | type | An app tool (`name`, `description`, `parameters`, `requiresApproval?`, `execute?`). |
| `OnboardingToolContext` | type | `{ values, setValue, setValues }` passed to a tool's `execute`. |
| `OnboardingContext` | type | App context handed to `when` (not value seed — use `initialValues`). |
| `OnboardingValues` | type | `Record<string, unknown>` — the base values shape. |
| `InferFlowValues<TFlow>` | type | Extract `TValues` from a flow def. |
| `OnboardingNamespace` | type | A canned-section id (string). |
| `SystemPromptExtension` | type | `{ prepend?, append? }` prompt fragments. |
| `StandardSchemaV1<I, O>` | type | Minimal Standard Schema surface (Zod/Valibot/ArkType). |
| `ValidateOptions` | type | `{ namespace?, currentStep? }` for `validate()`. |
| `ValidationIssue` | type | `{ path, message, namespace?, stepId? }`. |
| `ValidationResult` | type | `{ ok, issues }`. |
| `PersistSnapshot` | type | Versioned resume snapshot. See [persistence](./persistence-and-resume.md). |
| `SubmitHandler` | type | A form step's `submit` handler signature. |
| `OnboardingMachineState` | type | The reactive store state (`stepIndex`, `totalSteps`, `status`, …). |
| `OnboardingChatMessage` | type | A persisted conversation message. |
| `OnboardingChatToolCall` | type | A tool call recorded on a chat message. |

**`@tanstack/onboarding-core/internal`** (sibling-package plumbing — **not**
product API, no stability guarantee): `isStandardSchema`,
`validateStandardSchema`, `validateStandardSchemaSync`, `isEmptyValue`,
`defaultFieldValue`, `fieldValidationSchema`, `writableFieldPaths`.

## `@tanstack/react-onboarding`

| Export | Kind | Summary |
| --- | --- | --- |
| `useOnboarding` | hook | Create + subscribe to a machine for a flow. |
| `OnboardingWizard` | component | The canned wizard (internal `flow`/`options` or external `machine`). See [the wizard](./the-wizard.md). |
| `OnboardingStepView` | component | The step dispatch alone — compose it in headless usage. |
| `OnboardingFormStep` | component | Render one form step (TanStack Form). |
| `OnboardingControl` | component | Render one control by id (wrapper + fallback). |
| `OnboardingProvider` | component | Supply control components by id to descendants. |
| `useOnboardingControls` | hook | Control components from the nearest provider. |
| `useControlComponentCheck` | hook | Mount-time dev check for missing control components. |
| `onboardingControl` | function | Pair a typed def with its component (ties `TValue`). |
| `defaultOnboardingLabels` | const | Default English wizard copy. |
| `OnboardingLabels` | type | The injectable label bag. |
| `OnboardingWizardProps` | type | Props for `OnboardingWizard`. |
| `ControlRenderProps<TValue>` | type | Props a control component receives. |
| `ControlComponent<TValue>` | type | A control component type. |
| `OnboardingControlComponents` | type | Control components keyed by id (value erased). |
| `OnboardingControlPair<TValue>` | type | Result of `onboardingControl` (`{ def, component }`). |
| `createOnboardingFormHook` | function | Build an app form hook preloaded with the field components. |
| `useOnboardingForm` | hook | The default onboarding `useAppForm`. |
| `withOnboardingForm` | function | `withForm` bound to the onboarding hook. |
| `withOnboardingFieldGroup` | function | `withFieldGroup` bound to the onboarding hook. |
| `fieldContext` / `formContext` | const | TanStack Form composition contexts (for custom components). |
| `useFieldContext` / `useFormContext` | hook | Read the field/form api in a custom component. |
| `defaultFieldComponents` | const | The built-in field components keyed by name. |
| `TextField`, `EmailField`, `PasswordField`, `TextareaField`, `NumberField`, `CheckboxField`, `SelectField` | component | Built-in field components. |
| `FieldError` | component | Field-level error display (`onboarding-error-field`). |
| `AccountFieldGroup` | component | The account section as a form field group (exemplar). |
| `accountFieldGroupDefaults` | const | Default values for `AccountFieldGroup`. |
| `AccountFieldGroupValues` | type | Values shape of the account field group. |
| `OnboardingFieldComponent` | type | A field component type. |
| `OnboardingFieldComponentProps` | type | `{ field }` props a field component receives. |
| `OnboardingFieldComponents` | type | Field components keyed by name. |
| `OnboardingChatStep` *(`/chat`)* | component | Conversation-step chat UI (injected via the wizard `conversation` prop). |
| `styles.css` *(`/styles.css`)* | stylesheet | Optional starter theme. See [styling](./styling.md). |

## `@tanstack/onboarding-ai`

| Export | Kind | Summary |
| --- | --- | --- |
| `ONBOARDING_SYSTEM_TOOLS` | const | The seven built-in system tool names. |
| `systemToolCatalog` | function | The system tools as `OnboardingToolDef`s. |
| `executeSystemTool` | function | Run one system tool against a machine. |
| `executeAppTool` | function | Run one app tool (validates args against its schema). |
| `executeToolCall` | function | Dispatch a call to the system or app tool. |
| `resolveAllowedTools` | function | System + app tools, filtered by an allowlist. |
| `toolParametersToJsonSchema` | function | Convert a tool's `parameters` to JSON Schema. |
| `toOnboardingToolSpecs` | function | Tools → JSON-serializable specs for the wire. |
| `toolRequiresApproval` | function | Whether a call is gated for approval. See [conversation & AI](./conversation-and-ai.md). |
| `resolveToolApproval` | function | Resolve a gated call (returns a denial result or `null`). |
| `approvalDeniedResult` | function | The readable tool result for a denied approval. |
| `buildOnboardingSystemPrompt` | function | Assemble the system prompt from flow + the offered tools. |
| `assembleOnboardingSystemPrompt` | function | The shared prompt assembly for a machine + allowlist. |
| `assembleOnboardingMessages` | function | The shared turn message list (history + user message). |
| `runOnboardingTurn` | function | Run one provider-driven turn (loops tool calls). |
| `createScriptedOnboardingProvider` | function | Deterministic provider for demos/tests. |
| `createRemoteOnboardingProvider` | function | Provider whose `generate()` round-trips to a remote handler. |
| `parseOnboardingGenerateRequest` | function | Validate an untrusted request body. |
| `parseOnboardingGenerateResponse` | function | Normalize a model round into the wire shape. |
| `BASE_ONBOARDING_SYSTEM_PROMPT` | const | The base instruction text. |
| `OnboardingAiProvider` | type | The provider contract (`generate`). |
| `OnboardingGenerateInput` | type | Input to `provider.generate`. |
| `OnboardingGenerateResult` | type | Result of `provider.generate`. |
| `OnboardingGenerateRequest` | type | JSON request to a remote handler. |
| `OnboardingGenerateResponse` | type | JSON response from a remote handler. |
| `OnboardingGenerateHandler` | type | A function answering one model round. |
| `ChatMessage` | type | A turn message (`role`, `content`, `toolCalls?`, …). |
| `TurnResult` | type | Result of `runOnboardingTurn`. |
| `ToolCall` | type | A tool call (`id?`, `name`, `arguments?`). |
| `ToolResult` | type | A tool result (`name`, `ok`, `result`). |
| `ToolApprovalRequest` | type | `{ call, tool }` passed to `onApproval`. |
| `OnboardingToolSpec` | type | A JSON-serializable tool description. |
| `OnboardingSystemToolName` | type | Union of the system tool names. |
| `JsonValue` | type | JSON value union. |

The TanStack AI binding (`generateWithTanstackAi`,
`createTanstackAiOnboardingHandler`, `runOnboardingChat`,
`bindOnboardingServerTools`, `loadTanstackAi`) is **not** exported here — it is
a reference example in the demo (`apps/demo/src/onboarding-tanstack-ai.ts`), so
the ai package carries no AI-SDK dependency. See [TanStack AI](./tanstack-ai.md).
