'use client'

import { useMemo, useRef, useSyncExternalStore } from 'react'
import { createOnboardingMachine } from '@tanstack/onboarding-core'
import type {
  OnboardingFlowDef,
  OnboardingMachine,
  OnboardingMachineOptions,
  OnboardingMachineState,
  SubmitHandler,
} from '@tanstack/onboarding-core'

export function useOnboarding(
  flow: OnboardingFlowDef,
  options: OnboardingMachineOptions = {},
): OnboardingMachine & { state: OnboardingMachineState } {
  const optionsRef = useRef(options)
  optionsRef.current = options

  const machine = useMemo(() => {
    const submits = new Proxy({} as Record<string, SubmitHandler>, {
      get: (_target, prop: string | symbol) => {
        if (typeof prop !== 'string') return undefined
        const handler: SubmitHandler = async (values, ctx) => {
          const latest = optionsRef.current.submits?.[prop]
          if (!latest) {
            throw new Error(`No submit handler registered for "${prop}"`)
          }
          return latest(values, ctx)
        }
        return handler
      },
    })

    return createOnboardingMachine(flow, {
      seedContext: optionsRef.current.seedContext,
      initialValues: optionsRef.current.initialValues,
      persistence: optionsRef.current.persistence,
      submits,
      onComplete: (values) => optionsRef.current.onComplete?.(values),
    })
  }, [flow])

  const state = useSyncExternalStore(
    machine.subscribe,
    machine.getSnapshot,
    machine.getServerSnapshot,
  )

  return Object.assign(machine, { state })
}
