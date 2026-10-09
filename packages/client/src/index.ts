/**
 * `@tanstack/cms-client` — framework-agnostic typed fetch client for the CMS API.
 */
export { createCmsClient, CmsApiError, CMS_API_PATH } from './client'
export type {
  CmsClient,
  CmsClientOptions,
  CmsApiResponse,
  CmsCollectionClient,
} from './client'
