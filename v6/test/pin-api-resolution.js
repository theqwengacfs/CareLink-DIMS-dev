/* End-to-end suites dispatch relative api/ paths straight into api/index.js
   through a synthetic fetch, the way a browser on the deployed origin would.
   Since 951da68, SYNC.resolveApiUrl sends every api/ call to the canonical
   production origin whenever location.hostname is not local - correct for the
   installed desktop client, wrong for these harnesses, which then hand the
   service a path like:

     /api//https://care-link-dims-dev-three.vercel.app/api/setup

   and get "Unknown CareLink API endpoint" back. That is a harness fault, not a
   site fault: the deployed page calls api/setup same-origin, and the client
   rewrites relative to the origin it is already on.

   Five suites were failing on it. Pinning resolution to identity keeps each
   harness on the path it means to exercise, and leaves resolveApiUrl itself
   exactly as shipped. That every relative path the shipped client calls is a
   path the service actually answers is a separate question, asserted by
   api-paths-are-served.mjs rather than by these fixtures.

   The variant of this fault that is NOT a harness issue: an api/ call whose
   argument is already absolute gets the origin prepended a second time. None of
   the shipped call sites do that today; api-paths-are-served guards the set. */

function pinApiResolution(c) {
  if (!c || typeof c.run !== 'function') throw new Error('pinApiResolution needs a makeCtx client');
  c.run('SYNC.resolveApiUrl = (url) => url;');
  return c;
}

module.exports = { pinApiResolution };
