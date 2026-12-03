const { forbidden } = require('../utils/http-responses');
const db = require('../db/database');

function refreshSessionUser(req, res, next) {
  const sessionUser = req.session?.user;
  if (!sessionUser) {
    res.locals.currentUser = null;
    return next();
  }

  const user = db.prepare('SELECT id, name, role, is_active FROM users WHERE id = ?').get(sessionUser.id);
  if (!user || user.is_active !== 1) {
    return req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie('connect.sid', { httpOnly: true, sameSite: 'lax' });
      res.locals.currentUser = null;
      next();
    });
  }

  req.session.user = { id: user.id, name: user.name, role: user.role };
  res.locals.currentUser = req.session.user;
  next();
}

function requireAuth(req, res, next) {
  if (!req.session?.user) {
    return res.redirect('/login');
  }

  next();
}

function requireAdmin(req, res, next) {
  if (!req.session?.user) return res.redirect('/admin/login');
  if (req.session.user.role !== 'admin') return forbidden(res);

  next();
}

module.exports = { refreshSessionUser, requireAuth, requireAdmin };
