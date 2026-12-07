'use strict';

const client = require('../lib/client');
const common = require('../lib/common');

function parseFieldNames(value) {
  if (Array.isArray(value)) return value.length > 0 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const names = value
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return names.length > 0 ? names : undefined;
}

module.exports = function (RED) {
  function PdfGateFlattenNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;

    common.attach(node, 'flattening', async (msg, onWait) => {
      const apiKey = common.apiKeyOf(RED, config);
      const input = await common.pdfInputOf(RED, config, node, msg);
      const fields = {
        fieldNames: parseFieldNames(config.fieldNames),
        ...common.outputFields(config),
        ...common.overrides(msg),
      };
      return client.processPdf(apiKey, '/forms/flatten', input, fields, [], onWait);
    });
  }

  RED.nodes.registerType('pdfgate-flatten', PdfGateFlattenNode);
};
