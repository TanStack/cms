'use client'

import type { ComponentType, ReactNode } from 'react'
import type { OnboardingMachine } from '@tanstack/onboarding-core'

export type ControlRenderProps = {
  id: string
  value: unknown
  onChange: (value: unknown) => void
  machine: OnboardingMachine
  disabled?: boolean
}

type ControlComponent = ComponentType<ControlRenderProps>

const uiRegistry = new Map<string, ControlComponent>()

export function registerControlUI(
  controlId: string,
  component: ControlComponent,
): void {
  uiRegistry.set(controlId, component)
}

export function getControlUI(controlId: string): ControlComponent | undefined {
  return uiRegistry.get(controlId)
}

export function OnboardingControl({
  id,
  path,
  machine,
  fallback,
}: {
  id: string
  path?: string
  machine: OnboardingMachine
  fallback?: ReactNode
}) {
  const Component = getControlUI(id)
  const valuePath = path ?? id
  const snapshot = machine.getSnapshot()
  if (!Component) {
    return (
      fallback ?? (
        <p role="status">
          No UI registered for control <code>{id}</code>
        </p>
      )
    )
  }
  return (
    <Component
      id={id}
      value={snapshot.values[valuePath]}
      onChange={(value) => machine.setValue(valuePath, value)}
      machine={machine}
      disabled={snapshot.status === 'submitting'}
    />
  )
}
