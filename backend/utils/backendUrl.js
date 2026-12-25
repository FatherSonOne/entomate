/** This service's own public address, with no trailing slash. Render sets RENDER_EXTERNAL_URL. */
function backendUrl() {
  const base = (process.env.RENDER_EXTERNAL_URL || process.env.BACKEND_URL || '').trim().replace(/\/+$/, '');
  return base || `http://localhost:${process.env.PORT || 3000}`;
}

module.exports = { backendUrl };
