require('dotenv').config();

const path = require('path');
const express = require('express');
const multer = require('multer');
const { parseInvoicesFromCsv, summarizeInvoices } = require('./csvInvoices');
const { createXeroClient } = require('./xeroClient');

const app = express();
const port = process.env.PORT || 3000;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024
  }
});
const CSV_BATCH_SIZE = 10;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));

async function getAuthorisedXero() {
  const xero = createXeroClient();
  await xero.getClientCredentialsToken();
  return xero;
}

app.get('/', async (req, res, next) => {
  try {
    res.json({
      connected: true,
      connectionType: 'custom_connection',
      organisation: 'single Xero organisation authorised in the Xero Developer Portal',
      routes: {
        status: 'GET /',
        connection: 'GET /connection',
        createInvoice: 'POST /invoices',
        previewCsv: 'POST /api/csv/preview',
        uploadCsv: 'POST /api/csv/send'
      }
    });
  } catch (error) {
    next(error);
  }
});

app.get('/connect', (req, res) => {
  res.status(410).json({
    error: 'This app now uses a Xero Custom Connection.',
    message: 'There is no browser OAuth login. Authorise the Custom Connection in the Xero Developer Portal, then use POST /invoices.'
  });
});

app.get('/callback', (req, res) => {
  res.status(410).json({
    error: 'OAuth callback is not used for Xero Custom Connections.'
  });
});

app.get('/xero/callback', (req, res) => {
  res.status(410).json({
    error: 'OAuth callback is not used for Xero Custom Connections.'
  });
});

app.get('/connection', async (req, res, next) => {
  try {
    await getAuthorisedXero();

    res.json({
      connected: true,
      connectionType: 'custom_connection',
      message: 'Client credentials token was issued successfully. This Custom Connection is tied to one Xero organisation.'
    });
  } catch (error) {
    next(error);
  }
});

app.get('/tenants', async (req, res, next) => {
  try {
    await getAuthorisedXero();

    res.json({
      tenants: [],
      message: 'Custom Connections are bound to one organisation and do not require a tenantId. Use an empty xeroTenantId internally.'
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/csv/preview', upload.single('csv'), (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Upload a CSV file.' });
    }

    const parsed = parseInvoicesFromCsv(req.file.buffer);

    res.json({
      rowCount: parsed.rowCount,
      invoiceCount: parsed.invoiceCount,
      lineItemCount: parsed.lineItemCount,
      sample: summarizeInvoices(parsed.invoices)
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/csv/send', upload.single('csv'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Upload a CSV file.' });
    }

    const parsed = parseInvoicesFromCsv(req.file.buffer);
    const xero = await getAuthorisedXero();
    const results = [];

    for (let index = 0; index < parsed.invoices.length; index += CSV_BATCH_SIZE) {
      const batch = parsed.invoices.slice(index, index + CSV_BATCH_SIZE);
      const result = await xero.accountingApi.createInvoices('', { invoices: batch }, false);
      const body = result.body || {};
      const invoices = body.invoices || [];

      results.push({
        batch: results.length + 1,
        requested: batch.length,
        created: invoices.filter((invoice) => invoice.hasErrors !== true).length,
        invoices: invoices.map((invoice) => ({
          invoiceID: invoice.invoiceID,
          invoiceNumber: invoice.invoiceNumber,
          contactName: invoice.contact && invoice.contact.name,
          hasErrors: invoice.hasErrors,
          validationErrors: invoice.validationErrors
        }))
      });
    }

    res.status(201).json({
      rowCount: parsed.rowCount,
      invoiceCount: parsed.invoiceCount,
      lineItemCount: parsed.lineItemCount,
      batches: results,
      created: results.reduce((sum, batch) => sum + batch.created, 0)
    });
  } catch (error) {
    next(error);
  }
});

app.post('/invoices', async (req, res, next) => {
  try {
    const xero = await getAuthorisedXero();

    const invoice = {
      type: req.body.type || 'ACCREC',
      contact: req.body.contact || {
        name: req.body.contactName || 'Test Customer'
      },
      date: req.body.date || new Date().toISOString().slice(0, 10),
      dueDate: req.body.dueDate,
      lineAmountTypes: req.body.lineAmountTypes || 'Exclusive',
      lineItems: req.body.lineItems || [
        {
          description: req.body.description || 'Example service',
          quantity: Number(req.body.quantity || 1),
          unitAmount: Number(req.body.unitAmount || 100),
          accountCode: req.body.accountCode || '200'
        }
      ],
      status: req.body.status || 'DRAFT'
    };

    const result = await xero.accountingApi.createInvoices('', {
      invoices: [invoice]
    });

    res.status(201).json(result.body);
  } catch (error) {
    next(error);
  }
});

app.post('/disconnect', async (req, res, next) => {
  res.status(410).json({
    error: 'Disconnect is managed in Xero for Custom Connections.',
    message: 'Remove or deactivate the Custom Connection from the Xero organisation or Xero Developer Portal.'
  });
});

app.use((error, req, res, next) => {
  const status = error.status || error.statusCode || 500;
  res.status(status).json({
    error: error.message,
    details: error.response && error.response.body ? error.response.body : undefined
  });
});

app.listen(port, () => {
  console.log(`Xero connector running at http://localhost:${port}`);
});
