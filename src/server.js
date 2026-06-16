require('dotenv').config();

const path = require('path');
const express = require('express');
const multer = require('multer');
const { parseInvoicesFromCsv, summarizeInvoiceDetails } = require('./csvInvoices');
const { createXeroClient } = require('./xeroClient');
const { readStore, updateStore, newId } = require('./appStore');
const {
  createXeroEmployee,
  getXeroEmployees,
  getXeroPayrollCalendars,
  getXeroEarningsRates,
  getXeroSettings,
  ensureEmployeePayrollSetup,
  ensureEmployeeLeaveTypeSetup,
  buildLeavePeriods,
  terminateXeroEmployee,
  upsertXeroLeaveApplication,
  approveXeroLeaveApplication,
  getXeroPayItems,
  resolveXeroLeaveTypeId,
  xeroErrorMessage
} = require('./xeroPayroll');

const app = express();
const port = process.env.PORT || 3000;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024
  }
});
const CSV_BATCH_SIZE = 10;
const LEAVE_TYPES = new Set(['annual', 'sick']);
const LEAVE_STATUSES = new Set(['pending', 'approved', 'rejected']);
const EMPLOYMENT_BASIS = new Set(['FULLTIME', 'PARTTIME', 'CASUAL']);
const GENDERS = new Set(['N', 'M', 'F', 'I']);
const PAY_FREQUENCIES = new Set(['WEEKLY', 'FORTNIGHTLY', 'FOURWEEKLY', 'MONTHLY', 'TWICEMONTHLY', 'QUARTERLY']);
const XERO_TERMINATION_REASON_VOLUNTARY = 'V';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));

async function getAuthorisedXero() {
  const xero = createXeroClient();
  await xero.getClientCredentialsToken();
  return xero;
}

function publicStore(store) {
  return {
    users: store.users,
    staff: store.staff,
    leaveRequests: store.leaveRequests
  };
}

function validateStaff(body) {
  const required = [
    'firstName',
    'lastName',
    'email',
    'mobile',
    'dateOfBirth',
    'gender',
    'startDate',
    'addressLine1',
    'city',
    'region',
    'postalCode',
    'employmentBasis',
    'payFrequency',
    'employeeGroupName',
    'taxFileNumber',
    'emergencyContactName',
    'emergencyContactPhone',
    'bankAccountName',
    'bankBsb',
    'bankAccountNumber'
  ];
  const missing = required.filter((field) => !body[field]);

  if (missing.length > 0) {
    const error = new Error(`Missing staff fields: ${missing.join(', ')}`);
    error.status = 400;
    throw error;
  }

  const taxFileNumber = String(body.taxFileNumber).replace(/\s+/g, '');
  const bankBsb = String(body.bankBsb).replace(/\D/g, '');
  const bankAccountNumber = String(body.bankAccountNumber).replace(/\D/g, '');

  if (!/^\d{9}$/.test(taxFileNumber)) {
    const error = new Error('TFN number must be 9 digits.');
    error.status = 400;
    throw error;
  }

  if (!/^\d{6}$/.test(bankBsb)) {
    const error = new Error('BSB must be 6 digits.');
    error.status = 400;
    throw error;
  }

  if (!/^\d{4,10}$/.test(bankAccountNumber)) {
    const error = new Error('Bank account number must be 4 to 10 digits.');
    error.status = 400;
    throw error;
  }

  return {
    firstName: String(body.firstName).trim(),
    lastName: String(body.lastName).trim(),
    email: String(body.email).trim(),
    mobile: String(body.mobile).trim(),
    gender: GENDERS.has(body.gender) ? body.gender : 'N',
    dateOfBirth: body.dateOfBirth,
    startDate: body.startDate,
    homeAddress: {
      addressLine1: String(body.addressLine1).trim(),
      addressLine2: body.addressLine2 ? String(body.addressLine2).trim() : '',
      city: String(body.city).trim(),
      region: body.region,
      postalCode: String(body.postalCode).trim(),
      country: body.country ? String(body.country).trim() : 'AUSTRALIA'
    },
    jobTitle: body.jobTitle ? String(body.jobTitle).trim() : '',
    employmentBasis: EMPLOYMENT_BASIS.has(body.employmentBasis) ? body.employmentBasis : 'CASUAL',
    payFrequency: PAY_FREQUENCIES.has(body.payFrequency) ? body.payFrequency : 'WEEKLY',
    payrollCalendarID: body.payrollCalendarID ? String(body.payrollCalendarID).trim() : null,
    payrollCalendarName: body.payrollCalendarName ? String(body.payrollCalendarName).trim() : '',
    employeeGroupName: String(body.employeeGroupName).trim(),
    holidayGroup: body.holidayGroup ? String(body.holidayGroup).trim() : 'Victoria',
    ordinaryEarningsRateID: body.ordinaryEarningsRateID ? String(body.ordinaryEarningsRateID).trim() : null,
    ordinaryEarningsRateName: body.ordinaryEarningsRateName ? String(body.ordinaryEarningsRateName).trim() : '',
    taxFileNumber,
    emergencyContact: {
      name: body.emergencyContactName ? String(body.emergencyContactName).trim() : '',
      relationship: body.emergencyContactRelationship ? String(body.emergencyContactRelationship).trim() : '',
      phone: body.emergencyContactPhone ? String(body.emergencyContactPhone).trim() : ''
    },
    bankAccount: {
      accountName: String(body.bankAccountName).trim(),
      bSB: bankBsb,
      accountNumber: bankAccountNumber,
      statementText: body.bankStatementText ? String(body.bankStatementText).trim() : ''
    },
    role: body.role === 'manager' ? 'manager' : 'staff'
  };
}

