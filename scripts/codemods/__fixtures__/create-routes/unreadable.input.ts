import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import type { CmsVirtualRoutesOptions } from '@tanstack/cms-ui-react/virtual-routes'

const shared: CmsVirtualRoutesOptions = { include: { public: false } }

export const a = cmsVirtualRoutes({ ...shared, children: [] })
export const b = cmsVirtualRoutes(shared)
export const c = cmsVirtualRoutes({ include: flags })
