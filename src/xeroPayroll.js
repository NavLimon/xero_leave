function firstBodyItem(result, key) {
  const items = result && result.body && result.body[key];
  return Array.isArray(items) && items.length > 0 ? items[0] : null;
}

function xeroErrorMessage(error) {
  if (typeof error === 'string') {
    try {
      return xeroErrorMessage(JSON.parse(error));
    } catch (_) {
      return error;
    }
  }

  const body = error.response && error.response.body;
  if (typeof body === 'string') {
    const messageMatch = body.match(/<Message>([^<]+)<\/Message>/);
    if (messageMatch) {
      return messageMatch[1];
    }

    return body;
  }

  const employeeErrors = body && body.Employees && body.Employees
    .flatMap((employee) => employee.ValidationErrors || employee.validationErrors || [])
    .map((validationError) => validationError.Message || validationError.message)
    .filter(Boolean);
  const leaveApplicationErrors = body && body.LeaveApplications && body.LeaveApplications
    .flatMap((leaveApplication) => leaveApplication.ValidationErrors || leaveApplication.validationErrors || [])
    .map((validationError) => validationError.Message || validationError.message)
    .filter(Boolean);
  const elementErrors = body && body.elements && body.elements
    .flatMap((element) => element.validationErrors || element.ValidationErrors || [])
    .map((validationError) => validationError.message)
    .filter(Boolean);
  const nestedValidationErrors = [];

  function collectValidationErrors(value) {
    if (!value || typeof value !== 'object') {
      return;
    }

    const validationErrors = value.ValidationErrors || value.validationErrors;
    if (Array.isArray(validationErrors)) {
      validationErrors.forEach((validationError) => {
        const message = validationError.Message || validationError.message;
        if (message) {
          nestedValidationErrors.push(message);
        }
      });
    }

    Object.values(value).forEach((child) => {
      if (Array.isArray(child)) {
        child.forEach(collectValidationErrors);
      } else {
        collectValidationErrors(child);
      }
    });
  }

  collectValidationErrors(body);

  if (employeeErrors && employeeErrors.length > 0) {
    return employeeErrors.join('; ');
  }

  if (leaveApplicationErrors && leaveApplicationErrors.length > 0) {
    return leaveApplicationErrors.join('; ');
  }

  if (elementErrors && elementErrors.length > 0) {
    return elementErrors.join('; ');
  }

  if (nestedValidationErrors.length > 0) {
    return [...new Set(nestedValidationErrors)].join('; ');
  }

  if (body && body.Message) {
    return body.Message;
  }

  return error.message || 'Unknown Xero error.';
}

