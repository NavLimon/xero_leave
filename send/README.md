# Xero Custom Connection

Small Express app for creating invoices in one Xero organisation through a Xero Custom Connection.

Custom Connections use the `client_credentials` grant. There is no `/connect` browser login, no callback route, no refresh token, and no `tenantId` selection. The Custom Connection is authorised inside Xero and is tied to one organisation.

## Find The Client ID And Secret

1. Go to the Xero Developer Portal and open **My Apps**.
2. Create a new app and choose **Custom connection** as the integration type.
3. Select the scopes this app needs, for example:

   ```text
   accounting.invoices
   accounting.contacts
   accounting.settings
   ```

4. Add the authorising user for the Xero organisation.
5. The authorising user approves the connection from Xero's email/consent screen.
6. After it is authorised, open the app details page in **My Apps**.
7. Copy the **Client ID** and generate/copy the **Client Secret**.

The client ID and secret belong to the Custom Connection app, and that app is authorised against one Xero organisation.

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in your Custom Connection app credentials:

   ```env
   PORT=3000
   XERO_CLIENT_ID=your_custom_connection_client_id
   XERO_CLIENT_SECRET=your_custom_connection_client_secret
   ```

3. Start the app:

   ```bash
   npm run dev
   ```

## Check The Connection

```bash
curl http://localhost:3000/connection
```

If your credentials and Custom Connection authorisation are valid, this returns `connected: true`.

## Upload A CSV

Open the browser UI:

```text
http://localhost:3000
```

Choose a sales invoice CSV, click **Preview**, then click **Create Drafts In Xero**. The app groups CSV rows by `*InvoiceNumber`, so multiple rows with the same invoice number become one draft invoice with multiple line items.

The CSV upload expects Xero-style columns including:

```text
*ContactName
*InvoiceNumber
*InvoiceDate
*DueDate
*Description
*Quantity
*UnitAmount
*AccountCode
*TaxType
```

`GST Free Income` is converted to Xero's API tax type `EXEMPTOUTPUT`.

## Create An Invoice

```bash
curl -X POST http://localhost:3000/invoices \
  -H "Content-Type: application/json" \
  -d '{
    "contactName": "Example Customer",
    "description": "Consulting services",
    "quantity": 1,
    "unitAmount": 250,
    "accountCode": "200",
    "status": "DRAFT"
  }'
```

You can also pass a full Xero invoice payload:

```json
{
  "contact": {
    "name": "Example Customer"
  },
  "lineItems": [
    {
      "description": "Consulting services",
      "quantity": 1,
      "unitAmount": 250,
      "accountCode": "200"
    }
  ],
  "status": "DRAFT"
}
```

## Routes

- `GET /` opens the CSV upload UI.
- `GET /connection` requests a Custom Connection token to confirm credentials work.
- `POST /invoices` creates a draft invoice in the authorised Xero organisation.
- `POST /api/csv/preview` previews a CSV upload without sending anything to Xero.
- `POST /api/csv/send` creates draft invoices in Xero from a CSV upload.

Legacy OAuth routes like `/connect`, `/callback`, and `/xero/callback` are intentionally disabled.
