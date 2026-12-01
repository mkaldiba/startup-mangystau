const express = require('express');
const db = require('../db/database');
const categories = require('../constants/startup-categories');
const { notFound } = require('../utils/http-responses');

const router = express.Router();
const sortOrders = {
  newest: 'startups.created_at DESC, startups.id DESC',
  price_asc: 'startups.price_kzt ASC, startups.created_at DESC',
  price_desc: 'startups.price_kzt DESC, startups.created_at DESC',
  popular: 'startups.views_count DESC, startups.created_at DESC',
};

// SQLite-дің әдепкі lower() функциясы кирилл әріптерін толық өзгертпейді.
db.function('unicode_lower', (value) => String(value ?? '').toLocaleLowerCase('kk'));

router.get('/', (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 100);
  const requestedCategory = String(req.query.category || '');
  const category = categories.includes(requestedCategory) ? requestedCategory : '';
  const requestedSort = String(req.query.sort || 'newest');
  const sort = Object.hasOwn(sortOrders, requestedSort) ? requestedSort : 'newest';
  const conditions = ["startups.status = 'approved'"];
  const parameters = [];

  if (query) {
    conditions.push(`(
      instr(unicode_lower(startups.title), unicode_lower(?)) > 0 OR
      instr(unicode_lower(startups.short_description), unicode_lower(?)) > 0 OR
      instr(unicode_lower(startups.description), unicode_lower(?)) > 0
    )`);
    parameters.push(query, query, query);
  }
  if (category) {
    conditions.push('startups.category = ?');
    parameters.push(category);
  }

  const startups = db.prepare(`
    SELECT startups.id, startups.title, startups.short_description, startups.category,
           startups.price_kzt, startups.views_count, users.name AS author_name
    FROM startups
    JOIN users ON users.id = startups.user_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY ${sortOrders[sort]}
  `).all(...parameters);

  res.render('marketplace/index', {
    pageTitle: 'Стартаптар маркетплейсі',
    startups,
    categories,
    filters: { q: query, category, sort },
  });
});

router.get('/startups/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return notFound(res);

  const incrementViews = db.prepare(`
    UPDATE startups SET views_count = views_count + 1
    WHERE id = ? AND status = 'approved'
  `);
  if (!incrementViews.run(id).changes) return notFound(res);

  const startup = db.prepare(`
    SELECT startups.*, users.name AS author_name
    FROM startups
    JOIN users ON users.id = startups.user_id
    WHERE startups.id = ? AND startups.status = 'approved'
  `).get(id);
  if (!startup) return notFound(res);

  res.render('marketplace/show', {
    pageTitle: startup.title,
    startup,
    isOwner: req.session.user?.id === startup.user_id,
    formattedPrice: new Intl.NumberFormat('kk-KZ').format(startup.price_kzt),
  });
});

module.exports = router;
