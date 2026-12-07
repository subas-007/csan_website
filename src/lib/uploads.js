'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');

/**
 * Uploads are held in memory, the real type is detected from magic bytes (the client-supplied
 * filename and MIME type are ignored), and the file is written under a random name.
 * SVG/HTML are never accepted (script-capable formats).
 */
const SIGNATURES = [
  { ext: 'jpg', kind: 'image', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', kind: 'image', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: 'gif', kind: 'image', test: (b) => ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('latin1')) },
  { ext: 'webp', kind: 'image', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { ext: 'pdf', kind: 'document', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.uploadMaxBytes, files: 4, fields: 60, fieldSize: 200 * 1024, parts: 70 },
});

function detect(buf) {
  if (!buf || buf.length < 12) return null;
  return SIGNATURES.find((s) => s.test(buf)) || null;
}

const STORED_NAME = /^[A-Za-z0-9-]+\.(?:jpg|png|gif|webp|pdf)$/;

/** Validates the real file type and writes it under a random name. Returns the stored file name or throws. */
function writeUpload(file, allowedKinds, dir) {
  const sig = detect(file.buffer);
  if (!sig || !allowedKinds.includes(sig.kind)) {
    const e = new Error(`Unsupported file type. Allowed: ${allowedKinds.includes('document') ? 'JPG, PNG, WEBP, GIF, PDF' : 'JPG, PNG, WEBP, GIF'}.`);
    e.userFacing = true;
    throw e;
  }
  const name = `${Date.now().toString(36)}-${crypto.randomBytes(12).toString('hex')}.${sig.ext}`;
  fs.writeFileSync(path.join(dir, name), file.buffer, { mode: 0o640, flag: 'wx' });
  return name;
}

/** Persists an uploaded file if it matches an allowed kind. Returns the public path or throws. */
function saveUpload(file, allowedKinds = ['image']) {
  return `/uploads/${writeUpload(file, allowedKinds, config.uploadDir)}`;
}

/** Stores a payment proof privately (image or PDF). Returns only the file name; it is never publicly served. */
function savePrivateUpload(file) {
  return writeUpload(file, ['image', 'document'], config.membershipProofDir);
}

/** Deletes a private file by its stored name, only if the name matches the expected pattern. */
function removePrivateUpload(name) {
  if (!STORED_NAME.test(name || '')) return;
  fs.rm(path.join(config.membershipProofDir, name), { force: true }, () => {});
}

/** Deletes a previously uploaded file, only if it is a plain file inside the upload directory. */
function removeUpload(publicPath) {
  const m = /^\/uploads\/([A-Za-z0-9-]+\.(?:jpg|png|gif|webp|pdf))$/.exec(publicPath || '');
  if (!m) return;
  const full = path.join(config.uploadDir, m[1]);
  if (path.dirname(full) !== config.uploadDir) return;
  fs.rm(full, { force: true }, () => {});
}

/** Static serving for /uploads with hardened headers (no sniffing, sandboxed, PDFs downloaded). */
function serveUploads(express) {
  return express.static(config.uploadDir, {
    index: false, dotfiles: 'deny', fallthrough: true, maxAge: '30d',
    setHeaders(res, filePath) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      if (filePath.endsWith('.pdf')) res.setHeader('Content-Disposition', 'attachment');
    },
  });
}

module.exports = { upload, saveUpload, savePrivateUpload, removeUpload, removePrivateUpload, serveUploads, detect, STORED_NAME };
