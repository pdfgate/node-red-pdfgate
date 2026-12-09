# PDFGate nodes for Node-RED

Generate PDFs in your Node-RED flows with the PDFGate [HTML to PDF API](https://pdfgate.com/api/html-to-pdf). The package also has nodes that compress, watermark, protect and flatten an existing PDF and read the data of a PDF form, all through the [PDFGate PDF API](https://pdfgate.com/api).

A typical flow fills an HTML template with the data of a message, converts it to a PDF and passes the file to the next node as a Buffer. From there you can write it to disk, attach it to an email or return it from an HTTP endpoint.

![A Node-RED flow that fills an HTML invoice template, converts it to PDF and writes the file](https://raw.githubusercontent.com/pdfgate/node-red-pdfgate/main/art/flow-html-template-to-pdf.png)

## Nodes

| Node | What it does |
| --- | --- |
| **generate pdf** | Converts HTML or a public web page to a PDF |
| **compress pdf** | Reduces the file size of a PDF |
| **watermark pdf** | Stamps a text or an image on every page |
| **protect pdf** | Adds a password and blocks printing, copying or editing |
| **flatten pdf** | Turns fillable form fields into fixed page content |
| **extract form data** | Returns the values of a PDF form as JSON |

All six appear in the palette under **PDFGate**.

## Install

Open the Node-RED menu, choose **Manage palette**, go to the **Install** tab and search for `@pdfgate/node-red-pdfgate`.

You can also install it from the command line in your Node-RED user directory, which is usually `~/.node-red`.

```bash
npm install @pdfgate/node-red-pdfgate
```

The package needs Node-RED 3.0 or later and Node.js 18 or later. It has no other dependencies.

## Connect your PDFGate account

Every node has an **Account** field. Add an account there once and paste your API key from the [PDFGate dashboard](https://dashboard.pdfgate.com). The other PDFGate nodes can then reuse it.

A key that starts with `test_` uses the sandbox. Sandbox documents carry a watermark and do not count against a plan, so it is a good place to build a flow. Every node adds that watermark to the file it returns, so a PDF that passes through several nodes gets larger at each step in the sandbox. This does not happen with a production key. A key that starts with `live_` uses production. To use both in one flow, add one account for each key and pick the account per node.

Node-RED stores the key with its credentials. It is not included when you export a flow.

The nodes only make outgoing HTTPS requests to the PDFGate API. Your Node-RED instance does not need a public address, so they also work on a device behind a router or a firewall.

## Generate a PDF from HTML or a URL

The **generate pdf** node takes HTML from `msg.payload` by default. Pair it with the core Template node, which fills Mustache placeholders such as `{{payload.customer}}` from the message. The result is ordinary HTML and CSS, so the invoice or report looks the way you designed it in a browser.

To convert a web page, switch **Convert** to "A web page (URL)" and put the address in `msg.payload` or type it into **Source**. PDFGate has to reach the page over the internet. For a page on your local network, fetch it with an HTTP request node and send its HTML to the generate pdf node.

![The settings of the generate pdf node](https://raw.githubusercontent.com/pdfgate/node-red-pdfgate/main/art/generate-pdf-node-settings.png)

| Setting | Description |
| --- | --- |
| Convert | HTML or a web page |
| Source | Where the HTML or URL comes from. A message property, a flow or global value, or a fixed string |
| Page size | A4 by default. Letter, Legal, Tabloid, Ledger and A0 to A6 are available |
| Orientation | Portrait or landscape |
| Margins | Top, right, bottom and left as CSS lengths such as `20mm` or `1in` |
| Header, Footer | HTML repeated at the top or bottom of each page |
| CSS media | Render with the print or the screen stylesheet |
| Print background | Keep background colours and images |
| Wait for images | Scroll through the page and wait until every image has loaded, for up to 10 seconds |
| Fillable fields | Turn HTML inputs, selects and textareas into fillable PDF form fields |
| Output | The PDF file as a Buffer, or the document details as JSON |

The generate endpoint has more options than the form shows. Send any of them in `msg.pdfOptions` and they are merged over the node settings for that message.

```javascript
msg.pdfOptions = {
  orientation: "landscape",
  waitForSelector: "#chart-ready",
  css: "body { font-size: 11pt; }"
};
return msg;
```

## Work with an existing PDF

The other five nodes take a PDF from `msg.payload` and put their result back in `msg.payload`. The input can be a Buffer from any source, for example a Read file node, an HTTP request node or another PDFGate node.

The examples below read a file from disk with the core Read file node. Set its **Output** to "a single Buffer object", because the default output is text and a PDF is binary.

Like the generate pdf node, the compress, watermark, protect and flatten nodes merge `msg.pdfOptions` over their settings for one message.

### Compress a PDF

**compress pdf** rewrites the internal structure of the file to make it smaller. The pages look the same. Tick **Linearize** if the PDF will be opened from a web server, so the first page appears before the whole file has downloaded.

This flow shrinks a manual before it is stored.

```text
Inject → Read file (/data/manual.pdf) → compress pdf → Write file (/data/manual-small.pdf)
```

Apart from the account, the node needs no settings for this. When it finishes, the status under the node shows the size of the new file and the time the request took, for example `106.2 kB in 0.7s`.

To linearize only some files, leave the box unticked and set the option on the message in a Function node.

```javascript
msg.pdfOptions = { linearize: true };
return msg;
```

### Add a watermark to a PDF

**watermark pdf** stamps every page with a text such as "DRAFT" or with a PNG or JPEG image. You can set the font, size, colour, opacity, rotation and position. Without a position the watermark sits in the centre of the page.

This flow stamps the name of a customer on a copy of a price list. A Function node puts the text on the message, and the **Text** field of the watermark node reads it from there.

```text
Inject → Function → Read file (/data/price-list.pdf) → watermark pdf → Write file (/data/price-list-acme.pdf)
```

```javascript
msg.customer = "Copy for Acme Ltd";
return msg;
```

| Setting | Value |
| --- | --- |
| Watermark | Text |
| Text | `msg.customer` |
| Font | Helvetica Bold |
| Font size | `48` |
| Colour | `#cc0000` |
| Opacity | `0.3` |
| Rotate | `45` |

To stamp a logo, set **Watermark** to "Image". The node then reads a PNG or JPEG Buffer from `msg.watermark`. Read the logo first and move it there with a Change node, then read the PDF. The Read file node for the logo also needs its **Output** set to "a single Buffer object".

```text
Inject → Read file (/data/logo.png) → Change (move msg.payload to msg.watermark) → Read file (/data/price-list.pdf) → watermark pdf → Write file
```

The bundled example flow **Watermark a PDF with a logo** has this wiring ready to import. It downloads the logo with an HTTP request node, which works the same way when its **Return** is set to "a binary buffer".

### Password protect a PDF

**protect pdf** encrypts the file with AES 256 or AES 128. Set a password that is asked when the PDF is opened, an owner password, or only restrictions on printing, copying and editing. With AES 256 an open password needs an owner password as well. Keep in mind that restrictions without an open password depend on the PDF viewer respecting them. Use an open password when the content must stay private.

This flow locks a statement so that it opens only with a password and cannot be printed.

```text
Inject → Read file (/data/statement.pdf) → protect pdf → Write file (/data/statement-protected.pdf)
```

| Setting | Value |
| --- | --- |
| Open password | The password your reader types to open the file |
| Owner password | A second password that you keep |
| Encryption | AES 256 bit |
| Do not allow printing | Ticked |

Both passwords are stored with the Node-RED credentials, like the API key. To give each file its own open password, leave that field empty and set it on the message in a Function node before the protect node. In this example the password arrives in `msg.accessCode`.

```javascript
msg.pdfOptions = { userPassword: msg.accessCode };
return msg;
```

### Flatten a PDF form

**flatten pdf** makes the answers of a filled form permanent. The values stay visible on the page, but they can no longer be changed in a PDF viewer.

This flow turns a filled inspection form into a final record.

```text
Inject → Read file (/data/inspection-filled.pdf) → flatten pdf → Write file (/data/inspection-final.pdf)
```

Leave **Only fields** empty to flatten the whole form. To keep some fields fillable, list the fields to flatten, separated by commas. With `inspector, machine` in that field, those two become fixed text and every other field of the form can still be filled.

The same list can come from the message.

```javascript
msg.pdfOptions = { fieldNames: ["inspector", "machine"] };
return msg;
```

The bundled example flow **Flatten a filled PDF form** creates such a form, flattens it and reads the result back to show that no fields are left.

### Extract data from a PDF form

**extract form data** reads the form fields of a PDF and returns one property per field in `msg.payload`. Use it to move the answers of a returned form into a database or a spreadsheet.

This flow reads the same inspection form and shows its values in the debug sidebar.

```text
Inject → Read file (/data/inspection-filled.pdf) → extract form data → Debug
```

```json
{
  "inspector": "Harry Potter",
  "machine": "Press 4",
  "notes": "No leaks."
}
```

Each property has the name of its form field, so the next node can use `msg.payload.machine` directly. A PDF without form fields returns an empty object.

## Chaining nodes

By default each node outputs the PDF as a Buffer, and the next PDFGate node uploads that Buffer again. This needs no setup and suits most flows.

For large files you can avoid the repeated upload. Set **Output** to "Document details" and the node returns a JSON record with the `id` of the stored document. The next PDFGate node accepts that record, or the id alone, as its input and works on the stored copy. This mode needs file storage, which you switch on in the PDFGate dashboard under Settings, Storage. The same setting lets a node include a temporary download link in the record.

## Example flows

The package includes six flows. Open the Node-RED menu, choose **Import**, then **Examples**, and look under `@pdfgate/node-red-pdfgate`.

1. **HTML template to PDF file** fills an invoice template and writes `invoice.pdf`.
2. **Web page to PDF over HTTP** serves a web page as a PDF from an HTTP endpoint.
3. **Watermark compress and protect a report** builds a shift report, stamps it, shrinks it and blocks printing.
4. **Watermark a PDF with a logo** downloads a logo image and stamps it on every page of a price list.
5. **Read the answers of a PDF form** creates a fillable form and reads its values back as JSON.
6. **Flatten a filled PDF form** creates a form that holds its answers, makes them permanent and writes `inspection-final.pdf`.

![A flow that generates a report, adds a watermark, compresses it and protects it](https://raw.githubusercontent.com/pdfgate/node-red-pdfgate/main/art/flow-watermark-compress-protect.png)

![A flow that creates a fillable PDF form and extracts its data](https://raw.githubusercontent.com/pdfgate/node-red-pdfgate/main/art/flow-read-pdf-form.png)

## HTML that prints well

PDFGate renders your HTML in a real browser engine, so normal CSS applies. A few habits make the result predictable.

Set sizes in print units such as `pt` and `mm` where exact dimensions matter. Use `break-before: page` to start a section on a new page and `break-inside: avoid` on table rows or cards that should not be split.

Images, fonts and stylesheets are loaded by PDFGate, not by your Node-RED machine. Give them public URLs or embed them in the HTML as data URIs. A file on your local network cannot be reached.

If the page draws charts with JavaScript, wait for them. Send `waitForSelector` or `delay` in `msg.pdfOptions` so the PDF is taken after the chart is on the page.

## Errors and limits

When a request fails, the node shows a red status and raises a Node-RED error with the status code and the message of the API. Add a Catch node to handle it, for example to retry later or to send a notification. The original message is passed along, so you still have the data that was being processed.

A render can take up to 15 minutes for very long documents, and the node waits for it. The number of requests you can send in a minute or a second depends on your plan. When the API answers with status 429, the node waits for the time the API asks for and sends the request again, up to three times. The status under the node turns yellow while it waits. If the request is still refused after that, the node raises the error.

## Need more?

These nodes cover PDF generation and processing. PDFGate also offers electronic signatures and more form features through its API. If you would like them as Node-RED nodes, write to support@pdfgate.com or open an issue in this repository and we will build them.

## License

MIT
