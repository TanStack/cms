import { createFileRoute } from '@tanstack/react-router'
import { InterfaceBuilder } from '@tanstack/cms-ui-react'
import { BaseLayout } from '../ui'

export const Route = createFileRoute('/interfaces')({ component: Interfaces })
function Interfaces() {
  return (
    <BaseLayout>
      <h1>Pages and reports</h1>
      <InterfaceBuilder />
    </BaseLayout>
  )
}
