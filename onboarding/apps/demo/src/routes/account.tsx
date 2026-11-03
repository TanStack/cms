import { createFileRoute } from '@tanstack/react-router'
import { FlowPage } from '../flow-page'
import { accountSetup } from '../flows'

export const Route = createFileRoute('/account')({
  component: () => <FlowPage flow={accountSetup} />,
})
