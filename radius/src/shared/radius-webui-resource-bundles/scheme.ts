import schemeConfig from './scheme.json'

export const RADIUS_WEBUI_SCHEME = schemeConfig.scheme

export const RADIUS_WEBUI_SCHEME_PRIVILEGES: Readonly<Record<string, boolean>> =
  Object.freeze({ ...schemeConfig.privileges })

export const RADIUS_WEBUI_PRIVILEGED_SCHEME = Object.freeze({
  scheme: RADIUS_WEBUI_SCHEME,
  privileges: RADIUS_WEBUI_SCHEME_PRIVILEGES,
})
