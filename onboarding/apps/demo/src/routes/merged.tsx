import { createFileRoute } from '@tanstack/react-router'
import { FlowPage } from '../flow-page'
import { mergedDemo } from '../flows'

export const Route = createFileRoute('/merged')({
  component: () => <FlowPage flow={mergedDemo} />,
})
