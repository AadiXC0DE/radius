import type { WorkOSAuthUser } from '../src/workos-auth'

const validUser = {
  id: 'user_123',
  email: 'person@example.com',
} satisfies WorkOSAuthUser

void validUser

const validProfileUser = {
  id: 'user_456',
  email: 'profile@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  profilePictureUrl: 'https://example.com/avatar.png',
  emailVerified: true,
} satisfies WorkOSAuthUser

void validProfileUser

const nullProfileUser = {
  id: 'user_789',
  email: 'null@example.com',
  // @ts-expect-error Profile fields must be omitted when absent, not set to null.
  firstName: null,
} satisfies WorkOSAuthUser

void nullProfileUser