function validateLeave(body) {
  if (!LEAVE_TYPES.has(body.type)) {
    const error = new Error('Leave type must be annual or sick.');
    error.status = 400;
    throw error;
  }

  const required = ['staffId', 'startDate', 'endDate'];
  const missing = required.filter((field) => !body[field]);

  if (missing.length > 0) {
    const error = new Error(`Missing leave fields: ${missing.join(', ')}`);
    error.status = 400;
    throw error;
  }

  const hours = body.hours === undefined || body.hours === ''
    ? null
    : Number(body.hours);

  if (hours !== null && (!Number.isFinite(hours) || hours <= 0)) {
    const error = new Error('Leave hours must be a number greater than zero.');
    error.status = 400;
    throw error;
  }

  return {
    staffId: body.staffId,
    type: body.type,
    startDate: body.startDate,
    endDate: body.endDate,
    hours,
    reason: body.reason ? String(body.reason).trim() : ''
  };
}

function formatDateOnly(value) {
  if (!value) {
    return '';
  }

  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }

  const dateMatch = String(value).match(/\/Date\((\d+)/);
  if (dateMatch) {
    return new Date(Number(dateMatch[1])).toISOString().slice(0, 10);
  }

  return String(value).slice(0, 10);
}

function userForStaff(staff) {
  return {
    id: newId('user'),
    name: `${staff.firstName} ${staff.lastName}`,
    role: staff.role,
    staffId: staff.id
  };
}

