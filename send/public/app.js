const fileInput = document.querySelector('#csvFile');
const fileMeta = document.querySelector('#fileMeta');
const previewButton = document.querySelector('#previewButton');
const sendButton = document.querySelector('#sendButton');
const message = document.querySelector('#message');
const summary = document.querySelector('#summary');
const previewSection = document.querySelector('#previewSection');
const resultSection = document.querySelector('#resultSection');
const previewRows = document.querySelector('#previewRows');
const resultRows = document.querySelector('#resultRows');
const resultMeta = document.querySelector('#resultMeta');
const connectionStatus = document.querySelector('#connectionStatus');

let selectedFile = null;

function setMessage(text, type) {
  message.hidden = !text;
  message.className = type ? `message ${type}` : 'message';
  message.textContent = text || '';
}

function setBusy(isBusy) {
  previewButton.disabled = isBusy || !selectedFile;
  sendButton.disabled = isBusy || !selectedFile || previewSection.hidden;
  previewButton.textContent = isBusy ? 'Working...' : 'Preview';
}

function formatCurrency(value) {
  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD'
  }).format(value);
}

function formData() {
  const data = new FormData();
  data.append('csv', selectedFile);
  return data;
}

async function readJson(response) {
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || data.message || 'Request failed.');
  }

  return data;
}

async function checkConnection() {
  try {
    const response = await fetch('/connection');
    await readJson(response);
    connectionStatus.textContent = 'Xero connected';
    connectionStatus.className = 'status ok';
  } catch (error) {
    connectionStatus.textContent = 'Xero connection failed';
    connectionStatus.className = 'status bad';
  }
}

function renderPreview(data) {
  document.querySelector('#rowCount').textContent = data.rowCount;
  document.querySelector('#invoiceCount').textContent = data.invoiceCount;
  document.querySelector('#lineItemCount').textContent = data.lineItemCount;

  previewRows.innerHTML = data.sample
    .map(
      (invoice) => `
        <tr>
          <td>${escapeHtml(invoice.invoiceNumber)}</td>
          <td>${escapeHtml(invoice.contactName)}</td>
          <td>${escapeHtml(invoice.date)}</td>
          <td>${escapeHtml(invoice.dueDate)}</td>
          <td>${invoice.lineItems}</td>
          <td>${formatCurrency(invoice.total)}</td>
        </tr>
      `
    )
    .join('');

  summary.hidden = false;
  previewSection.hidden = false;
  resultSection.hidden = true;
  sendButton.disabled = false;
}

function renderResults(data) {
  resultMeta.textContent = `${data.created} of ${data.invoiceCount} invoices created`;
  resultRows.innerHTML = data.batches
    .flatMap((batch) =>
      batch.invoices.map((invoice) => {
        const errors = (invoice.validationErrors || []).map((error) => error.message).join('; ');
        const status = invoice.hasErrors ? 'Failed' : 'Draft created';

        return `
          <tr>
            <td>${batch.batch}</td>
            <td>${escapeHtml(invoice.invoiceNumber || '')}</td>
            <td>${escapeHtml(invoice.contactName || '')}</td>
            <td class="${invoice.hasErrors ? 'bad-text' : 'ok-text'}">${status}</td>
            <td>${escapeHtml(errors || invoice.invoiceID || '')}</td>
          </tr>
        `;
      })
    )
    .join('');

  resultSection.hidden = false;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

fileInput.addEventListener('change', () => {
  selectedFile = fileInput.files[0] || null;
  fileMeta.textContent = selectedFile ? `${selectedFile.name} (${Math.round(selectedFile.size / 1024)} KB)` : 'No file selected';
  previewSection.hidden = true;
  resultSection.hidden = true;
  summary.hidden = true;
  sendButton.disabled = true;
  previewButton.disabled = !selectedFile;
  setMessage('');
});

previewButton.addEventListener('click', async () => {
  if (!selectedFile) {
    setMessage('Choose a CSV file first.', 'error');
    return;
  }

  try {
    setBusy(true);
    setMessage('Reading CSV and grouping invoice lines...');
    const response = await fetch('/api/csv/preview', {
      method: 'POST',
      body: formData()
    });
    const data = await readJson(response);
    renderPreview(data);
    setMessage('Preview ready. Check the sample, then create drafts in Xero.', 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  } finally {
    setBusy(false);
  }
});

sendButton.addEventListener('click', async () => {
  if (!selectedFile) {
    setMessage('Choose a CSV file first.', 'error');
    return;
  }

  const confirmed = window.confirm('Create draft invoices in Xero from this CSV?');
  if (!confirmed) {
    return;
  }

  try {
    setBusy(true);
    setMessage('Creating draft invoices in Xero...');
    sendButton.textContent = 'Creating...';
    const response = await fetch('/api/csv/send', {
      method: 'POST',
      body: formData()
    });
    const data = await readJson(response);
    renderResults(data);
    setMessage(`Created ${data.created} of ${data.invoiceCount} draft invoices.`, 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  } finally {
    sendButton.textContent = 'Create Drafts In Xero';
    setBusy(false);
  }
});

previewButton.disabled = true;
checkConnection();
