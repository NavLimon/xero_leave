const state = {
  users: [],
  staff: [],
  leaveRequests: [],
  employeeOptions: {
    payrollCalendars: [],
    earningsRates: [],
    employeeGroups: []
  },
  currentUserId: 'manager',
  editingLeaveId: null
};

const elements = {
  connectionStatus: document.querySelector('#connectionStatus'),
  userSelect: document.querySelector('#userSelect'),
  staffForm: document.querySelector('#staffForm'),
  leaveForm: document.querySelector('#leaveForm'),
  staffRows: document.querySelector('#staffRows'),
  leaveRows: document.querySelector('#leaveRows'),
  staffSelect: document.querySelector('#staffSelect'),
  message: document.querySelector('#message'),
  leaveSubmit: document.querySelector('#leaveSubmit'),
  leaveCancel: document.querySelector('#leaveCancel'),
  leaveTypesButton: document.querySelector('#leaveTypesButton'),
  leaveTypesOutput: document.querySelector('#leaveTypesOutput'),
  xeroEmployeeSearch: document.querySelector('#xeroEmployeeSearch'),
  xeroEmployeeRole: document.querySelector('#xeroEmployeeRole'),
  xeroEmployeeSearchButton: document.querySelector('#xeroEmployeeSearchButton'),
  xeroEmployeeRows: document.querySelector('#xeroEmployeeRows'),
  payrollCalendarSelect: document.querySelector('#payrollCalendarSelect'),
  ordinaryEarningsRateSelect: document.querySelector('#ordinaryEarningsRateSelect'),
  employeeGroupOptions: document.querySelector('#employeeGroupOptions')
};

function setMessage(text, type = '') {
  elements.message.hidden = !text;
  elements.message.className = type ? `message ${type}` : 'message';
  elements.message.textContent = text || '';
}

async function readJson(response) {
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || data.message || 'Request failed.');
  }

  return data;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });
  return readJson(response);
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function currentUser() {
  return state.users.find((user) => user.id === state.currentUserId) || state.users[0];
}

function staffName(staffId) {
  const staff = state.staff.find((candidate) => candidate.id === staffId);
  return staff ? `${staff.firstName} ${staff.lastName}` : 'Unknown staff';
}

function applyStore(data) {
  state.users = data.users || state.users;
  state.staff = data.staff || state.staff;
  state.leaveRequests = data.leaveRequests || state.leaveRequests;
  render();
}

function render() {
  renderUsers();
  renderStaff();
  renderLeave();
  renderEmployeeOptions();
}

function renderUsers() {
  elements.userSelect.innerHTML = state.users
    .map((user) => `<option value="${escapeHtml(user.id)}">${escapeHtml(user.name)} (${escapeHtml(user.role)})</option>`)
    .join('');
  elements.userSelect.value = state.currentUserId;
}

function renderEmployeeOptions() {
  const payrollCalendars = state.employeeOptions.payrollCalendars || [];
  const earningsRates = state.employeeOptions.earningsRates || [];
  const employeeGroups = state.employeeOptions.employeeGroups || [];

  elements.payrollCalendarSelect.innerHTML = [
    '<option value="">Auto-match from pay frequency</option>',
    ...payrollCalendars.map((calendar) => (
      `<option value="${escapeHtml(calendar.payrollCalendarID)}">${escapeHtml(calendar.name || calendar.payrollCalendarID)} (${escapeHtml(calendar.calendarType || '')})</option>`
    ))
  ].join('');

  elements.ordinaryEarningsRateSelect.innerHTML = [
    '<option value="">Auto-match from Xero pay items</option>',
    ...earningsRates.map((rate) => (
      `<option value="${escapeHtml(rate.earningsRateID)}">${escapeHtml(rate.name || rate.earningsRateID)}</option>`
    ))
  ].join('');

  elements.employeeGroupOptions.innerHTML = employeeGroups
    .map((group) => `<option value="${escapeHtml(group.name)}"></option>`)
    .join('');
}

