'use strict';

const client = require('../lib/client');
const common = require('../lib/common');

module.exports = function (RED) {
  function PdfGateGenerateNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;

    common.attach(node, 'generating', async (msg, onWait) => {
      const apiKey = common.apiKeyOf(RED, config);
      const perMessage = common.overrides(msg);

      const options = {
        pageSizeType: config.pageSizeType,
        orientation: config.orientation,
        header: config.header,
        footer: config.footer,
        emulateMediaType: config.emulateMediaType,
        // The API prints backgrounds unless told otherwise.
        printBackground: config.printBackground === false ? false : undefined,
        loadImages: config.loadImages ? true : undefined,
        enableFormFields: config.enableFormFields ? true : undefined,
        ...common.outputFields(config),
      };

      const margin = client.compact({
        top: config.marginTop,
        right: config.marginRight,
        bottom: config.marginBottom,
        left: config.marginLeft,
      });
      if (Object.keys(margin).length > 0) options.margin = margin;

      // A source named in msg.pdfOptions replaces the node's own source.
      if (!perMessage.html && !perMessage.url) {
        let source = await common.evaluate(RED, config.source, config.sourceType, node, msg);
        if (Buffer.isBuffer(source)) source = source.toString('utf8');
        if (typeof source !== 'string' || source.trim() === '') {
          const what = config.mode === 'url' ? 'a URL' : 'HTML';
          throw new Error(`The source is empty or not a string. The node expects ${what}.`);
        }
        options[config.mode === 'url' ? 'url' : 'html'] = config.mode === 'url' ? source.trim() : source;
      }

      return client.generatePdf(apiKey, { ...options, ...perMessage }, onWait);
    });
  }

  RED.nodes.registerType('pdfgate-generate', PdfGateGenerateNode);
};
