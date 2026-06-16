const { parse } = require('csv-parse/sync');

const REQUIRED_COLUMNS = [
  '*ContactName',
  '*InvoiceNumber',
  '*InvoiceDate',
  '*DueDate',
  '*Description',
  '*Quantity',
  '*UnitAmount',
  '*AccountCode',
  '*TaxType'
];

const TAX_TYPE_MAP = {
  'gst free income': 'EXEMPTOUTPUT',
  'gst on income': 'OUTPUT',
  'bas excluded': 'BASEXCLUDED'
};

function clean(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function optional(value) {
  const trimmed = clean(value);
  return trimmed || undefined;
}

function parseNumber(value, fieldName, rowNumber) {
  const cleaned = clean(value).replace(/,/g, '');
  const parsed = Number(cleaned);

  if (!cleaned || Number.isNaN(parsed)) {
    throw new Error(`Invalid ${fieldName} on row ${rowNumber}.`);
  }

  return parsed;
}

function parseDate(value, fieldName, rowNumber) {
  const raw = clean(value);

  if (!raw) {
    throw new Error(`Missing ${fieldName} on row ${rowNumber}.`);
  }

  const slashMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (slashMatch) {
    const day = slashMatch[1].padStart(2, '0');
    const month = slashMatch[2].padStart(2, '0');
    const year = slashMatch[3].length === 2 ? `20${slashMatch[3]}` : slashMatch[3];
    return `${year}-${month}-${day}`;
  }

  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ${fieldName} on row ${rowNumber}: ${raw}`);
  }

  return date.toISOString().slice(0, 10);
}

function mapTaxType(value) {
  const raw = clean(value);
  return TAX_TYPE_MAP[raw.toLowerCase()] || raw;
}

function buildLineItem(row, rowNumber) {
  const tracking = [];
  const trackingName1 = optional(row.TrackingName1);
  const trackingOption1 = optional(row.TrackingOption1);
  const trackingName2 = optional(row.TrackingName2);
  const trackingOption2 = optional(row.TrackingOption2);

  if (trackingName1 && trackingOption1) {
    tracking.push({ name: trackingName1, option: trackingOption1 });
  }

  if (trackingName2 && trackingOption2) {
    tracking.push({ name: trackingName2, option: trackingOption2 });
  }

  const lineItem = {
    description: clean(row['*Description']),
    quantity: parseNumber(row['*Quantity'], 'quantity', rowNumber),
    unitAmount: parseNumber(row['*UnitAmount'], 'unit amount', rowNumber),
    accountCode: clean(row['*AccountCode']),
    taxType: mapTaxType(row['*TaxType'])
  };

  const discountRate = optional(row.Discount);

  if (discountRate) {
    lineItem.discountRate = parseNumber(discountRate, 'discount', rowNumber);
  }

  if (tracking.length) {
    lineItem.tracking = tracking;
  }

  return lineItem;
}

function validateColumns(row) {
  const missing = REQUIRED_COLUMNS.filter((column) => !(column in row));

  if (missing.length) {
    throw new Error(`CSV is missing required columns: ${missing.join(', ')}`);
  }
}

function parseInvoicesFromCsv(buffer) {
  const rows = parse(buffer, {
    bom: true,
    columns: true,
    skip_empty_lines: true,
    trim: true
  });

  if (!rows.length) {
    throw new Error('CSV file has no invoice rows.');
  }

  validateColumns(rows[0]);

  const invoicesByNumber = new Map();

  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const invoiceNumber = clean(row['*InvoiceNumber']);

    if (!invoiceNumber) {
      throw new Error(`Missing invoice number on row ${rowNumber}.`);
    }

    if (!invoicesByNumber.has(invoiceNumber)) {
      invoicesByNumber.set(invoiceNumber, {
        type: 'ACCREC',
        contact: {
          name: clean(row['*ContactName']),
          emailAddress: optional(row.EmailAddress),
          addresses: buildAddresses(row)
        },
        invoiceNumber,
        reference: optional(row.Reference),
        date: parseDate(row['*InvoiceDate'], 'invoice date', rowNumber),
        dueDate: parseDate(row['*DueDate'], 'due date', rowNumber),
        lineAmountTypes: 'Exclusive',
        status: 'DRAFT',
        currencyCode: optional(row.Currency),
        brandingThemeID: optional(row.BrandingTheme),
        lineItems: []
      });
    }

    invoicesByNumber.get(invoiceNumber).lineItems.push(buildLineItem(row, rowNumber));
  });

  const invoices = Array.from(invoicesByNumber.values()).map((invoice) => {
    const cleanedInvoice = { ...invoice };

    Object.keys(cleanedInvoice).forEach((key) => {
      if (cleanedInvoice[key] === undefined) {
        delete cleanedInvoice[key];
      }
    });

    if (!cleanedInvoice.contact.emailAddress) {
      delete cleanedInvoice.contact.emailAddress;
    }

    if (!cleanedInvoice.contact.addresses.length) {
      delete cleanedInvoice.contact.addresses;
    }

    return cleanedInvoice;
  });

  return {
    rowCount: rows.length,
    invoiceCount: invoices.length,
    lineItemCount: rows.length,
    invoices
  };
}

function buildAddresses(row) {
  const address = {
    addressType: 'POBOX',
    addressLine1: optional(row.POAddressLine1),
    addressLine2: optional(row.POAddressLine2),
    addressLine3: optional(row.POAddressLine3),
    addressLine4: optional(row.POAddressLine4),
    city: optional(row.POCity),
    region: optional(row.PORegion),
    postalCode: optional(row.POPostalCode),
    country: optional(row.POCountry)
  };

  const hasAddress = Object.entries(address).some(([key, value]) => key !== 'addressType' && value);
  return hasAddress ? [address] : [];
}

function summarizeInvoices(invoices, limit = 10) {
  return invoices.slice(0, limit).map((invoice) => ({
    invoiceNumber: invoice.invoiceNumber,
    contactName: invoice.contact.name,
    date: invoice.date,
    dueDate: invoice.dueDate,
    lineItems: invoice.lineItems.length,
    total: Number(
      invoice.lineItems
        .reduce((sum, item) => sum + item.quantity * item.unitAmount * (1 - (item.discountRate || 0) / 100), 0)
        .toFixed(2)
    )
  }));
}

function summarizeInvoiceDetails(invoice) {
  const lineItems = invoice.lineItems.map((item) => {
    const discountRate = item.discountRate || 0;
    const total = Number((item.quantity * item.unitAmount * (1 - discountRate / 100)).toFixed(2));

    return {
      description: item.description,
      quantity: item.quantity,
      unitAmount: item.unitAmount,
      discountRate,
      accountCode: item.accountCode,
      taxType: item.taxType,
      total
    };
  });

  return {
    invoiceNumber: invoice.invoiceNumber,
    contactName: invoice.contact.name,
    date: invoice.date,
    dueDate: invoice.dueDate,
    lineItemCount: lineItems.length,
    lineItems,
    total: Number(lineItems.reduce((sum, item) => sum + item.total, 0).toFixed(2))
  };
}

module.exports = {
  parseInvoicesFromCsv,
  summarizeInvoices,
  summarizeInvoiceDetails
};
