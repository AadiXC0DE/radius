import schemeConfig from './scheme.json'

export const SOL_WEBUI_SCHEME = schemeConfig.scheme

export const SOL_WEBUI_SCHEME_PRIVILEGES: Readonly<Record<string, boolean>> =
  Object.freeze({ ...schemeConfig.privileges })

export const SOL_WEBUI_PRIVILEGED_SCHEME = Object.freeze({
  scheme: SOL_WEBUI_SCHEME,
  privileges: SOL_WEBUI_SCHEME_PRIVILEGES,
})
