'use strict';

const http = require('node:http');
const https = require('node:https');
const { randomBytes } = require('node:crypto');
const { version } = require('../package.json');

const SANDBOX_URL = 'https://api-sandbox.pdfgate.com';
const LIVE_URL = 'https://api.pdfgate.com';
const USER_AGENT = `node-red-pdfgate/${version}`;

// A render may take up to 15 minutes on the API side.
const GENERATE_TIMEOUT_MS = 16 * 60 * 1000;
const PROCESS_TIMEOUT_MS = 5 * 60 * 1000;

// A request refused with 429 is sent again after the wait the API asks for.
const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RATE_LIMIT_WAIT_SECONDS = 60;

class PdfGateError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'PdfGateError';
    this.statusCode = details.statusCode;
    this.retryAfter = details.retryAfter;
    this.body = details.body;
  }
}

function isValidApiKey(apiKey) {
  return typeof apiKey === 'string' && (apiKey.startsWith('test_') || apiKey.startsWith('live_'));
}

function baseUrlFor(apiKey) {
  // PDFGATE_API_URL points the nodes at another server, for example a local test server.
  if (process.env.PDFGATE_API_URL) return process.env.PDFGATE_API_URL.replace(/\/+$/, '');
  return apiKey.startsWith('test_') ? SANDBOX_URL : LIVE_URL;
}

function isEmpty(value) {
  return value === undefined || value === null || value === '';
}

/** Drops undefined, null and empty string values, one level deep. */
function compact(object) {
  const result = {};
  for (const [key, value] of Object.entries(object || {})) {
    if (!isEmpty(value)) result[key] = value;
  }
  return result;
}

function fieldToString(value) {
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function buildMultipart(fields, files) {
  const boundary = `----pdfgate${randomBytes(12).toString('hex')}`;
  const chunks = [];

  for (const [name, value] of Object.entries(compact(fields))) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${fieldToString(value)}\r\n`
      )
    );
  }

  for (const file of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\n` +
          `Content-Type: ${file.contentType}\r\n\r\n`
      )
    );
    chunks.push(file.data);
    chunks.push(Buffer.from('\r\n'));
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function errorMessageFrom(statusCode, bodyText) {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText);
    const message = Array.isArray(parsed.message) ? parsed.message.join('; ') : parsed.message;
    detail = message || parsed.error || '';
  } catch {
    detail = bodyText.slice(0, 300);
  }
  return `PDFGate API error ${statusCode}${detail ? `: ${detail}` : ''}`;
}

function send({ apiKey, path, body, contentType, timeout }) {
  const url = new URL(baseUrlFor(apiKey) + path);
  const transport = url.protocol === 'http:' ? http : https;

  return new Promise((resolve, reject) => {
    const request = transport.request(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': contentType,
          'Content-Length': body.length,
          'User-Agent': USER_AGENT,
        },
        timeout,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('error', (error) =>
          reject(new PdfGateError(`PDFGate request failed: ${error.message}`))
        );
        response.on('end', () => {
          const data = Buffer.concat(chunks);
          const status = response.statusCode || 0;
          const type = String(response.headers['content-type'] || '');

          if (status < 200 || status >= 300) {
            const text = data.toString('utf8');
            const retryAfter = Number(response.headers['retry-after']) || undefined;
            reject(
              new PdfGateError(errorMessageFrom(status, text), {
                statusCode: status,
                retryAfter,
                body: text.slice(0, 2048),
              })
            );
            return;
          }

          if (type.includes('application/json')) {
            try {
              resolve(JSON.parse(data.toString('utf8')));
            } catch {
              reject(new PdfGateError('PDFGate returned a response that is not valid JSON'));
            }
            return;
          }

          resolve(data);
        });
      }
    );

    request.on('timeout', () => {
      request.destroy(new PdfGateError(`PDFGate request timed out after ${timeout / 1000} seconds`));
    });
    request.on('error', (error) => {
      reject(
        error instanceof PdfGateError
          ? error
          : new PdfGateError(`PDFGate request failed: ${error.message}`)
      );
    });

    request.end(body);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sends a request and repeats it when the API answers 429 (too many
 * requests). It waits for the Retry-After of the response, or 1, 2 and 4
 * seconds when there is none. `onWait(seconds)` is called before each wait.
 */
async function sendWithRetry(request, onWait) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send(request);
    } catch (error) {
      if (error.statusCode !== 429 || attempt >= MAX_RATE_LIMIT_RETRIES) throw error;
      const seconds = Math.min(error.retryAfter || 2 ** attempt, MAX_RATE_LIMIT_WAIT_SECONDS);
      if (onWait) onWait(seconds);
      await sleep(seconds * 1000);
    }
  }
}

/**
 * POST /v1/generate/pdf. Returns a Buffer, or the document JSON when
 * options.jsonResponse is true.
 */
function generatePdf(apiKey, options, onWait) {
  const body = Buffer.from(JSON.stringify(compact(options)));
  return sendWithRetry(
    {
      apiKey,
      path: '/v1/generate/pdf',
      body,
      contentType: 'application/json',
      timeout: GENERATE_TIMEOUT_MS,
    },
    onWait
  );
}

/**
 * POST to a processing endpoint. `input` is { file: Buffer } or
 * { documentId: string }. `files` holds extra uploads such as a watermark image.
 */
function processPdf(apiKey, path, input, fields = {}, files = [], onWait) {
  const allFiles = [...files];
  const allFields = { ...fields };

  if (input.file) {
    allFiles.unshift({
      field: 'file',
      filename: 'document.pdf',
      contentType: 'application/pdf',
      data: input.file,
    });
  } else {
    allFields.documentId = input.documentId;
  }

  const { body, contentType } = buildMultipart(allFields, allFiles);
  return sendWithRetry({ apiKey, path, body, contentType, timeout: PROCESS_TIMEOUT_MS }, onWait);
}

module.exports = {
  PdfGateError,
  isValidApiKey,
  baseUrlFor,
  compact,
  buildMultipart,
  generatePdf,
  processPdf,
};
