'use strict';

const assert = require('node:assert/strict');
const helper = require('node-red-node-test-helper');
const { startMockApi, PDF_BYTES, DOCUMENT } = require('./helpers/mockApi');

const nodes = [
  require('../nodes/pdfgate-config.js'),
  require('../nodes/pdfgate-generate.js'),
  require('../nodes/pdfgate-compress.js'),
  require('../nodes/pdfgate-watermark.js'),
  require('../nodes/pdfgate-protect.js'),
  require('../nodes/pdfgate-flatten.js'),
  require('../nodes/pdfgate-extract-form-data.js'),
];

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const API_KEY = 'test_0123456789abcdef';

helper.init(require.resolve('node-red'));

/** Builds a flow of one PDFGate node wired to a helper node. */
function flowOf(type, settings = {}) {
  return [
    { id: 'account', type: 'pdfgate-config', name: 'sandbox' },
    {
      id: 'node',
      type,
      account: 'account',
      input: 'payload',
      inputType: 'msg',
      wires: [['out']],
      ...settings,
    },
    { id: 'out', type: 'helper' },
  ];
}

function load(flow, credentials = {}) {
  return helper.load(nodes, flow, { account: { apiKey: API_KEY }, ...credentials });
}

/** Sends a message into the node and resolves with what it emits. */
function run(msg) {
  return new Promise((resolve, reject) => {
    helper.getNode('out').on('input', resolve);
    helper.getNode('node').on('call:error', (call) => reject(call.firstArg));
    helper.getNode('node').receive(msg);
  });
}

