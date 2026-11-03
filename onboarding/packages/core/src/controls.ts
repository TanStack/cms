import type { OnboardingControlDef, OnboardingToolDef } from './types'

const controls = new Map<string, OnboardingControlDef>()
const tools = new Map<string, OnboardingToolDef>()

export function registerControl(def: OnboardingControlDef): void {
  if (!def.id) throw new Error('registerControl: id is required')
  controls.set(def.id, def)
  if (def.tool) {
    if (!def.tool.name)
      throw new Error('registerControl: tool.name is required')
    tools.set(def.tool.name, def.tool)
  }
}

export function getControl(id: string): OnboardingControlDef | undefined {
  return controls.get(id)
}

export function listControls(): Array<OnboardingControlDef> {
  return [...controls.values()]
}

export function registerTool(def: OnboardingToolDef): void {
  if (!def.name) throw new Error('registerTool: name is required')
  tools.set(def.name, def)
}

export function getTool(name: string): OnboardingToolDef | undefined {
  return tools.get(name)
}

export function listTools(): Array<OnboardingToolDef> {
  return [...tools.values()]
}

/** Test helper — clears global registries. */
export function resetOnboardingRegistries(): void {
  controls.clear()
  tools.clear()
}
