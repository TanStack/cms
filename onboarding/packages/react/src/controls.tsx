'use client'

import { createContext, useContext, useMemo } from 'react'
import { useStore } from '@tanstack/react-store'
import type { ComponentType, ReactNode } from 'react'
import type { OnboardingMachine } from '@tanstack/onboarding-core'

export type ControlRenderProps = {
  id: string
  value: unknown
  onChange: (value: unknown) => void
  machine: OnboardingMachine
  disabled?: boolean
}

export type ControlComponent = ComponentType<ControlRenderProps>

/** Control UI components keyed by control id — instance-scoped, no global registry. */
export type OnboardingControlComponents = Record<string, ControlComponent>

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

export function OnboardingControl({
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
  component?: ControlComponent
  fallback?: ReactNode
}) {
  const registry = useContext(OnboardingControlsContext)
  const valuePath = path ?? id
  const value = useStore(machine.store, (s) => s.values[valuePath])
  const status = useStore(machine.store, (s) => s.status)
  const Component = component ?? registry[id]
  if (!Component) {
    return (
      fallback ?? (
        <p role="status">
          No UI provided for control <code>{id}</code>
        </p>
      )
    )
  }
  return (
    <Component
      id={id}
      value={value}
      onChange={(next) => machine.setValue(valuePath, next)}
      machine={machine}
      disabled={status === 'submitting'}
    />
  )
}
