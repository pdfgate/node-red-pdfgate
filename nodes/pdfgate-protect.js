'use strict';

const client = require('../lib/client');
const common = require('../lib/common');

module.exports = function (RED) {
  function PdfGateProtectNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;

    common.attach(node, 'protecting', async (msg, onWait) => {
      const apiKey = common.apiKeyOf(RED, config);
      const input = await common.pdfInputOf(RED, config, node, msg);
      const credentials = node.credentials || {};
      const fields = {
        algorithm: config.algorithm,
        userPassword: credentials.userPassword,
        ownerPassword: credentials.ownerPassword,
        disablePrint: config.disablePrint ? true : undefined,
        disableCopy: config.disableCopy ? true : undefined,
        disableEditing: config.disableEditing ? true : undefined,
        encryptMetadata: config.encryptMetadata ? true : undefined,
        ...common.outputFields(config),
        ...common.overrides(msg),
      };
      return client.processPdf(apiKey, '/protect/pdf', input, fields, [], onWait);
    });
  }

  RED.nodes.registerType('pdfgate-protect', PdfGateProtectNode, {
    credentials: {
      userPassword: { type: 'password' },
      ownerPassword: { type: 'password' },
    },
  });
};
