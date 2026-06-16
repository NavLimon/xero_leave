const { XeroClient } = require('xero-node');

const scopes = [
  'accounting.settings',
  'accounting.contacts',
  'accounting.invoices',
  'payroll.employees',
  'payroll.leaveapplications',
  'payroll.payitems',
  'payroll.settings'
];

function createXeroClient() {
  const { XERO_CLIENT_ID, XERO_CLIENT_SECRET } = process.env;

  if (!XERO_CLIENT_ID || !XERO_CLIENT_SECRET) {
    throw new Error('Missing XERO_CLIENT_ID or XERO_CLIENT_SECRET in environment.');
  }

  return new XeroClient({
    clientId: XERO_CLIENT_ID,
    clientSecret: XERO_CLIENT_SECRET,
    grantType: 'client_credentials',
    scopes
  });
}

module.exports = {
  createXeroClient,
  scopes
};
