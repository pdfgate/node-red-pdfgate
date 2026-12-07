'use strict';

const client = require('../lib/client');
const common = require('../lib/common');

module.exports = function (RED) {
  function PdfGateExtractFormDataNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;

    common.attach(node, 'reading form', async (msg, onWait) => {
      const apiKey = common.apiKeyOf(RED, config);
      const input = await common.pdfInputOf(RED, config, node, msg);
      return client.processPdf(apiKey, '/forms/extract-data', input, {}, [], onWait);
    });
  }

  RED.nodes.registerType('pdfgate-extract-form-data', PdfGateExtractFormDataNode);
};