function renderStaff() {
  elements.staffSelect.innerHTML = state.staff
    .map((staff) => `<option value="${escapeHtml(staff.id)}">${escapeHtml(staff.firstName)} ${escapeHtml(staff.lastName)}</option>`)
    .join('');

  elements.staffRows.innerHTML = state.staff
    .map((staff) => {
      const xeroClass = staff.xeroConnected ? 'ok-text' : 'bad-text';
      const xeroText = staff.xeroConnected ? 'Connected' : 'Not connected';

      return `
        <tr>
          <td>${escapeHtml(staff.firstName)} ${escapeHtml(staff.lastName)}</td>
          <td>${escapeHtml(staff.role)}</td>
          <td>${escapeHtml(staff.employmentBasis || '-')}</td>
          <td>${escapeHtml(staff.payrollCalendarName || staff.payrollCalendarID || '-')}</td>
          <td>${escapeHtml(staff.email)}</td>
          <td class="${xeroClass}">${xeroText}</td>
          <td>${escapeHtml(staff.xeroEmployeeId || '-')}</td>
          <td>${escapeHtml(staff.xeroSyncMessage || '')}</td>
          <td class="row-actions">
            <button type="button" class="small-button secondary" data-staff-action="delete" data-id="${escapeHtml(staff.id)}">Delete</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderXeroEmployees(employees) {
  elements.xeroEmployeeRows.innerHTML = employees
    .map((employee) => {
      const name = `${employee.firstName || ''} ${employee.lastName || ''}`.trim();
      const action = employee.alreadyLinked
        ? '<span class="ok-text">Linked</span>'
        : `<button type="button" class="small-button" data-xero-action="connect" data-id="${escapeHtml(employee.employeeID)}">Connect</button>`;

      return `
        <tr>
          <td>${escapeHtml(name || employee.employeeID)}</td>
          <td>${escapeHtml(employee.email || '')}</td>
          <td>${escapeHtml(employee.jobTitle || '')}</td>
          <td>${escapeHtml(employee.status || '')}</td>
          <td>${action}</td>
        </tr>
      `;
    })
    .join('');
}

function renderLeave() {
  const user = currentUser();
  const visibleLeave = user && user.role === 'manager'
    ? state.leaveRequests
    : state.leaveRequests.filter((leave) => {
      const staff = state.staff.find((candidate) => candidate.id === leave.staffId);
      return staff && user && user.staffId === staff.id;
    });

  elements.leaveRows.innerHTML = visibleLeave
    .map((leave) => {
      const canManage = user && user.role === 'manager' && leave.status === 'pending';
      const canRetrySync = user && user.role === 'manager' && leave.status === 'approved' && leave.xeroSyncStatus === 'failed';
      const canEdit = leave.status !== 'rejected';
      const syncClass = leave.xeroSyncStatus === 'synced' ? 'ok-text' : leave.xeroSyncStatus === 'failed' ? 'bad-text' : '';

      return `
        <tr>
          <td>${escapeHtml(staffName(leave.staffId))}</td>
          <td>${escapeHtml(leave.type)}</td>
          <td>${escapeHtml(leave.startDate)} to ${escapeHtml(leave.endDate)}</td>
          <td>${leave.hours ? escapeHtml(leave.hours) : '-'}</td>
          <td>${escapeHtml(leave.status)}</td>
          <td class="${syncClass}">${escapeHtml(leave.xeroSyncStatus)}</td>
          <td>${escapeHtml(leave.xeroSyncMessage || '')}</td>
          <td class="row-actions">
            ${canEdit ? `<button type="button" class="small-button" data-action="edit" data-id="${escapeHtml(leave.id)}">Edit</button>` : ''}
            ${canManage ? `<button type="button" class="small-button" data-action="approve" data-id="${escapeHtml(leave.id)}">Approve</button>` : ''}
            ${canManage ? `<button type="button" class="small-button secondary" data-action="reject" data-id="${escapeHtml(leave.id)}">Reject</button>` : ''}
            ${canRetrySync ? `<button type="button" class="small-button" data-action="retry-sync" data-id="${escapeHtml(leave.id)}">Retry Sync</button>` : ''}
          </td>
        </tr>
      `;
    })
    .join('');
}

function formObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function resetLeaveForm() {
  state.editingLeaveId = null;
  elements.leaveForm.reset();
  elements.leaveSubmit.textContent = 'Request Leave';
  elements.leaveCancel.hidden = true;
}

async function loadBootstrap() {
  const data = await api('/api/bootstrap');
  applyStore(data);
}

async function checkConnection() {
  try {
    await api('/connection', { headers: {} });
    elements.connectionStatus.textContent = 'Xero connected';
    elements.connectionStatus.className = 'status ok';
  } catch (error) {
    elements.connectionStatus.textContent = 'Xero connection failed';
    elements.connectionStatus.className = 'status bad';
  }
}

async function loadEmployeeOptions() {
  try {
    const data = await api('/api/xero/employee-options');
    state.employeeOptions = {
      payrollCalendars: data.payrollCalendars || [],
      earningsRates: data.earningsRates || [],
      employeeGroups: data.employeeGroups || []
    };
    renderEmployeeOptions();
  } catch (error) {
    setMessage(`Xero employee setup options could not be loaded: ${error.message}`, 'error');
  }
}

elements.userSelect.addEventListener('change', () => {
  state.currentUserId = elements.userSelect.value;
  renderLeave();
});

elements.staffForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  setMessage('Creating staff locally and in Xero...');

  try {
    const payload = formObject(elements.staffForm);
    const selectedCalendar = state.employeeOptions.payrollCalendars
      .find((calendar) => calendar.payrollCalendarID === payload.payrollCalendarID);
    const selectedRate = state.employeeOptions.earningsRates
      .find((rate) => rate.earningsRateID === payload.ordinaryEarningsRateID);

    if (selectedCalendar) {
      payload.payrollCalendarName = selectedCalendar.name || '';
      payload.payFrequency = selectedCalendar.calendarType || payload.payFrequency;
    }

    if (selectedRate) {
      payload.ordinaryEarningsRateName = selectedRate.name || '';
    }

    const data = await api('/api/staff', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    elements.staffForm.reset();
    elements.staffForm.elements.country.value = 'AUSTRALIA';
    elements.staffForm.elements.holidayGroup.value = 'Victoria';
    elements.staffForm.elements.payFrequency.value = 'WEEKLY';
    applyStore(data);
    setMessage('Staff profile created. Check the Xero status column for sync result.', 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
});

elements.staffRows.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-staff-action]');
  if (!button) {
    return;
  }

  const staff = state.staff.find((candidate) => candidate.id === button.dataset.id);
  if (!staff) {
    return;
  }

  const xeroText = staff.xeroEmployeeId ? ' This will also terminate the employee in Xero Payroll AU.' : '';
  const confirmed = window.confirm(`Delete ${staff.firstName} ${staff.lastName}?${xeroText}`);

  if (!confirmed) {
    return;
  }

  try {
    setMessage(staff.xeroEmployeeId ? 'Terminating employee in Xero and removing locally...' : 'Removing local staff...');
    const data = await api(`/api/staff/${staff.id}`, {
      method: 'DELETE'
    });
    applyStore(data);
    setMessage(data.message || 'Staff deleted.', 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
});

elements.xeroEmployeeSearchButton.addEventListener('click', async () => {
  try {
    setMessage('Searching Xero employees...');
    const query = encodeURIComponent(elements.xeroEmployeeSearch.value.trim());
    const data = await api(`/api/xero/employees?query=${query}`);
    renderXeroEmployees(data.employees || []);
    setMessage(`Found ${(data.employees || []).length} active Xero employees.`, 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
});

elements.xeroEmployeeRows.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-xero-action]');
  if (!button) {
    return;
  }

  try {
    setMessage('Connecting existing Xero employee...');
    const data = await api('/api/staff/link-xero', {
      method: 'POST',
      body: JSON.stringify({
        xeroEmployeeId: button.dataset.id,
        role: elements.xeroEmployeeRole.value
      })
    });
    applyStore(data);
    elements.xeroEmployeeRows.innerHTML = '';
    setMessage('Existing Xero employee connected locally.', 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
});

elements.leaveForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  const payload = formObject(elements.leaveForm);
  const path = state.editingLeaveId ? `/api/leave/${state.editingLeaveId}` : '/api/leave';
  const method = state.editingLeaveId ? 'PATCH' : 'POST';

  try {
    const data = await api(path, {
      method,
      body: JSON.stringify(payload)
    });
    applyStore(data);
    resetLeaveForm();
    setMessage(method === 'PATCH' ? 'Leave request updated.' : 'Leave request submitted for manager approval.', 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
});

elements.leaveCancel.addEventListener('click', resetLeaveForm);

elements.leaveRows.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) {
    return;
  }

  const leave = state.leaveRequests.find((candidate) => candidate.id === button.dataset.id);
  if (!leave) {
    return;
  }

  if (button.dataset.action === 'edit') {
    state.editingLeaveId = leave.id;
    elements.leaveForm.staffId.value = leave.staffId;
    elements.leaveForm.type.value = leave.type;
    elements.leaveForm.startDate.value = leave.startDate;
    elements.leaveForm.endDate.value = leave.endDate;
    elements.leaveForm.hours.value = leave.hours || '';
    elements.leaveForm.reason.value = leave.reason || '';
    elements.leaveSubmit.textContent = leave.status === 'approved' ? 'Update And Sync' : 'Update Request';
    elements.leaveCancel.hidden = false;
    return;
  }

  try {
    if (button.dataset.action === 'retry-sync') {
      setMessage('Retrying Xero leave sync...');
      const data = await api(`/api/leave/${leave.id}/sync`, {
        method: 'POST'
      });
      applyStore(data);
      setMessage('Retry finished. Check sync status for the Xero result.', 'success');
      return;
    }

    const status = button.dataset.action === 'approve' ? 'approved' : 'rejected';
    setMessage(status === 'approved' ? 'Approving and syncing to Xero...' : 'Rejecting leave request...');
    const data = await api(`/api/leave/${leave.id}/decision`, {
      method: 'POST',
      body: JSON.stringify({
        status,
        managerUserId: state.currentUserId
      })
    });
    applyStore(data);
    setMessage(status === 'approved' ? 'Decision saved. Check sync status for the Xero result.' : 'Leave request rejected.', 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
});

elements.leaveTypesButton.addEventListener('click', async () => {
  try {
    elements.leaveTypesOutput.textContent = 'Loading Xero leave types...';
    const data = await api('/api/xero/leave-types');
    elements.leaveTypesOutput.textContent = JSON.stringify(data.leaveTypes, null, 2);
  } catch (error) {
    elements.leaveTypesOutput.textContent = error.message;
  }
});

Promise.all([loadBootstrap(), checkConnection(), loadEmployeeOptions()]).catch((error) => {
  setMessage(error.message, 'error');
});