function cleanString(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function cleanObject(value) {
  return Object.fromEntries(
    Object.entries(value).filter(([, entryValue]) => {
      if (entryValue === undefined || entryValue === null || entryValue === '') {
        return false;
      }

      if (Array.isArray(entryValue)) {
        return entryValue.length > 0;
      }

      return true;
    })
  );
}

function buildEmployeePayload(staff) {
  const taxDeclaration = cleanObject({
    employmentBasis: staff.employmentBasis || 'CASUAL',
    taxFileNumber: staff.taxFileNumber || undefined,
    australianResidentForTaxPurposes: true,
    residencyStatus: 'AUSTRALIANRESIDENT',
    taxScaleType: 'REGULAR',
    taxFreeThresholdClaimed: true,
    hasHELPDebt: false,
    hasSFSSDebt: false,
    hasTradeSupportLoanDebt: false,
    hasStudentStartupLoan: false,
    hasLoanOrStudentDebt: false
  });
  const bankAccounts = staff.bankAccount && staff.bankAccount.accountName && staff.bankAccount.bSB && staff.bankAccount.accountNumber
    ? [
        cleanObject({
          statementText: staff.bankAccount.statementText || `${staff.firstName} ${staff.lastName}`.slice(0, 18),
          accountName: staff.bankAccount.accountName,
          bSB: staff.bankAccount.bSB,
          accountNumber: staff.bankAccount.accountNumber,
          remainder: true
        })
      ]
    : [];
  const payTemplate = staff.ordinaryEarningsRateID
    ? {
        earningsLines: [
          {
            earningsRateID: staff.ordinaryEarningsRateID,
            calculationType: 'USEEARNINGSRATE',
            numberOfUnitsPerWeek: 38
          }
        ]
      }
    : undefined;

  return cleanObject({
    firstName: staff.firstName,
    lastName: staff.lastName,
    email: staff.email,
    dateOfBirth: staff.dateOfBirth,
    gender: staff.gender,
    mobile: staff.mobile,
    homeAddress: staff.homeAddress,
    startDate: staff.startDate,
    jobTitle: staff.jobTitle,
    employeeGroupName: staff.employeeGroupName,
    ordinaryEarningsRateID: staff.ordinaryEarningsRateID,
    isAuthorisedToApproveLeave: staff.role === 'manager',
    payrollCalendarID: staff.payrollCalendarID,
    employmentType: 'EMPLOYEE',
    incomeType: 'SALARYANDWAGES',
    taxDeclaration,
    bankAccounts,
    payTemplate
  });
}

function buildDcPortalLeaveDescription(staff, leaveRequest) {
  const existingReason = leaveRequest.reason ? String(leaveRequest.reason).trim() : '';
  const action = leaveRequest.xeroLeaveApplicationId ? 'updated' : 'created';
  const hoursText = leaveRequest.hours ? `, hours: ${leaveRequest.hours}` : '';
  const approvedText = leaveRequest.approvedAt ? `, approved at: ${leaveRequest.approvedAt}` : '';
  const auditLine = [
    `DC portal: ${leaveRequest.type} leave ${action} for ${staff.firstName} ${staff.lastName}`,
    `dates: ${leaveRequest.startDate} to ${leaveRequest.endDate}${hoursText}`,
    `local leave ID: ${leaveRequest.id}${approvedText}`
  ].join('; ');

  return existingReason
    ? `${existingReason}\n\n${auditLine}`
    : auditLine;
}

function buildLeavePayload(staff, leaveRequest) {
  const payload = {
    employeeID: staff.xeroEmployeeId,
    leaveTypeID: leaveRequest.xeroLeaveTypeId,
    title: `${leaveRequest.type === 'sick' ? 'Sick leave' : 'Annual leave'} - ${staff.firstName} ${staff.lastName}`,
    startDate: leaveRequest.startDate,
    endDate: leaveRequest.endDate,
    description: buildDcPortalLeaveDescription(staff, leaveRequest)
  };

  if (leaveRequest.leavePeriods && leaveRequest.leavePeriods.length > 0) {
    payload.leavePeriods = leaveRequest.leavePeriods;
  } else if (leaveRequest.hours) {
    payload.leavePeriods = [
      {
        numberOfUnits: Number(leaveRequest.hours)
      }
    ];
  }

  return payload;
}

function buildLeaveLine(leaveType, requestType) {
  const isAnnual = requestType === 'annual';

  return {
    leaveTypeID: leaveType.leaveTypeID,
    calculationType: 'BASEDONORDINARYEARNINGS',
    entitlementFinalPayPayoutType: isAnnual ? 'PAIDOUT' : 'NOTPAIDOUT',
    annualNumberOfUnits: Number(leaveType.normalEntitlement || (isAnnual ? 152 : 76)),
    fullTimeNumberOfUnitsPerPeriod: 38
  };
}

function ensurePayTemplate(employee) {
  return {
    earningsLines: [],
    deductionLines: [],
    superLines: [],
    reimbursementLines: [],
    leaveLines: [],
    ...(employee.payTemplate || {})
  };
}

function buildOrdinaryEarningsLine(employee) {
  return {
    earningsRateID: employee.ordinaryEarningsRateID,
    calculationType: 'USEEARNINGSRATE',
    numberOfUnitsPerWeek: 38
  };
}

async function resolvePayrollCalendar(xero, payFrequency = 'WEEKLY') {
  const payrollCalendars = await getXeroPayrollCalendars(xero);
  const requestedFrequency = cleanString(payFrequency).toUpperCase() || 'WEEKLY';
  const calendar = payrollCalendars.find((candidate) => candidate.calendarType === requestedFrequency)
    || payrollCalendars.find((candidate) => new RegExp(requestedFrequency, 'i').test(candidate.name || ''))
    || payrollCalendars.find((candidate) => candidate.calendarType === 'WEEKLY')
    || payrollCalendars[0];

  if (!calendar || !calendar.payrollCalendarID) {
    throw new Error(`Could not find a Xero payroll calendar for ${requestedFrequency}.`);
  }

  return calendar;
}

async function getXeroEarningsRates(xero) {
  const result = await xero.payrollAUApi.getPayItems('');
  const payItems = result.body && result.body.payItems ? result.body.payItems : result.body || {};
  return payItems.earningsRates || [];
}

async function resolveOrdinaryEarningsRate(xero, preferredEarningsRateId) {
  const earningsRates = await getXeroEarningsRates(xero);
  const currentRates = earningsRates.filter((rate) => rate.currentRecord !== false);
  const selected = preferredEarningsRateId
    ? currentRates.find((rate) => rate.earningsRateID === preferredEarningsRateId)
    : null;
  const ordinary = selected
    || currentRates.find((rate) => /ordinary|base|hourly|salary/i.test(rate.name || ''))
    || currentRates.find((rate) => rate.earningsType === 'ORDINARYTIMEEARNINGS')
    || currentRates[0];

  if (!ordinary || !ordinary.earningsRateID) {
    throw new Error('Could not find a current Xero ordinary earnings rate.');
  }

  return ordinary;
}

async function createXeroEmployee(xero, staff) {
  if (!staff.payrollCalendarID) {
    const payrollCalendar = await resolvePayrollCalendar(xero, staff.payFrequency);
    staff.payrollCalendarID = payrollCalendar.payrollCalendarID;
    staff.payrollCalendarName = payrollCalendar.name;
    staff.payFrequency = payrollCalendar.calendarType || staff.payFrequency || 'WEEKLY';
  }

  if (!staff.ordinaryEarningsRateID) {
    const ordinaryEarningsRate = await resolveOrdinaryEarningsRate(xero);
    staff.ordinaryEarningsRateID = ordinaryEarningsRate.earningsRateID;
    staff.ordinaryEarningsRateName = ordinaryEarningsRate.name;
  }

  const result = await xero.payrollAUApi.createEmployee('', [buildEmployeePayload(staff)]);
  return firstBodyItem(result, 'employees');
}

async function updateXeroEmployee(xero, employeeId, employee) {
  const result = await xero.payrollAUApi.updateEmployee('', employeeId, [employee]);
  return firstBodyItem(result, 'employees');
}

async function getXeroEmployees(xero) {
  const result = await xero.payrollAUApi.getEmployees('');
  return (result.body && result.body.employees) || [];
}

async function getXeroPayrollCalendars(xero) {
  const result = await xero.payrollAUApi.getPayrollCalendars('');
  return (result.body && result.body.payrollCalendars) || [];
}

async function getXeroSettings(xero) {
  const result = await xero.payrollAUApi.getSettings('');
  return result.body && result.body.settings ? result.body.settings : result.body;
}

function normalizeDateOnly(value) {
  if (!value) {
    return '';
  }

  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }

  return String(value).slice(0, 10);
}

