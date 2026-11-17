'use strict';
const express = require('express');
const repo = require('../repo');
const { audit } = require('../users');
const { str } = require('../../lib/content');
const { idParam, flash } = require('../guards');

module.exports = function contentRoutes() {
  const r = express.Router();

  // Resolve and whitelist the collection name for every /c/:type route.
  r.param('type', (req, res, next, type) => {
    const t = repo.def(type);
    if (!t) return res.status(404).render('error', { title: 'Not found', message: 'Unknown content type.' });
    req.typeName = type; req.typeDef = t;
    next();
  });

  r.get('/c/:type', (req, res) => {
    const q = str(req.query.q, 100);
    const status = ['draft', 'published'].includes(req.query.status) ? req.query.status : '';
    const page = parseInt(str(req.query.page, 6), 10) || 1;
    res.render('list', { title: req.typeDef.label, typeName: req.typeName, t: req.typeDef, result: repo.list(req.typeName, { q, status, page }), q, status });
  });

  r.get('/c/:type/new', (req, res) => {
    const values = {};
    for (const f of req.typeDef.fields) values[f.name] = typeof f.default === 'function' ? f.default() : (f.default ?? '');
    res.render('edit', { title: `New ${req.typeDef.singular.toLowerCase()}`, typeName: req.typeName, t: req.typeDef, item: null, values, errors: {} });
  });

  r.post('/c/:type', (req, res) => {
    const { data, errors } = repo.validate(req.typeName, req.body, req.files);
    if (Object.keys(errors).length) {
      return res.status(422).render('edit', { title: `New ${req.typeDef.singular.toLowerCase()}`, typeName: req.typeName, t: req.typeDef, item: null, values: data, errors });
    }
    const id = repo.create(req.typeName, data);
    audit(req, 'content.create', req.typeName, id, data.title || data.name);
    flash(req, 'ok', `${req.typeDef.singular} created.`);
    res.redirect(303, `/c/${req.typeName}/${id}`);
  });

  r.get('/c/:type/:id', (req, res, next) => {
    const item = repo.get(req.typeName, idParam(req.params.id));
    if (!item) return next();
    res.render('edit', { title: `Edit ${req.typeDef.singular.toLowerCase()}`, typeName: req.typeName, t: req.typeDef, item, values: item, errors: {} });
  });

  r.post('/c/:type/:id', (req, res, next) => {
    const id = idParam(req.params.id);
    const item = repo.get(req.typeName, id);
    if (!item) return next();
    const { data, errors, toRemove } = repo.validate(req.typeName, req.body, req.files, item);
    if (Object.keys(errors).length) {
      return res.status(422).render('edit', { title: `Edit ${req.typeDef.singular.toLowerCase()}`, typeName: req.typeName, t: req.typeDef, item, values: { ...item, ...data }, errors });
    }
    repo.update(req.typeName, id, data, { regenerateSlug: req.body.regenerate_slug === 'on' });
    toRemove.forEach(repo.removeUpload);
    audit(req, 'content.update', req.typeName, id, data.title || data.name);
    flash(req, 'ok', 'Changes saved.');
    res.redirect(303, `/c/${req.typeName}/${id}`);
  });

  r.post('/c/:type/:id/delete', (req, res) => {
    const id = idParam(req.params.id);
    const item = repo.get(req.typeName, id);
    if (item && repo.remove(req.typeName, id)) {
      audit(req, 'content.delete', req.typeName, id, item.title || item.name);
      flash(req, 'ok', `${req.typeDef.singular} deleted.`);
    }
    res.redirect(303, `/c/${req.typeName}`);
  });

  return r;
};
