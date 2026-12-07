'use strict';

module.exports = function (RED) {
  function PdfGateConfigNode(config) {
    RED.nodes.createNode(this, config);
    this.name = config.name;
  }

  RED.nodes.registerType('pdfgate-config', PdfGateConfigNode, {
    credentials: {
      apiKey: { type: 'password' },
    },
  });
};
