import { createFileRoute } from '@tanstack/react-router'
import { FlowPage } from '../flow-page'
import { productSetup } from '../flows'

export const Route = createFileRoute('/product')({
  component: () => <FlowPage flow={productSetup} />,
})