function addDays(date, days) {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function dateOnly(date) {
  return date.toISOString().slice(0, 10);
}

function parseDateOnly(value) {
  return new Date(`${normalizeDateOnly(value)}T00:00:00.000Z`);
}

function payrollPeriodLengthDays(calendarType) {
  switch (calendarType) {
    case 'FORTNIGHTLY':
      return 14;
    case 'FOURWEEKLY':
      return 28;
    case 'MONTHLY':
    case 'TWICEMONTHLY':
    case 'QUARTERLY':
      return null;
    case 'WEEKLY':
    default:
      return 7;
  }
}

function buildLeavePeriods(leaveRequest, payrollCalendar) {
  if (!leaveRequest.hours) {
    return [];
  }

  const periodLength = payrollPeriodLengthDays(payrollCalendar.calendarType);
  if (!periodLength) {
    throw new Error(`Automatic leave hours are only supported for weekly, fortnightly, and four-weekly payroll calendars. Found ${payrollCalendar.calendarType}.`);
  }

  const leaveStart = parseDateOnly(leaveRequest.startDate);
  const leaveEnd = parseDateOnly(leaveRequest.endDate);
  const referenceStart = parseDateOnly(payrollCalendar.startDate || payrollCalendar.referenceDate);
  const dayMs = 24 * 60 * 60 * 1000;
  const diffDays = Math.floor((leaveStart - referenceStart) / dayMs);
  let periodStart = addDays(referenceStart, Math.floor(diffDays / periodLength) * periodLength);
  const periods = [];

  while (periodStart <= leaveEnd) {
    const periodEnd = addDays(periodStart, periodLength - 1);
    const overlapStart = leaveStart > periodStart ? leaveStart : periodStart;
    const overlapEnd = leaveEnd < periodEnd ? leaveEnd : periodEnd;

    if (overlapStart <= overlapEnd) {
      periods.push({
        payPeriodStartDate: dateOnly(periodStart),
        payPeriodEndDate: dateOnly(periodEnd),
        overlapDays: Math.floor((overlapEnd - overlapStart) / dayMs) + 1
      });
    }

    periodStart = addDays(periodStart, periodLength);
  }

  const totalOverlapDays = periods.reduce((sum, period) => sum + period.overlapDays, 0);
  let allocated = 0;

  return periods.map((period, index) => {
    const isLast = index === periods.length - 1;
    const numberOfUnits = isLast
      ? Number((Number(leaveRequest.hours) - allocated).toFixed(2))
      : Number((Number(leaveRequest.hours) * period.overlapDays / totalOverlapDays).toFixed(2));
    allocated += numberOfUnits;

    return {
      numberOfUnits,
      payPeriodStartDate: period.payPeriodStartDate,
      payPeriodEndDate: period.payPeriodEndDate
    };
  });
}

async function resolveWeeklyPayrollCalendar(xero) {
  const payrollCalendars = await getXeroPayrollCalendars(xero);
  const weeklyCalendar = payrollCalendars.find((calendar) => calendar.calendarType === 'WEEKLY')
    || payrollCalendars.find((calendar) => /weekly/i.test(calendar.name || ''));

  if (!weeklyCalendar || !weeklyCalendar.payrollCalendarID) {
    throw new Error('Could not find a weekly Xero payroll calendar.');
  }

  return weeklyCalendar;
}

async function getXeroEmployee(xero, employeeId) {
  const result = await xero.payrollAUApi.getEmployee('', employeeId);
  return firstBodyItem(result, 'employees');
}

async function ensureEmployeePayrollSetup(xero, staff) {
  const employee = await getXeroEmployee(xero, staff.xeroEmployeeId);

  if (!employee) {
    throw new Error('Xero employee was not found.');
  }

  const payrollCalendars = await getXeroPayrollCalendars(xero);
  const payrollCalendar = employee.payrollCalendarID
    ? payrollCalendars.find((calendar) => calendar.payrollCalendarID === employee.payrollCalendarID) || { payrollCalendarID: employee.payrollCalendarID, name: staff.payrollCalendarName || 'existing Xero payroll calendar' }
    : await resolveWeeklyPayrollCalendar(xero);
  const employmentBasis = staff.employmentBasis || (employee.taxDeclaration && employee.taxDeclaration.employmentBasis) || 'CASUAL';

  if (employee.payrollCalendarID && employee.taxDeclaration && employee.taxDeclaration.employmentBasis) {
    staff.payrollCalendarID = employee.payrollCalendarID;
    staff.payrollCalendarName = payrollCalendar.name;
    staff.employmentBasis = employmentBasis;

    return {
      employee,
      payrollCalendar,
      employmentBasis,
      updated: false
    };
  }

  const updatedEmployee = await updateXeroEmployee(xero, staff.xeroEmployeeId, {
    ...employee,
    payrollCalendarID: payrollCalendar.payrollCalendarID,
    employmentType: employee.employmentType || 'EMPLOYEE',
    incomeType: employee.incomeType || 'SALARYANDWAGES',
    taxDeclaration: {
      ...(employee.taxDeclaration || {}),
      employmentBasis
    }
  });

  staff.payrollCalendarID = payrollCalendar.payrollCalendarID;
  staff.payrollCalendarName = payrollCalendar.name;
  staff.employmentBasis = employmentBasis;

  return {
    employee: updatedEmployee,
    payrollCalendar,
    employmentBasis,
    updated: true
  };
}

async function ensureEmployeeLeaveTypeSetup(xero, staff, leaveRequest, leaveType) {
  let employee = await getXeroEmployee(xero, staff.xeroEmployeeId);

  if (!employee) {
    throw new Error('Xero employee was not found.');
  }

  if (!employee.ordinaryEarningsRateID) {
    throw new Error('The employee must have an ordinary earnings rate selected before leave can be assigned.');
  }

  const payTemplate = ensurePayTemplate(employee);
  const hasOrdinaryEarningsLine = (payTemplate.earningsLines || [])
    .some((earningsLine) => earningsLine.earningsRateID === employee.ordinaryEarningsRateID);

  if (!hasOrdinaryEarningsLine) {
    employee = await updateXeroEmployee(xero, staff.xeroEmployeeId, {
      ...employee,
      payTemplate: {
        ...payTemplate,
        earningsLines: [
          ...(payTemplate.earningsLines || []),
          buildOrdinaryEarningsLine(employee)
        ]
      }
    });
  }

  const updatedPayTemplate = ensurePayTemplate(employee);
  const existingLeaveLines = employee.leaveLines || updatedPayTemplate.leaveLines || [];
  const alreadyAssigned = existingLeaveLines.some((leaveLine) => leaveLine.leaveTypeID === leaveType.leaveTypeID);

  if (alreadyAssigned) {
    return {
      employee,
      updated: false
    };
  }

  const leaveLines = [
    ...existingLeaveLines,
    buildLeaveLine(leaveType, leaveRequest.type)
  ];
  const updatedEmployee = await updateXeroEmployee(xero, staff.xeroEmployeeId, {
    ...employee,
    payTemplate: {
      ...updatedPayTemplate,
      leaveLines
    },
    leaveLines
  });

  return {
    employee: updatedEmployee,
    updated: true
  };
}

async function terminateXeroEmployee(xero, employeeId, terminationDate, terminationReason = 'V') {
  const employee = await getXeroEmployee(xero, employeeId);

  if (!employee) {
    throw new Error('Xero employee was not found.');
  }

  return updateXeroEmployee(xero, employeeId, {
    ...employee,
    terminationDate,
    terminationReason,
    status: 'TERMINATED'
  });
}

async function upsertXeroLeaveApplication(xero, staff, leaveRequest) {
  const payload = buildLeavePayload(staff, leaveRequest);

  if (leaveRequest.xeroLeaveApplicationId) {
    const result = await xero.payrollAUApi.updateLeaveApplication(
      '',
      leaveRequest.xeroLeaveApplicationId,
      [payload]
    );
    return firstBodyItem(result, 'leaveApplications');
  }

  const result = await xero.payrollAUApi.createLeaveApplication('', [payload]);
  return firstBodyItem(result, 'leaveApplications');
}

async function approveXeroLeaveApplication(xero, leaveApplicationId) {
  const result = await xero.payrollAUApi.approveLeaveApplication('', leaveApplicationId);
  return firstBodyItem(result, 'leaveApplications');
}

async function getXeroPayItems(xero) {
  const result = await xero.payrollAUApi.getPayItems('');
  return (result.body && result.body.leaveTypes) || (result.body && result.body.payItems && result.body.payItems.leaveTypes) || [];
}

function isCurrentLeaveType(leaveType) {
  return leaveType.currentRecord !== false;
}

function findLeaveType(leaveTypes, type) {
  const currentLeaveTypes = leaveTypes.filter(isCurrentLeaveType);

  if (type === 'annual') {
    return currentLeaveTypes.find((leaveType) => leaveType.leaveCategoryCode === 'ANNUALLEAVE')
      || currentLeaveTypes.find((leaveType) => /annual/i.test(leaveType.name || ''));
  }

  return currentLeaveTypes.find((leaveType) => leaveType.leaveCategoryCode === 'PERSONALSICKCARERSLEAVE')
    || currentLeaveTypes.find((leaveType) => /sick|personal/i.test(leaveType.name || ''));
}

async function resolveXeroLeaveTypeId(xero, type) {
  const leaveTypes = await getXeroPayItems(xero);
  const leaveType = findLeaveType(leaveTypes, type);

  if (!leaveType || !leaveType.leaveTypeID) {
    throw new Error(`Could not find a current Xero ${type} leave type.`);
  }

  return {
    leaveTypeId: leaveType.leaveTypeID,
    leaveTypeName: leaveType.name,
    leaveType
  };
}

module.exports = {
  createXeroEmployee,
  getXeroEmployee,
  getXeroEmployees,
  getXeroPayrollCalendars,
  getXeroEarningsRates,
  getXeroSettings,
  ensureEmployeePayrollSetup,
  ensureEmployeeLeaveTypeSetup,
  buildLeavePeriods,
  terminateXeroEmployee,
  updateXeroEmployee,
  upsertXeroLeaveApplication,
  approveXeroLeaveApplication,
  getXeroPayItems,
  resolveXeroLeaveTypeId,
  xeroErrorMessage
};