function staffFromXeroEmployee(employee, role = 'staff') {
  const now = new Date().toISOString();

  return {
    id: newId('staff'),
    firstName: employee.firstName,
    lastName: employee.lastName,
    email: employee.email || '',
    dateOfBirth: formatDateOnly(employee.dateOfBirth),
    startDate: formatDateOnly(employee.startDate),
    homeAddress: employee.homeAddress || null,
    jobTitle: employee.jobTitle || '',
    mobile: employee.mobile || '',
    gender: employee.gender || 'N',
    employmentBasis: employee.taxDeclaration && employee.taxDeclaration.employmentBasis
      ? employee.taxDeclaration.employmentBasis
      : 'CASUAL',
    payrollCalendarID: employee.payrollCalendarID || null,
    payrollCalendarName: employee.payrollCalendarID ? 'existing Xero payroll calendar' : '',
    payFrequency: '',
    employeeGroupName: employee.employeeGroupName || '',
    holidayGroup: 'Victoria',
    ordinaryEarningsRateID: employee.ordinaryEarningsRateID || null,
    ordinaryEarningsRateName: '',
    taxFileNumber: '',
    emergencyContact: null,
    bankAccount: null,
    role: role === 'manager' ? 'manager' : 'staff',
    xeroEmployeeId: employee.employeeID,
    xeroConnected: Boolean(employee.employeeID),
    xeroSyncStatus: employee.employeeID ? 'synced' : 'unknown',
    xeroSyncMessage: employee.employeeID ? 'Linked from existing Xero Payroll AU employee.' : 'Xero employee did not include an employeeID.',
    createdAt: now,
    updatedAt: now
  };
}

function searchableText(employee) {
  return [
    employee.firstName,
    employee.lastName,
    employee.email,
    employee.employeeID,
    employee.jobTitle
  ].filter(Boolean).join(' ').toLowerCase();
}

function requireManager(store, userId) {
  const user = store.users.find((candidate) => candidate.id === userId);

  if (!user || user.role !== 'manager') {
    const error = new Error('Only a manager user can approve or reject leave.');
    error.status = 403;
    throw error;
  }

  return user;
}

function selectedLeaveTypeId(staff, type) {
  return type === 'sick' ? staff.sickLeaveTypeId : staff.annualLeaveTypeId;
}

async function resolveLeaveTypeForRequest(xero, staff, leaveRequest) {
  const storedLeaveTypeId = selectedLeaveTypeId(staff, leaveRequest.type);

  if (storedLeaveTypeId) {
    const leaveTypes = await getXeroPayItems(xero);
    const leaveType = leaveTypes.find((candidate) => candidate.leaveTypeID === storedLeaveTypeId);

    if (!leaveType) {
      throw new Error('Stored Xero leave type ID was not found in current Xero pay items.');
    }

    leaveRequest.xeroLeaveTypeId = storedLeaveTypeId;
    return {
      leaveTypeId: storedLeaveTypeId,
      leaveTypeName: leaveType.name || 'stored staff leave type',
      leaveType
    };
  }

  const resolved = await resolveXeroLeaveTypeId(xero, leaveRequest.type);
  leaveRequest.xeroLeaveTypeId = resolved.leaveTypeId;
  return resolved;
}

function leaveTypeName(resolvedLeaveType) {
  return typeof resolvedLeaveType === 'string' ? resolvedLeaveType : resolvedLeaveType.leaveTypeName;
}

async function approveLeaveApplicationIfNeeded(xero, leaveRequest) {
  if (!leaveRequest.xeroLeaveApplicationId) {
    return;
  }

  try {
    await approveXeroLeaveApplication(xero, leaveRequest.xeroLeaveApplicationId);
  } catch (error) {
    const message = xeroErrorMessage(error);
    if (!/already approved/i.test(message)) {
      throw error;
    }
  }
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
        ,
        staff: 'GET/POST /api/staff',
        leave: 'GET/POST/PATCH /api/leave',
        users: 'GET /api/users'
      }
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/bootstrap', async (req, res, next) => {
  try {
    const store = await readStore();
    res.json(publicStore(store));
  } catch (error) {
    next(error);
  }
});

app.get('/api/users', async (req, res, next) => {
  try {
    const store = await readStore();
    res.json({ users: store.users });
  } catch (error) {
    next(error);
  }
});

app.get('/api/staff', async (req, res, next) => {
  try {
    const store = await readStore();
    res.json({ staff: store.staff });
  } catch (error) {
    next(error);
  }
});

