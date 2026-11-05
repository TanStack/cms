'use client'

import { useMemo, useRef } from 'react'
import { useStore } from '@tanstack/react-store'
import { createOnboardingMachine } from '@tanstack/onboarding-core'
import type {
  OnboardingFlowDef,
  OnboardingMachine,
  OnboardingMachineOptions,
  OnboardingValues,
  SubmitHandler,
} from '@tanstack/onboarding-core'

export function useOnboarding<
  TValues extends OnboardingValues = OnboardingValues,
>(
  flow: OnboardingFlowDef<TValues>,
  options: OnboardingMachineOptions<NoInfer<TValues>> = {},
): OnboardingMachine<TValues> {
  const optionsRef = useRef(options)
  optionsRef.current = options

  const machine = useMemo(() => {
    const submits = new Proxy({} as Record<string, SubmitHandler<TValues>>, {
      get: (_target, prop: string | symbol) => {
        if (typeof prop !== 'string') return undefined
        const handler: SubmitHandler<TValues> = async (values, ctx) => {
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
      controls: optionsRef.current.controls,
      tools: optionsRef.current.tools,
      submits,
      onComplete: (values) => optionsRef.current.onComplete?.(values),
    })
  }, [flow])

  // Subscribe the component to the machine store; `machine.state` reads the
  // same store, so consumers always see the latest state.
  useStore(machine.store)

  return machine
}
