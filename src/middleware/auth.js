const { forbidden } = require('../utils/http-responses');

function requireAuth(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login');
  }

  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  if (req.session.user.role !== 'admin') return forbidden(res);

  next();
}

module.exports = { requireAuth, requireAdmin };
