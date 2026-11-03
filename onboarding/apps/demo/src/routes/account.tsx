import { createFileRoute } from '@tanstack/react-router'
import { getCodeDoc } from '../code-docs.functions'
import { FlowPage } from '../flow-page'
import { accountSetup } from '../flows'

export const Route = createFileRoute('/account')({
  loader: () => getCodeDoc({ data: 'account' }),
  component: AccountPage,
})

function AccountPage() {
  const docsHtml = Route.useLoaderData()
  return <FlowPage flow={accountSetup} docsHtml={docsHtml} />
}
