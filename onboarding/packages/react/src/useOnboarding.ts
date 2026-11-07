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
    // The Proxy forwards each call to the latest handler in `optionsRef`, so
    // the machine can memoize on `[flow]` yet always invoke the current
    // submit. The `has` / `ownKeys` traps mirror the registered handler keys so
    // the machine's construction-time submit cross-check (F2.1) sees the real
    // registrations rather than a Proxy that answers every name.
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
      has: (_target, prop) => prop in (optionsRef.current.submits ?? {}),
      ownKeys: () => Reflect.ownKeys(optionsRef.current.submits ?? {}),
      getOwnPropertyDescriptor: (_target, prop) =>
        prop in (optionsRef.current.submits ?? {})
          ? { configurable: true, enumerable: true, value: undefined }
          : undefined,
    })

    return createOnboardingMachine(flow, {
      context: optionsRef.current.context,
      initialValues: optionsRef.current.initialValues,
      // Read once at construction (F7.4) — a supplied snapshot supersedes
      // initialValues. The onSave / onCancel hooks forward to the latest ref.
      initialSnapshot: optionsRef.current.initialSnapshot,
      onSave: (snapshot) => optionsRef.current.onSave?.(snapshot),
      onCancel: (snapshot) => optionsRef.current.onCancel?.(snapshot),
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
