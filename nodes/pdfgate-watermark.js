'use strict';

const client = require('../lib/client');
const common = require('../lib/common');

/** Names an image Buffer by its first bytes; the API accepts PNG and JPEG. */
function imageFileOf(value) {
  if (!Buffer.isBuffer(value) || value.length < 4) {
    throw new Error('The watermark image must be a PNG or JPEG Buffer.');
  }
  const isPng = value[0] === 0x89 && value[1] === 0x50 && value[2] === 0x4e && value[3] === 0x47;
  const isJpeg = value[0] === 0xff && value[1] === 0xd8 && value[2] === 0xff;
  if (!isPng && !isJpeg) {
    throw new Error('The watermark image must be a PNG or JPEG Buffer.');
  }
  return {
    field: 'watermark',
    filename: isPng ? 'watermark.png' : 'watermark.jpg',
    contentType: isPng ? 'image/png' : 'image/jpeg',
    data: value,
  };
}

module.exports = function (RED) {
  function PdfGateWatermarkNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;

    common.attach(node, 'watermarking', async (msg, onWait) => {
      const apiKey = common.apiKeyOf(RED, config);
      const input = await common.pdfInputOf(RED, config, node, msg);
      const perMessage = common.overrides(msg);
      const type = perMessage.type || config.watermarkType || 'text';

      const fields = {
        type,
        opacity: common.toNumber(config.opacity),
        rotate: common.toNumber(config.rotate),
        xPosition: common.toNumber(config.xPosition),
        yPosition: common.toNumber(config.yPosition),
        ...common.outputFields(config),
      };
      const files = [];

      if (type === 'image') {
        fields.imageWidth = common.toNumber(config.imageWidth);
        fields.imageHeight = common.toNumber(config.imageHeight);
        const image = await common.evaluate(RED, config.image, config.imageType, node, msg);
        files.push(imageFileOf(image));
      } else {
        fields.font = config.font;
        fields.fontSize = common.toNumber(config.fontSize);
        fields.fontColor = config.fontColor;
        if (!perMessage.text) {
          const text = await common.evaluate(RED, config.text, config.textType, node, msg);
          if (text === undefined || text === null || String(text).trim() === '') {
            throw new Error('The watermark text is empty.');
          }
          fields.text = String(text);
        }
      }

      return client.processPdf(apiKey, '/watermark/pdf', input, { ...fields, ...perMessage }, files, onWait);
    });
  }

  RED.nodes.registerType('pdfgate-watermark', PdfGateWatermarkNode);
};
