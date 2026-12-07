'use strict';

const http = require('node:http');

const PDF_BYTES = Buffer.from('%PDF-1.4\n% mock pdf\n%%EOF\n');
const DOCUMENT = {
  id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  status: 'completed',
  type: 'from_html',
  size: PDF_BYTES.length,
  createdAt: '2026-12-01T10:00:00.000Z',
  expiresAt: '2026-12-02T10:00:00.000Z',
};

/** Reads the text fields and the file parts of a multipart body. */
function parseMultipart(body, contentType) {
  const boundary = /boundary=(.+)$/.exec(contentType)[1];
  const fields = {};
  const files = {};
  const raw = body.toString('latin1');

  for (const part of raw.split(`--${boundary}`)) {
    const match = /name="([^"]+)"(?:; filename="([^"]+)")?\r\n(?:Content-Type: ([^\r]+)\r\n)?\r\n([\s\S]*)\r\n$/.exec(part);
    if (!match) continue;
    const [, name, filename, type, content] = match;
    if (filename) {
      files[name] = { filename, contentType: type, data: Buffer.from(content, 'latin1') };
    } else {
      fields[name] = content;
    }
  }
  return { fields, files };
}

/**
 * A stand-in for the PDFGate API. It records every request and answers the
 * way the real endpoints do: PDF bytes by default, the document JSON when
 * jsonResponse is set, and a 422 when the request asks for a failure.
 */
function startMockApi() {
  const requests = [];
  let refusedOnce = false;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const contentType = String(req.headers['content-type'] || '');
      const record = { path: req.url, headers: req.headers, json: undefined, fields: {}, files: {} };

      if (contentType.includes('application/json')) {
        record.json = JSON.parse(body.toString('utf8'));
      } else if (contentType.includes('multipart/form-data')) {
        Object.assign(record, parseMultipart(body, contentType));
      }
      requests.push(record);

      const options = record.json || record.fields;
      const text = JSON.stringify(options);
      const limited = text.includes('RATE_LIMIT_ALWAYS') || (text.includes('RATE_LIMIT_ONCE') && !refusedOnce);
      if (limited) {
        refusedOnce = true;
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1' });
        res.end(JSON.stringify({ statusCode: 429, message: 'Too many requests.' }));
        return;
      }
      const fail = text.includes('FAIL');
      if (fail) {
        res.writeHead(422, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ statusCode: 422, message: 'The mock refused this request.' }));
        return;
      }

      if (req.url === '/forms/extract-data') {
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: 'Ada Lovelace', city: 'London' }));
        return;
      }

      if (options.jsonResponse === true || options.jsonResponse === 'true') {
        const document = { ...DOCUMENT };
        if (options.preSignedUrlExpiresIn) document.fileUrl = 'https://files.example/open/token';
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(document));
        return;
      }

      res.writeHead(201, { 'Content-Type': 'application/pdf' });
      res.end(PDF_BYTES);
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        requests,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

module.exports = { startMockApi, PDF_BYTES, DOCUMENT };
