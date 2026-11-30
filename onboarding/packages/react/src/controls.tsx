'use client'

import { createContext, useContext, useMemo } from 'react'
import { useStore } from '@tanstack/react-store'
import type { ComponentType, ReactNode } from 'react'
import type {
  ConversationStepDef,
  OnboardingControlDef,
  OnboardingFlowDef,
  OnboardingMachine,
} from '@tanstack/onboarding-core'

/**
 * Props a control UI component receives. Generic over the control's value
 * `TValue` (F6.3): `value` and `onChange` are typed, so a component paired with
 * a typed `OnboardingControlDef<TValue>` gets the real value type, not
 * `unknown`. Defaults to `unknown` for untyped controls.
 */
export type ControlRenderProps<TValue = unknown> = {
  id: string
  value: TValue
  onChange: (value: TValue) => void
  machine: OnboardingMachine
  disabled?: boolean
}

export type ControlComponent<TValue = unknown> = ComponentType<
  ControlRenderProps<TValue>
>

/**
 * Control UI components keyed by control id — instance-scoped, no global
 * registry. The value type is **erased** here (`any`) so a typed
 * `ControlComponent<TValue>` registers without a cast ("infer at definition,
 * erase at registry", F6.3); the definition site is where `TValue` is checked,
 * via `onboardingControl(def, component)`.
 */
// oxlint-disable-next-line typescript/no-explicit-any
export type OnboardingControlComponents = Record<string, ControlComponent<any>>

/**
 * A typed control pairing (F6.3): ties a control def's value type to its
 * component's props at the definition site. Registries still erase to
 * `unknown` ("infer at definition, erase at registry") — this helper is where
 * TypeScript checks that the def and component under one id agree on `TValue`.
 * Spread `.def` into `createOnboardingMachine({ controls })` and register
 * `.component` in the wizard's `controls` map / an `OnboardingProvider`.
 *
 * ```ts
 * const teamPicker = onboardingControl(teamPickerDef, TeamPicker) // TValue inferred from the def schema
 * ```
 */
export type OnboardingControlPair<TValue> = {
  def: OnboardingControlDef<TValue>
  component: ControlComponent<TValue>
}

export function onboardingControl<TValue>(
  def: OnboardingControlDef<TValue>,
  component: ControlComponent<TValue>,
): OnboardingControlPair<TValue> {
  return { def, component }
}

const OnboardingControlsContext = createContext<OnboardingControlComponents>({})

/**
 * Provides control UI components to `OnboardingControl` descendants.
 * Nested providers merge (inner wins). `OnboardingWizard` renders one for its
 * `controls` prop, so most apps never mount this directly.
 */
export function OnboardingProvider({
  controls,
  children,
}: {
  controls?: OnboardingControlComponents
  children: ReactNode
}) {
  const parent = useContext(OnboardingControlsContext)
  const merged = useMemo(() => ({ ...parent, ...controls }), [parent, controls])
  return (
    <OnboardingControlsContext.Provider value={merged}>
      {children}
    </OnboardingControlsContext.Provider>
  )
}

/** Control UI components available from the nearest `OnboardingProvider`. */
export function useOnboardingControls(): OnboardingControlComponents {
  return useContext(OnboardingControlsContext)
}

/** Dev-only guard — missing-component checks are a no-op in production builds. */
const isDev =
  typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production'

/** Control ids a flow references: control steps + conversation-embedded controls. */
export function referencedControlIds(
  flow: OnboardingFlowDef,
): Array<{ id: string; stepId: string }> {
  const refs: Array<{ id: string; stepId: string }> = []
  for (const step of flow.steps) {
    if (step.type === 'control') {
      refs.push({ id: step.control, stepId: step.id })
    } else if (step.type === 'conversation') {
      for (const ref of (step as ConversationStepDef).controls ?? []) {
        refs.push({
          id: typeof ref === 'string' ? ref : ref.control,
          stepId: step.id,
        })
      }
    }
  }
  return refs
}

/**
 * Mount-time counterpart of core's construction check (F6.1): every control id
 * the flow references must have a provided component. A missing one throws in
 * development — naming the control id and the step — instead of rendering the
 * in-flow "No UI provided" fallback mid-flow. Production keeps the fallback.
 * Call it from a component rendered *inside* the `OnboardingProvider` so the
 * merged registry is visible (both the wizard and headless usage do this).
 */
export function useControlComponentCheck(flow: OnboardingFlowDef): void {
  const registry = useContext(OnboardingControlsContext)
  if (!isDev) return
  for (const { id, stepId } of referencedControlIds(flow)) {
    if (!registry[id]) {
      throw new Error(
        `OnboardingWizard: no control component provided for control "${id}" (referenced by step "${stepId}"). Pass it via the wizard \`controls\` prop or an <OnboardingProvider>.`,
      )
    }
  }
}

export function OnboardingControl<TValue = unknown>({
  id,
  path,
  machine,
  component,
  fallback,
}: {
  id: string
  path?: string
  machine: OnboardingMachine
  /** Explicit component — overrides the `OnboardingProvider` lookup. */
  component?: ControlComponent<TValue>
  fallback?: ReactNode
}) {
  const registry = useContext(OnboardingControlsContext)
  const valuePath = path ?? id
  const value = useStore(machine.store, (s) => s.values[valuePath]) as TValue
  const status = useStore(machine.store, (s) => s.status)
  const Component = (component ?? registry[id]) as
    | ControlComponent<TValue>
    | undefined
  if (!Component) {
    return (
      fallback ?? (
        <div className="onboarding-control" data-onboarding-control={id}>
          <p role="status">
            No UI provided for control <code>{id}</code>
          </p>
        </div>
      )
    )
  }
  return (
    <div className="onboarding-control" data-onboarding-control={id}>
      <Component
        id={id}
        value={value}
        onChange={(next) => machine.setValue(valuePath, next)}
        machine={machine}
        disabled={status === 'submitting'}
      />
    </div>
  )
}
