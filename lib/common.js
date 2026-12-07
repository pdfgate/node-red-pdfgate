'use strict';

const client = require('./client');

const DOCUMENT_ID = /^[a-f0-9]{24}$/i;

/** Returns the API key of the account the node points at, or throws. */
function apiKeyOf(RED, config) {
  const account = RED.nodes.getNode(config.account);
  if (!account) {
    throw new Error('No PDFGate account is selected. Open the node and choose one.');
  }
  const apiKey = String((account.credentials && account.credentials.apiKey) || '').trim();
  if (!client.isValidApiKey(apiKey)) {
    throw new Error('The PDFGate API key is missing or invalid. It starts with test_ or live_.');
  }
  return apiKey;
}

/** Reads a typed property (msg, flow, global, str, env) and waits for context stores. */
function evaluate(RED, value, type, node, msg) {
  return new Promise((resolve, reject) => {
    RED.util.evaluateNodeProperty(value, type || 'msg', node, msg, (error, result) => {
      if (error) reject(error);
      else resolve(result);
    });
  });
}

/**
 * Turns the value a flow passes in into the input of a processing endpoint:
 * a PDF Buffer is uploaded, a document id or a document object is referenced.
 */
function resolvePdfInput(value, label) {
  if (Buffer.isBuffer(value)) {
    if (value.length === 0) throw new Error(`${label} is an empty Buffer.`);
    return { file: value };
  }
  if (value instanceof Uint8Array) {
    return { file: Buffer.from(value) };
  }
  if (typeof value === 'string' && DOCUMENT_ID.test(value.trim())) {
    return { documentId: value.trim() };
  }
  if (value && typeof value === 'object' && typeof value.id === 'string') {
    return { documentId: value.id };
  }
  throw new Error(
    `${label} must be a PDF Buffer, a PDFGate document id, or a document object from another PDFGate node.`
  );
}

/** Reads the node's Input property and resolves it to a file or a document id. */
async function pdfInputOf(RED, config, node, msg) {
  const property = config.input || 'payload';
  const type = config.inputType || 'msg';
  const value = await evaluate(RED, property, type, node, msg);
  return resolvePdfInput(value, `${type}.${property}`);
}

/** The request fields that follow from the node's Output setting. */
function outputFields(config) {
  if (config.output !== 'document') return {};
  const seconds = Number(config.linkExpiry) || 3600;
  return {
    jsonResponse: true,
    preSignedUrlExpiresIn: config.includeLink ? seconds : undefined,
  };
}

/** Per-message API options: msg.pdfOptions, when it is a plain object. */
function overrides(msg) {
  const options = msg.pdfOptions;
  if (!options || typeof options !== 'object' || Array.isArray(options) || Buffer.isBuffer(options)) {
    return {};
  }
  return options;
}

function toNumber(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  return Number.isNaN(number) ? undefined : number;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function describe(result) {
  if (Buffer.isBuffer(result)) return formatSize(result.length);
  if (result && typeof result.id === 'string') return `document ${result.id}`;
  return 'done';
}

function shorten(text, length = 60) {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

/**
 * Wires a node's input handler: shows a status while the request runs, puts
 * the result in msg.payload, and reports failures through done(error) so a
 * Catch node can handle them. The handler gets `onWait`, which it passes to
 * the client so the status shows when a request waits for the rate limit.
 */
function attach(node, busyText, handler) {
  let running = 0;

  node.on('input', async (msg, send, done) => {
    running += 1;
    node.status({
      fill: 'blue',
      shape: 'dot',
      text: running > 1 ? `${busyText} (${running})` : busyText,
    });
    const started = Date.now();
    const onWait = (seconds) => {
      node.status({ fill: 'yellow', shape: 'ring', text: `rate limited, retrying in ${seconds}s` });
    };

    try {
      const result = await handler(msg, onWait);
      running -= 1;
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      node.status({ fill: 'green', shape: 'dot', text: `${describe(result)} in ${seconds}s` });
      msg.payload = result;
      send(msg);
      done();
    } catch (error) {
      running -= 1;
      node.status({ fill: 'red', shape: 'ring', text: shorten(error.message || 'failed') });
      done(error);
    }
  });

  node.on('close', () => {
    node.status({});
  });
}

module.exports = {
  apiKeyOf,
  evaluate,
  resolvePdfInput,
  pdfInputOf,
  outputFields,
  overrides,
  toNumber,
  formatSize,
  attach,
};
