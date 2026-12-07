'use strict';

const client = require('../lib/client');
const common = require('../lib/common');

module.exports = function (RED) {
  function PdfGateCompressNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;

    common.attach(node, 'compressing', async (msg, onWait) => {
      const apiKey = common.apiKeyOf(RED, config);
      const input = await common.pdfInputOf(RED, config, node, msg);
      const fields = {
        linearize: config.linearize ? true : undefined,
        ...common.outputFields(config),
        ...common.overrides(msg),
      };
      return client.processPdf(apiKey, '/compress/pdf', input, fields, [], onWait);
    });
  }

  RED.nodes.registerType('pdfgate-compress', PdfGateCompressNode);
};
