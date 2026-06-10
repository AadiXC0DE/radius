export type WorkOSAuthUser = {
  id: string
  email: string
  firstName?: string
  lastName?: string
  profilePictureUrl?: string
  emailVerified?: boolean
}

export type WorkOSAuthTokenResponse = {
  accessToken: string
  refreshToken: string
  user?: WorkOSAuthUser
}

export type WorkOSAuthSessionTokenResponse = WorkOSAuthTokenResponse & {
  user: WorkOSAuthUser
}

export type WorkOSAuthEmailVerificationRequiredResponse = {
  needsEmailVerification: true
  pendingAuthenticationToken: string
  email: string
}

export type WorkOSAuthCredentialResponse =
  | WorkOSAuthSessionTokenResponse
  | WorkOSAuthEmailVerificationRequiredResponse

export type WorkOSAuthExchangeRequest = {
  code: string
  codeVerifier?: string
}

export type WorkOSAuthPasswordRequest = {
  email: string
  password: string
}

export type WorkOSAuthSignupRequest = WorkOSAuthPasswordRequest

export type WorkOSAuthVerifyEmailRequest = {
  pendingAuthenticationToken: string
  code: string
}

export type WorkOSAuthRefreshRequest = {
  refreshToken: string
}
