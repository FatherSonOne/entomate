const { createClient } = require('@supabase/supabase-js');
const log = require('../utils/log');

// Initialize Supabase admin client for server-side auth verification
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

/** Supabase could not be asked, as opposed to saying the token is bad. */
const isAuthOutage = (error) => Boolean(error) && (
  error.name === 'AuthRetryableFetchError' || error.name === 'TypeError' || error.status === 0 || error.status >= 500 || error.status === 429);

/** 503, not 401: a 401 tells the app the person is signed out. */
const authUnavailable = (res) => res.status(503).json({
  error: 'Service unavailable',
  message: 'Sign-in could not be checked. Try again in a moment.'
});

/**
 * Authentication Middleware
 * Verifies Supabase JWT access token
 */
const authenticate = async (req, res, next) => {
  try {
    // optionalAuth (global) already verified this request's token; don't make
    // a second round trip to Supabase (audit finding 13).
    if (req.authVerified && req.user?.id && req.user.id !== 'anonymous') {
      return next();
    }

    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Missing or invalid authorization header'
      });
    }

    const token = authHeader.split(' ')[1];

    // Verify the JWT and get user from Supabase
    const { data, error } = await supabase.auth.getUser(token);
    const user = data?.user;
    if (isAuthOutage(error)) return authUnavailable(res);

    if (error || !user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid or expired token'
      });
    }

    // Attach user to request object
    req.user = {
      id: user.id,
      email: user.email || null,
      firstName: user.user_metadata?.full_name?.split(' ')[0] || user.user_metadata?.name?.split(' ')[0] || null,
      lastName: user.user_metadata?.full_name?.split(' ').slice(1).join(' ') || null,
      avatar_url: user.user_metadata?.avatar_url || user.user_metadata?.picture || null
    };

    next();
  } catch (error) {
    log.error('Authentication error:', error.message);
    if (isAuthOutage(error)) return authUnavailable(res);
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid or expired token'
    });
  }
};

/**
 * Optional Authentication
 * Allows requests without auth but attaches user if present
 */
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      req.user = { id: 'anonymous', email: null };
      return next();
    }

    const token = authHeader.split(' ')[1];

    try {
      const { data: { user }, error } = await supabase.auth.getUser(token);

      if (error || !user) {
        req.user = { id: 'anonymous', email: null };
        return next();
      }

      req.user = {
        id: user.id,
        email: user.email || null,
        firstName: user.user_metadata?.full_name?.split(' ')[0] || user.user_metadata?.name?.split(' ')[0] || null,
        lastName: user.user_metadata?.full_name?.split(' ').slice(1).join(' ') || null,
        avatar_url: user.user_metadata?.avatar_url || user.user_metadata?.picture || null
      };
      req.authVerified = true;
    } catch (error) {
      // Token invalid or expired, treat as anonymous
      log.debug('Optional auth failed:', error.message);
      req.user = { id: 'anonymous', email: null };
    }

    next();
  } catch (error) {
    req.user = { id: 'anonymous', email: null };
    next();
  }
};

/**
 * Org-scoped role authorization.
 *
 * Source of truth for roles is `org_members`, not `auth.users.user_metadata`
 * (which is never populated). Use this for any route gated by an org-level
 * permission. Must run after `authenticate`.
 *
 * @param {string[]} allowedRoles  Roles permitted, e.g. ['owner','admin'].
 *   Valid values: 'owner' | 'admin' | 'manager' | 'member' | 'viewer'.
 * @param {(req)=>string|Promise<string|null>} resolveOrgId  Returns the
 *   org_id (workspace id) the request is acting on. May be async (e.g. to
 *   look up the org from a session/resource id).
 */
const authorizeOrgRole = (allowedRoles, resolveOrgId) => {
  return async (req, res, next) => {
    try {
      if (!req.user || !req.user.id || req.user.id === 'anonymous') {
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'Authentication required'
        });
      }

      const orgId = await resolveOrgId(req);
      if (!orgId) {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'Missing workspace/org id'
        });
      }

      const { data, error } = await supabase
        .from('org_members')
        .select('role')
        .eq('org_id', orgId)
        .eq('user_id', req.user.id)
        .maybeSingle();

      if (error) {
        log.error('authorizeOrgRole lookup failed:', error.message);
        return res.status(500).json({
          error: 'Authorization check failed',
          message: error.message
        });
      }

      if (!data) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'Not a member of this organization'
        });
      }

      if (!allowedRoles.includes(data.role)) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'Insufficient role for this organization'
        });
      }

      req.orgId = orgId;
      req.orgRole = data.role;
      next();
    } catch (err) {
      log.error('authorizeOrgRole error:', err.message);
      return res.status(500).json({
        error: 'Authorization check failed',
        message: err.message
      });
    }
  };
};

/**
 * API Key Authentication
 * For service-to-service communication.
 *
 * Fails closed: if `INTERNAL_API_KEY` is unset, the route returns 503 instead
 * of silently allowing the request through. Set the env var to enable it.
 */
const apiKeyAuth = (req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  const validApiKey = process.env.INTERNAL_API_KEY;

  if (!validApiKey) {
    log.error('[apiKeyAuth] INTERNAL_API_KEY is not set — service-to-service routes are disabled. Set it in your environment to enable.');
    return res.status(503).json({
      error: 'Service Unavailable',
      message: 'Service-to-service authentication is not configured on this backend'
    });
  }

  if (!apiKey || apiKey !== validApiKey) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid API key'
    });
  }

  req.isServiceRequest = true;
  next();
};

module.exports = {
  authenticate,
  optionalAuth,
  authorizeOrgRole,
  apiKeyAuth
};
