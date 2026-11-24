/* global module */
// Test setup only: createBrowserSpace retains a draft after deferred readiness.
// The caller must capture ONE draft ID and reuse it in both attempts.
async function retryDeferredSpaceCreation(create, deferred = () => {}) {
  try {
    return await create()
  } catch (error) {
    if (!String(error).includes('ProfileSpaceReadinessDeferredError:')) throw error
    deferred()
    // Exactly one retry. Unexpected failures and a second deferral still fail.
    return create()
  }
}

module.exports = { retryDeferredSpaceCreation }