describe('PDFGate nodes', function () {
  let api;

  before(async function () {
    api = await startMockApi();
    process.env.PDFGATE_API_URL = api.url;
  });

  after(async function () {
    delete process.env.PDFGATE_API_URL;
    await api.close();
  });

  beforeEach(function (done) {
    api.requests.length = 0;
    helper.startServer(done);
  });

  afterEach(async function () {
    await helper.unload();
    await new Promise((resolve) => helper.stopServer(resolve));
  });

  describe('generate pdf', function () {
    it('converts HTML from msg.payload to a PDF Buffer', async function () {
      await load(
        flowOf('pdfgate-generate', {
          mode: 'html',
          source: 'payload',
          sourceType: 'msg',
          pageSizeType: 'a4',
          orientation: 'landscape',
          marginTop: '20mm',
          printBackground: true,
          output: 'buffer',
        })
      );
      const msg = await run({ payload: '<h1>Hello</h1>', topic: 'kept' });

      assert.ok(Buffer.isBuffer(msg.payload));
      assert.deepEqual(msg.payload, PDF_BYTES);
      assert.equal(msg.topic, 'kept');

      const [request] = api.requests;
      assert.equal(request.path, '/v1/generate/pdf');
      assert.equal(request.headers.authorization, `Bearer ${API_KEY}`);
      assert.match(request.headers['user-agent'], /^node-red-pdfgate\//);
      assert.deepEqual(request.json, {
        html: '<h1>Hello</h1>',
        pageSizeType: 'a4',
        orientation: 'landscape',
        margin: { top: '20mm' },
      });
    });

    it('asks the API to wait for images only when the box is ticked', async function () {
      await load(flowOf('pdfgate-generate', { mode: 'html', source: 'payload', sourceType: 'msg', loadImages: true }));
      await run({ payload: '<img src="https://example.com/a.png">' });
      assert.equal(api.requests[0].json.loadImages, true);
    });

    it('accepts HTML as a Buffer, as a Read file node produces it', async function () {
      await load(flowOf('pdfgate-generate', { mode: 'html', source: 'payload', sourceType: 'msg' }));
      await run({ payload: Buffer.from('<p>from a file</p>') });
      assert.equal(api.requests[0].json.html, '<p>from a file</p>');
    });

    it('converts a URL and lets msg.pdfOptions override the node settings', async function () {
      await load(
        flowOf('pdfgate-generate', {
          mode: 'url',
          source: 'https://example.com/report',
          sourceType: 'str',
          orientation: 'portrait',
          printBackground: false,
        })
      );
      await run({ payload: 'ignored', pdfOptions: { orientation: 'landscape', delay: 500 } });

      assert.deepEqual(api.requests[0].json, {
        url: 'https://example.com/report',
        orientation: 'landscape',
        printBackground: false,
        delay: 500,
      });
    });

    it('lets msg.pdfOptions replace the source', async function () {
      await load(flowOf('pdfgate-generate', { mode: 'html', source: 'payload', sourceType: 'msg' }));
      await run({ payload: '<p>unused</p>', pdfOptions: { url: 'https://example.com' } });
      assert.deepEqual(api.requests[0].json, { url: 'https://example.com' });
    });

    it('returns the document details with a download link when asked', async function () {
      await load(
        flowOf('pdfgate-generate', {
          mode: 'html',
          source: 'payload',
          sourceType: 'msg',
          output: 'document',
          includeLink: true,
          linkExpiry: 600,
        })
      );
      const msg = await run({ payload: '<p>stored</p>' });

      assert.equal(api.requests[0].json.jsonResponse, true);
      assert.equal(api.requests[0].json.preSignedUrlExpiresIn, 600);
      assert.equal(msg.payload.id, DOCUMENT.id);
      assert.equal(msg.payload.fileUrl, 'https://files.example/open/token');
    });

    it('reports an API error to the Catch mechanism with the API message', async function () {
      await load(flowOf('pdfgate-generate', { mode: 'html', source: 'payload', sourceType: 'msg' }));
      await assert.rejects(run({ payload: '<p>FAIL</p>' }), (error) => {
        assert.equal(error.statusCode, 422);
        assert.match(error.message, /PDFGate API error 422: The mock refused this request\./);
        return true;
      });
    });

    it('waits and sends the request again when the API answers 429', async function () {
      this.timeout(5000);
      await load(flowOf('pdfgate-generate', { mode: 'html', source: 'payload', sourceType: 'msg' }));
      const statuses = [];
      helper.getNode('node').on('call:status', (call) => statuses.push(call.firstArg.text));
      const msg = await run({ payload: '<p>RATE_LIMIT_ONCE</p>' });

      assert.equal(api.requests.length, 2);
      assert.deepEqual(msg.payload, PDF_BYTES);
      assert.ok(statuses.includes('rate limited, retrying in 1s'));
    });

    it('fails without calling the API when the source is empty', async function () {
      await load(flowOf('pdfgate-generate', { mode: 'html', source: 'payload', sourceType: 'msg' }));
      await assert.rejects(run({ payload: '   ' }), /source is empty/);
      assert.equal(api.requests.length, 0);
    });

    it('fails without calling the API when the key has the wrong format', async function () {
      await helper.load(
        nodes,
        flowOf('pdfgate-generate', { mode: 'html', source: 'payload', sourceType: 'msg' }),
        { account: { apiKey: 'not-a-key' } }
      );
      await assert.rejects(run({ payload: '<p>x</p>' }), /API key is missing or invalid/);
      assert.equal(api.requests.length, 0);
    });
  });

  describe('compress pdf', function () {
    it('uploads a PDF Buffer and returns the compressed file', async function () {
      await load(flowOf('pdfgate-compress', { linearize: true, output: 'buffer' }));
      const msg = await run({ payload: PDF_BYTES });

      const [request] = api.requests;
      assert.equal(request.path, '/compress/pdf');
      assert.deepEqual(request.files.file.data, PDF_BYTES);
      assert.equal(request.files.file.contentType, 'application/pdf');
      assert.deepEqual(request.fields, { linearize: 'true' });
      assert.deepEqual(msg.payload, PDF_BYTES);
    });

    it('references a document from an earlier PDFGate node and uploads nothing', async function () {
      await load(flowOf('pdfgate-compress', { output: 'document' }));
      const msg = await run({ payload: { ...DOCUMENT } });

      const [request] = api.requests;
      assert.deepEqual(request.files, {});
      assert.deepEqual(request.fields, { documentId: DOCUMENT.id, jsonResponse: 'true' });
      assert.equal(msg.payload.id, DOCUMENT.id);
    });

    it('accepts a document id string', async function () {
      await load(flowOf('pdfgate-compress', {}));
      await run({ payload: 'bbbbbbbbbbbbbbbbbbbbbbbb' });
      assert.equal(api.requests[0].fields.documentId, 'bbbbbbbbbbbbbbbbbbbbbbbb');
    });

    it('rejects an input that is neither a PDF nor a document', async function () {
      await load(flowOf('pdfgate-compress', {}));
      await assert.rejects(run({ payload: 42 }), /msg\.payload must be a PDF Buffer/);
      assert.equal(api.requests.length, 0);
    });

    it('reads the PDF from another message property', async function () {
      await load(flowOf('pdfgate-compress', { input: 'report.pdf' }));
      await run({ payload: 'something else', report: { pdf: PDF_BYTES } });
      assert.deepEqual(api.requests[0].files.file.data, PDF_BYTES);
    });
  });

  describe('watermark pdf', function () {
    it('stamps a text taken from the message', async function () {
      await load(
        flowOf('pdfgate-watermark', {
          watermarkType: 'text',
          text: 'stamp',
          textType: 'msg',
          font: 'helvetica-bold',
          fontSize: '48',
          fontColor: '#ff0000',
          opacity: '0.3',
          rotate: '45',
        })
      );
      await run({ payload: PDF_BYTES, stamp: 'DRAFT' });

      const [request] = api.requests;
      assert.equal(request.path, '/watermark/pdf');
      assert.deepEqual(request.fields, {
        type: 'text',
        opacity: '0.3',
        rotate: '45',
        font: 'helvetica-bold',
        fontSize: '48',
        fontColor: '#ff0000',
        text: 'DRAFT',
      });
    });

    it('uploads an image watermark and names it by its type', async function () {
      await load(
        flowOf('pdfgate-watermark', {
          watermarkType: 'image',
          image: 'watermark',
          imageType: 'msg',
          imageWidth: '120',
        })
      );
      await run({ payload: PDF_BYTES, watermark: PNG });

      const [request] = api.requests;
      assert.equal(request.fields.type, 'image');
      assert.equal(request.fields.imageWidth, '120');
      assert.equal(request.files.watermark.filename, 'watermark.png');
      assert.equal(request.files.watermark.contentType, 'image/png');
      assert.deepEqual(request.files.watermark.data, PNG);
    });

    it('rejects an image that is not a PNG or JPEG', async function () {
      await load(
        flowOf('pdfgate-watermark', { watermarkType: 'image', image: 'watermark', imageType: 'msg' })
      );
      await assert.rejects(
        run({ payload: PDF_BYTES, watermark: Buffer.from('GIF89a..') }),
        /must be a PNG or JPEG Buffer/
      );
    });

    it('rejects an empty text', async function () {
      await load(flowOf('pdfgate-watermark', { watermarkType: 'text', text: '', textType: 'str' }));
      await assert.rejects(run({ payload: PDF_BYTES }), /watermark text is empty/);
    });
  });

  describe('protect pdf', function () {
    it('sends the passwords from the node credentials and the restrictions', async function () {
      await load(
        flowOf('pdfgate-protect', { algorithm: 'AES256', disablePrint: true, disableCopy: false }),
        { node: { userPassword: 'open-me', ownerPassword: 'owner-secret' } }
      );
      await run({ payload: PDF_BYTES });

      const [request] = api.requests;
      assert.equal(request.path, '/protect/pdf');
      assert.deepEqual(request.fields, {
        algorithm: 'AES256',
        userPassword: 'open-me',
        ownerPassword: 'owner-secret',
        disablePrint: 'true',
      });
    });

    it('lets msg.pdfOptions set a password per message', async function () {
      await load(flowOf('pdfgate-protect', { algorithm: 'AES128' }));
      await run({ payload: PDF_BYTES, pdfOptions: { userPassword: 'per-message' } });
      assert.equal(api.requests[0].fields.userPassword, 'per-message');
    });
  });

  describe('flatten pdf', function () {
    it('flattens the whole form by default', async function () {
      await load(flowOf('pdfgate-flatten', { fieldNames: '' }));
      await run({ payload: PDF_BYTES });
      assert.equal(api.requests[0].path, '/forms/flatten');
      assert.deepEqual(api.requests[0].fields, {});
    });

    it('sends the listed field names as a JSON array', async function () {
      await load(flowOf('pdfgate-flatten', { fieldNames: 'signature, date ,' }));
      await run({ payload: PDF_BYTES });
      assert.equal(api.requests[0].fields.fieldNames, '["signature","date"]');
    });
  });

  describe('extract form data', function () {
    it('returns the form values as an object', async function () {
      await load(flowOf('pdfgate-extract-form-data', {}));
      const msg = await run({ payload: PDF_BYTES });
      assert.equal(api.requests[0].path, '/forms/extract-data');
      assert.deepEqual(msg.payload, { name: 'Ada Lovelace', city: 'London' });
    });
  });
});