app.post('/api/staff', async (req, res, next) => {
  try {
    const staffInput = validateStaff(req.body);
    const now = new Date().toISOString();
    const staff = {
      id: newId('staff'),
      ...staffInput,
      xeroEmployeeId: null,
      xeroConnected: false,
      xeroSyncStatus: 'not_synced',
      xeroSyncMessage: '',
      createdAt: now,
      updatedAt: now
    };

    try {
      const xero = await getAuthorisedXero();
      const xeroEmployee = await createXeroEmployee(xero, staff);

      staff.xeroEmployeeId = xeroEmployee && xeroEmployee.employeeID ? xeroEmployee.employeeID : null;
      staff.xeroConnected = Boolean(staff.xeroEmployeeId);
      staff.xeroSyncStatus = staff.xeroConnected ? 'synced' : 'unknown';
      staff.xeroSyncMessage = staff.xeroConnected ? 'Created in Xero Payroll AU.' : 'Xero did not return an employeeID.';
    } catch (error) {
      staff.xeroSyncStatus = 'failed';
      staff.xeroSyncMessage = xeroErrorMessage(error);
    }

    const result = await updateStore((store) => {
      store.staff.push(staff);
      store.users.push(userForStaff(staff));
      return publicStore(store);
    });

    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/staff/:staffId', async (req, res, next) => {
  try {
    const store = await readStore();
    const staff = store.staff.find((candidate) => candidate.id === req.params.staffId);

    if (!staff) {
      return res.status(404).json({ error: 'Staff member was not found.' });
    }

    let xeroMessage = 'Removed locally. Staff was not connected to Xero.';

    if (staff.xeroEmployeeId) {
      const xero = await getAuthorisedXero();
      const terminationDate = new Date().toISOString().slice(0, 10);
      await terminateXeroEmployee(xero, staff.xeroEmployeeId, terminationDate, XERO_TERMINATION_REASON_VOLUNTARY);
      xeroMessage = `Terminated in Xero on ${terminationDate} and removed locally.`;
    }

    const result = await updateStore((draft) => {
      draft.staff = draft.staff.filter((candidate) => candidate.id !== req.params.staffId);
      draft.users = draft.users.filter((user) => user.staffId !== req.params.staffId);
      draft.leaveRequests = draft.leaveRequests.filter((leaveRequest) => leaveRequest.staffId !== req.params.staffId);
      return {
        ...publicStore(draft),
        message: xeroMessage
      };
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.get('/api/xero/employees', async (req, res, next) => {
  try {
    const query = String(req.query.query || '').trim().toLowerCase();
    const xero = await getAuthorisedXero();
    const employees = await getXeroEmployees(xero);
    const store = await readStore();
    const linkedIds = new Set(store.staff.map((staff) => staff.xeroEmployeeId).filter(Boolean));
    const filtered = query
      ? employees.filter((employee) => searchableText(employee).includes(query))
      : employees;

    res.json({
      employees: filtered.slice(0, 50).map((employee) => ({
        employeeID: employee.employeeID,
        firstName: employee.firstName,
        lastName: employee.lastName,
        email: employee.email,
        jobTitle: employee.jobTitle,
        dateOfBirth: formatDateOnly(employee.dateOfBirth),
        startDate: formatDateOnly(employee.startDate),
        status: employee.status,
        alreadyLinked: linkedIds.has(employee.employeeID)
      }))
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/xero/employee-options', async (req, res, next) => {
  try {
    const xero = await getAuthorisedXero();
    const [payrollCalendars, earningsRates, settings, trackingCategoriesResult] = await Promise.all([
      getXeroPayrollCalendars(xero),
      getXeroEarningsRates(xero),
      getXeroSettings(xero).catch(() => null),
      xero.accountingApi.getTrackingCategories('', undefined, undefined, false).catch(() => null)
    ]);
    const employeeGroupCategoryName = settings
      && settings.trackingCategories
      && settings.trackingCategories.employeeGroups
      ? settings.trackingCategories.employeeGroups.trackingCategoryName
      : '';
    const trackingCategories = trackingCategoriesResult
      && trackingCategoriesResult.body
      && trackingCategoriesResult.body.trackingCategories
      ? trackingCategoriesResult.body.trackingCategories
      : [];
    const employeeGroupCategory = trackingCategories.find((category) => {
      if (employeeGroupCategoryName) {
        return category.name === employeeGroupCategoryName;
      }

      return /employee\s*group/i.test(category.name || '');
    });

    res.json({
      payrollCalendars: payrollCalendars.map((calendar) => ({
        payrollCalendarID: calendar.payrollCalendarID,
        name: calendar.name,
        calendarType: calendar.calendarType
      })),
      earningsRates: earningsRates
        .filter((rate) => rate.currentRecord !== false)
        .map((rate) => ({
          earningsRateID: rate.earningsRateID,
          name: rate.name,
          earningsType: rate.earningsType,
          rateType: rate.rateType
        })),
      employeeGroups: employeeGroupCategory && employeeGroupCategory.options
        ? employeeGroupCategory.options
          .filter((option) => option.status !== 'ARCHIVED' && option.status !== 'DELETED')
          .map((option) => ({
            trackingOptionID: option.trackingOptionID,
            name: option.name
          }))
        : [],
      employeeGroupCategoryName,
      holidayGroups: ['Victoria']
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/staff/link-xero', async (req, res, next) => {
  try {
    if (!req.body.xeroEmployeeId) {
      return res.status(400).json({ error: 'xeroEmployeeId is required.' });
    }

    const xero = await getAuthorisedXero();
    const employees = await getXeroEmployees(xero);
    const employee = employees.find((candidate) => candidate.employeeID === req.body.xeroEmployeeId);

    if (!employee) {
      return res.status(404).json({ error: 'Xero employee was not found in active Payroll AU employees.' });
    }

    const result = await updateStore((store) => {
      const existing = store.staff.find((staff) => staff.xeroEmployeeId === employee.employeeID);

      if (existing) {
        const error = new Error('This Xero employee is already linked locally.');
        error.status = 409;
        throw error;
      }

      const staff = staffFromXeroEmployee(employee, req.body.role);
      store.staff.push(staff);
      store.users.push(userForStaff(staff));
      return publicStore(store);
    });

    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.get('/api/xero/leave-types', async (req, res, next) => {
  try {
    const xero = await getAuthorisedXero();
    const leaveTypes = await getXeroPayItems(xero);
    res.json({ leaveTypes });
  } catch (error) {
    next(error);
  }
});

app.get('/api/leave', async (req, res, next) => {
  try {
    const store = await readStore();
    res.json({ leaveRequests: store.leaveRequests });
  } catch (error) {
    next(error);
  }
});

app.post('/api/leave', async (req, res, next) => {
  try {
    const leaveInput = validateLeave(req.body);
    const now = new Date().toISOString();

    const result = await updateStore((store) => {
      const staff = store.staff.find((candidate) => candidate.id === leaveInput.staffId);

      if (!staff) {
        const error = new Error('Staff member was not found.');
        error.status = 404;
        throw error;
      }

      const leaveRequest = {
        id: newId('leave'),
        ...leaveInput,
        status: 'pending',
        xeroLeaveTypeId: null,
        xeroLeaveApplicationId: null,
        xeroSyncStatus: 'not_synced',
        xeroSyncMessage: 'Waiting for manager approval. Xero leave type will be resolved automatically.',
        approvedBy: null,
        approvedAt: null,
        createdAt: now,
        updatedAt: now
      };

      store.leaveRequests.push(leaveRequest);
      return publicStore(store);
    });

    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.patch('/api/leave/:leaveId', async (req, res, next) => {
  try {
    const patch = validateLeave({
      ...req.body,
      staffId: req.body.staffId || 'existing',
      type: req.body.type || 'annual'
    });
    const now = new Date().toISOString();

    const result = await updateStore(async (store) => {
      const leaveRequest = store.leaveRequests.find((candidate) => candidate.id === req.params.leaveId);

      if (!leaveRequest) {
        const error = new Error('Leave request was not found.');
        error.status = 404;
        throw error;
      }

      if (leaveRequest.status === 'rejected') {
        const error = new Error('Rejected leave cannot be updated.');
        error.status = 400;
        throw error;
      }

      const staff = store.staff.find((candidate) => candidate.id === leaveRequest.staffId);
      leaveRequest.type = req.body.type || leaveRequest.type;
      leaveRequest.startDate = patch.startDate;
      leaveRequest.endDate = patch.endDate;
      leaveRequest.hours = patch.hours;
      leaveRequest.reason = patch.reason;
      leaveRequest.updatedAt = now;

      if (leaveRequest.status === 'approved' && leaveRequest.xeroLeaveApplicationId) {
        try {
          const xero = await getAuthorisedXero();
          const payrollSetup = await ensureEmployeePayrollSetup(xero, staff);
          const resolvedLeaveType = await resolveLeaveTypeForRequest(xero, staff, leaveRequest);
          await ensureEmployeeLeaveTypeSetup(xero, staff, leaveRequest, resolvedLeaveType.leaveType);
          leaveRequest.leavePeriods = buildLeavePeriods(leaveRequest, payrollSetup.payrollCalendar);
          const xeroLeave = await upsertXeroLeaveApplication(xero, staff, leaveRequest);
          leaveRequest.xeroSyncStatus = 'synced';
          leaveRequest.xeroSyncMessage = `Updated in Xero using ${leaveTypeName(resolvedLeaveType)}. Payroll: ${payrollSetup.payrollCalendar.name}, ${payrollSetup.employmentBasis}.`;
          leaveRequest.xeroLeaveApplicationId = xeroLeave && xeroLeave.leaveApplicationID
            ? xeroLeave.leaveApplicationID
            : leaveRequest.xeroLeaveApplicationId;
        } catch (error) {
          leaveRequest.xeroSyncStatus = 'failed';
          leaveRequest.xeroSyncMessage = xeroErrorMessage(error);
        }
      } else {
        leaveRequest.xeroLeaveTypeId = null;
        leaveRequest.xeroSyncStatus = 'not_synced';
        leaveRequest.xeroSyncMessage = 'Waiting for manager approval. Xero leave type will be resolved automatically.';
      }

      return publicStore(store);
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.post('/api/leave/:leaveId/decision', async (req, res, next) => {
  try {
    if (!LEAVE_STATUSES.has(req.body.status) || req.body.status === 'pending') {
      return res.status(400).json({ error: 'Decision status must be approved or rejected.' });
    }

    const result = await updateStore(async (store) => {
      const manager = requireManager(store, req.body.managerUserId);
      const leaveRequest = store.leaveRequests.find((candidate) => candidate.id === req.params.leaveId);

      if (!leaveRequest) {
        const error = new Error('Leave request was not found.');
        error.status = 404;
        throw error;
      }

      const staff = store.staff.find((candidate) => candidate.id === leaveRequest.staffId);
      leaveRequest.status = req.body.status;
      leaveRequest.approvedBy = req.body.status === 'approved' ? manager.id : null;
      leaveRequest.approvedAt = req.body.status === 'approved' ? new Date().toISOString() : null;
      leaveRequest.updatedAt = new Date().toISOString();

      if (req.body.status === 'rejected') {
        leaveRequest.xeroSyncStatus = 'not_synced';
        leaveRequest.xeroSyncMessage = 'Rejected locally. Nothing sent to Xero.';
        return publicStore(store);
      }

      if (!staff.xeroEmployeeId) {
        leaveRequest.xeroSyncStatus = 'failed';
        leaveRequest.xeroSyncMessage = 'Staff member is not connected to Xero Payroll.';
        return publicStore(store);
      }

      try {
        const xero = await getAuthorisedXero();
        const payrollSetup = await ensureEmployeePayrollSetup(xero, staff);
        const resolvedLeaveType = await resolveLeaveTypeForRequest(xero, staff, leaveRequest);
        await ensureEmployeeLeaveTypeSetup(xero, staff, leaveRequest, resolvedLeaveType.leaveType);
        leaveRequest.leavePeriods = buildLeavePeriods(leaveRequest, payrollSetup.payrollCalendar);
        const xeroLeave = await upsertXeroLeaveApplication(xero, staff, leaveRequest);
        leaveRequest.xeroLeaveApplicationId = xeroLeave && xeroLeave.leaveApplicationID
          ? xeroLeave.leaveApplicationID
          : leaveRequest.xeroLeaveApplicationId;

        await approveLeaveApplicationIfNeeded(xero, leaveRequest);

        leaveRequest.xeroSyncStatus = 'synced';
        leaveRequest.xeroSyncMessage = `Approved and synced to Xero using ${leaveTypeName(resolvedLeaveType)}. Payroll: ${payrollSetup.payrollCalendar.name}, ${payrollSetup.employmentBasis}.`;
      } catch (error) {
        leaveRequest.xeroSyncStatus = 'failed';
        leaveRequest.xeroSyncMessage = xeroErrorMessage(error);
      }

      return publicStore(store);
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.post('/api/leave/:leaveId/sync', async (req, res, next) => {
  try {
    const result = await updateStore(async (store) => {
      const leaveRequest = store.leaveRequests.find((candidate) => candidate.id === req.params.leaveId);

      if (!leaveRequest) {
        const error = new Error('Leave request was not found.');
        error.status = 404;
        throw error;
      }

      if (leaveRequest.status !== 'approved') {
        const error = new Error('Only approved leave can be synced to Xero.');
        error.status = 400;
        throw error;
      }

      const staff = store.staff.find((candidate) => candidate.id === leaveRequest.staffId);

      if (!staff || !staff.xeroEmployeeId) {
        leaveRequest.xeroSyncStatus = 'failed';
        leaveRequest.xeroSyncMessage = 'Staff member is not connected to Xero Payroll.';
        return publicStore(store);
      }

      try {
        const xero = await getAuthorisedXero();
        const payrollSetup = await ensureEmployeePayrollSetup(xero, staff);
        const resolvedLeaveType = await resolveLeaveTypeForRequest(xero, staff, leaveRequest);
        await ensureEmployeeLeaveTypeSetup(xero, staff, leaveRequest, resolvedLeaveType.leaveType);
        leaveRequest.leavePeriods = buildLeavePeriods(leaveRequest, payrollSetup.payrollCalendar);
        const xeroLeave = await upsertXeroLeaveApplication(xero, staff, leaveRequest);
        leaveRequest.xeroLeaveApplicationId = xeroLeave && xeroLeave.leaveApplicationID
          ? xeroLeave.leaveApplicationID
          : leaveRequest.xeroLeaveApplicationId;

        await approveLeaveApplicationIfNeeded(xero, leaveRequest);

        leaveRequest.xeroSyncStatus = 'synced';
        leaveRequest.xeroSyncMessage = `Synced to Xero using ${leaveTypeName(resolvedLeaveType)}. Payroll: ${payrollSetup.payrollCalendar.name}, ${payrollSetup.employmentBasis}.`;
        leaveRequest.updatedAt = new Date().toISOString();
      } catch (error) {
        leaveRequest.xeroSyncStatus = 'failed';
        leaveRequest.xeroSyncMessage = xeroErrorMessage(error);
      }

      return publicStore(store);
    });

    res.json(result);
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
      sample: parsed.invoices.slice(0, 10).map(summarizeInvoiceDetails)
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
      const detailsByInvoiceNumber = new Map(
        batch.map((invoice) => [invoice.invoiceNumber, summarizeInvoiceDetails(invoice)])
      );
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
          validationErrors: invoice.validationErrors,
          details: detailsByInvoiceNumber.get(invoice.invoiceNumber)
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
